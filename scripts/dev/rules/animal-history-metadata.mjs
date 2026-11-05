// Offline metadata backfill. Runtime history is the evaluated JSON asset.
export function applyHistoryMetadata(records) {
  const preservedRevisionCredits = new Set(Object.values(records).flatMap(record => record.history.filter(event => event.revisionAuthor)));
  // Revision credits are independent of the animal's designer/optimizer credits.
  // Proposal names were checked against the eight applied discussion records;
  // commit names below were checked with `git show -s --format=%an <commit>`.
  // A code-record author is never presented as the designer of the game rule.
  (() => {
    const commitAuthors = {
      '3c2c2de4ee9e33c6d6d0d9e964e1dbabfd71f077': 'PinkYuDeer',
      '92c3a3ff47f2da635da9625f6dae82de85c45677': 'PinkYuDeer',
      '2eff1231fab68033cc8b96e0bfa9333531889270': 'PinkYuDeer',
      'cc3fe312bf9b6ba2a2e8066922b12d3ea4da8175': 'PinkYuDeer',
      '74e3f7799097af1fe3ad7de387aad35c61689739': 'PinkYuDeer',
      'd667b0d01870a18bd681f7dacfcf8aed3ed28ac9': 'PinkYuDeer',
      '5b30f9d9dd11793eb6aee0a2e98d4ca45ccaae0a': 'PinkYuDeer',
      '2c0567b9b51584b47cd67ffadd17ebe8aeef34c4': 'PinkYuDeer',
      'd76e896dab99112618309d54457c1a279185ef0e': 'PinkYuDeer',
      'fc7c0c8196793c0d3ef91715ce08f6e86856a91b': 'PinkYuDeer',
      'bcac82788124adfca3103c62660a60efc96309f3': 'PinkYuDeer',
      '2c28cecca6f3d1ee06fbc54f04c7ec1e09b2f32a': 'PinkYuDeer',
      'bc43add8fd9ab00da9bd98a7859a32d856983c6b': 'PinkYuDeer',
    };
    const commitId = source => /^https:\/\/github\.com\/PinkYuDeer\/hearthstone-menagerie\/commit\/([0-9a-f]{40})$/.exec(source.url || '')?.[1];
    const topicId = source => /^\/discussions\?topic=([0-9a-f-]{36})$/.exec(source.url || '')?.[1];
    for (const [animalId, record] of Object.entries(records)) {
      for (const event of record.history) {
        // Current interactions now live in the encyclopedia. Keep historical
        // proposal, commit and PDF evidence, without the retiring manual links.
        event.sources = (event.sources || []).filter(source => !/^(?:https?:\/\/[^/]+)?\/manual\.html(?:\?[^#]*)?#animal-interaction-\d+$/i.test(source.url || ''));
        if (event.comparisonLabel === '一句话口号') event.comparisonLabel = '核心介绍';
        for (const diff of event.diffs || []) {
          if (diff.field === 'effect' || diff.label === '一句话口号') diff.label = '核心介绍';
        }
        const sources = event.sources;
        const proposals = sources.filter(source => source.kind === 'proposal' && topicId(source));
        const implementations = sources.filter(source => source.kind === 'implementation' && commitId(source));
        // IDs follow the original evidence, never array position, wording or the
        // currently displayed author. Preserve IDs when history is re-exported.
        const identity = event.kind === 'editorial' ? `editorial-${event.editorialBatch}`
          : event.pdfArchive ? `pdf-${event.pdfArchive}`
          : proposals.length ? `proposal-${topicId(proposals[0])}`
            : implementations.length ? `commit-${commitId(implementations[0])}`
              : `rules-${event.version}`;
        event.revisionId ||= `animal-${animalId}-${identity}`;
        if (event.revisionAuthor) continue;
        const proposalNames = [...new Set(proposals.map(source => source.author).filter(name => typeof name === 'string' && name.trim()))];
        const recordNames = [...new Set(implementations.map(source => commitAuthors[commitId(source)]).filter(Boolean))];
        if (event.kind === 'editorial' && event.editorialAuthor) {
          event.revisionAuthor = {
            name: event.editorialAuthor, names: [event.editorialAuthor], status: 'confirmed',
            kind: 'user-confirmation', label: '资料整理作者',
            description: '用户确认对本次图鉴交互说明整理负责的署名。', sourceUrl: null,
          };
        } else if (proposalNames.length) {
          event.revisionAuthor = {
            name: proposalNames.join('、'), names: proposalNames, status: 'confirmed',
            kind: 'proposal', label: '提案作者',
            description: '此项修订所采纳议题的提案作者；不据此推定动物原创作者或最终定稿者。',
            sourceUrl: proposals.find(source => proposalNames.includes(source.author)).url,
          };
        } else if (recordNames.length) {
          event.revisionAuthor = {
            name: recordNames.join('、'), names: recordNames, status: 'confirmed',
            kind: 'record', label: '修订记录作者',
            description: '此项规则变动对应 Git 提交的记录作者；玩法修订的提议者尚未确认。',
            sourceUrl: implementations.find(source => commitAuthors[commitId(source)]).url,
          };
        } else {
          event.revisionAuthor = {
            name: '待确认', names: [], status: 'pending', kind: 'unknown', label: '修订作者',
            description: '现有修订资料未保留可核实的作者署名，可通过反馈补充。',
            sourceUrl: null,
          };
        }
      }
    }
  })();

  // User-confirmed early revision authors and one introduction per animal.
  (() => {
    const normalize = person => {
      if (!person) return;
      const fullId = name => name === 'PinkYuDeer' ? 'PinkYuDeer#5929' : name;
      if (person.name) person.name = person.name.split('、').map(fullId).join('、');
      if (person.names) person.names = person.names.map(fullId);
    };
    for (const record of Object.values(records)) {
      normalize(record.author);
      normalize(record.optimizer);
      for (const event of record.history) {
        if ((event.pdfArchive || event.version === '1007') && !preservedRevisionCredits.has(event)) {
          event.revisionAuthor = {
            name: '念你一代宗师#51999', names: ['念你一代宗师#51999'],
            status: 'confirmed', kind: 'user-confirmation', label: '修订记录作者',
            description: '用户确认的早期规则修订记录作者。', sourceUrl: null,
          };
        }
        normalize(event.revisionAuthor);
      }
      const ordered = [...record.history].sort((a, b) => Number(a.version) - Number(b.version) ||
        (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));
      const origin = ordered[0];
      if (origin) {
        origin.kind = 'introduced';
        if (!origin.summary.includes('新增')) origin.summary += '新增';
      }
    }
  })();

  return records;
}
