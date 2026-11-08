import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { animalKeyForRole } from '../../dist/js/tournament/animal-identity.js';

const source = name => readFileSync(new URL(`../../dist/js/${name}`, import.meta.url), 'utf8');
const detailPage = readFileSync(new URL('../../dist/animal.html', import.meta.url), 'utf8');
const context = { window: {} };
runInNewContext(source('animal-diff.js'), context);
runInNewContext(source('roles.js'), context);
const diff = context.window.ZOO_ANIMAL_DIFF;

test('word diff preserves common text and reconstructs both complete sentences', () => {
  const before = '对局结束后，每名玩家获得 2 分。';
  const after = '对局结束后，每名存活玩家获得 3 分。';
  const parts = diff(before, after);
  assert.equal(parts.filter(part => part.kind !== 'insert').map(part => part.text).join(''), before);
  assert.equal(parts.filter(part => part.kind !== 'delete').map(part => part.text).join(''), after);
  assert.ok(parts.some(part => part.kind === 'equal' && part.text.includes('对局')));
  assert.ok(parts.some(part => part.kind === 'delete' && part.text.includes('2')));
  assert.ok(parts.some(part => part.kind === 'insert' && part.text.includes('3')));
});

test('diff handles unchanged, entirely new, removed, repeated and emoji text', () => {
  for (const [before, after] of [['不变', '不变'], ['', '跟你们爆了！'], ['旧文', ''], ['猫猫🐱🐱，猫', '猫🐱，猫🐱']]) {
    const parts = diff(before, after);
    assert.equal(parts.filter(part => part.kind !== 'insert').map(part => part.text).join(''), before);
    assert.equal(parts.filter(part => part.kind !== 'delete').map(part => part.text).join(''), after);
  }
  assert.equal(diff('不变', '不变')[0].kind, 'equal');
});

test('older browsers retain a Unicode-safe diff without Intl.Segmenter', () => {
  const fallback = { window: {}, Intl: {} };
  runInNewContext(source('animal-diff.js'), fallback);
  const parts = fallback.window.ZOO_ANIMAL_DIFF('🐱猫', '🐱狗');
  assert.equal(parts.filter(part => part.kind === 'equal').map(part => part.text).join(''), '🐱');
  assert.equal(parts.filter(part => part.kind === 'insert').map(part => part.text).join(''), '狗');
});

function render({ search = '?id=1', hash = '', animal, authorName = '设计师#1234', authorSource = '/discussions?topic=source', optimizer, history, response, lazyHistory = false } = {}) {
  const elements = new Map();
  const windowListeners = new Map();
  const calls = [];
  let redirectedTo;
  const initialContent = id => {
    if (id === 'skunk-reflection-reference') return detailPage.match(/<template id="skunk-reflection-reference"[^>]*>([\s\S]*?)<\/template>/)?.[1] || '';
    const html = elements.get('animal-content')?.innerHTML || '';
    const opening = new RegExp(`<([a-z][\\w-]*)\\b[^>]*\\bid="${id}"[^>]*>`, 'i').exec(html);
    if (!opening) return '';
    const start = opening.index + opening[0].length;
    const tags = new RegExp(`<(/?)${opening[1]}\\b[^>]*>`, 'gi');
    tags.lastIndex = start;
    let depth = 1, tag;
    while ((tag = tags.exec(html))) {
      depth += tag[1] ? -1 : 1;
      if (!depth) return html.slice(start, tag.index);
    }
    return '';
  };
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      innerHTML: initialContent(id), textContent: '', value: '', disabled: false, attributes: new Map(), listeners: new Map(),
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      addEventListener(name, listener) { this.listeners.set(name, listener); },
      focus() { this.focused = true; },
      scrollIntoView() { this.scrolled = true; },
    });
    return elements.get(id);
  };
  const querySelectorAll = selector => selector === '[data-history-version]'
    ? [...element('animal-content').innerHTML.matchAll(/data-history-version="([^"]+)"/g)].map(([, version]) => {
      const button = element(`history-version-${version}`);
      button.dataset = { historyVersion: version };
      return button;
    }) : [];
  const sandbox = {
    window: { ZOO_VERSION: '1013', ZOO_ROLES: [{ id: 1, name: '测试动物', title: '<img onerror=bad>', skill: '技能', effect: '描述', brief: '核心机制', when: '赛后', rules: '完整规则', interactions: ['与测试对手交互<script>'] }, { id: 2, name: '测试对手' }],
      ZOO_PHOTOS: [], ZOO_ANIMAL_HISTORY: { 1: { author: { name: authorName, status: 'confirmed', description: '<script>bad()</script>', sourceUrl: authorSource }, pending: [{ field: '早期规则', reason: '<b>待确认</b>' }], history: [{ version: '1013', before: '旧的<script>', after: '新的<script>', summary: '调整', sources: [{ label: '来源', kind: 'proposal', url: 'javascript:bad()' }] }] } } },
    document: { getElementById: element, querySelectorAll, addEventListener() {}, title: '' }, location: { origin: 'http://localhost', pathname: '/animal.html', search, hash, replace(url) { redirectedTo = url; } },
    URL, URLSearchParams, Intl, AbortController, fetch: async (url, options) => {
      calls.push({ url, options });
      return response ? response(url, options, calls.filter(call => call.url === url).length) : { ok: false };
    }, setTimeout,
  };
  if (animal) sandbox.window.ZOO_ROLES[0] = animal;
  sandbox.window.addEventListener = (type, listener) => windowListeners.set(type, listener);
  sandbox.window.ZOO_ANIMAL_HISTORY[1].optimizer = optimizer;
  if (history) sandbox.window.ZOO_ANIMAL_HISTORY[1].history = history;
  if (lazyHistory) {
    delete sandbox.window.ZOO_ANIMAL_HISTORY[1].history;
    runInNewContext(source('animal-history.js'), sandbox);
  }
  runInNewContext(source('animal-diff.js'), sandbox);
  runInNewContext(source('rules-version-label.js'), sandbox);
  runInNewContext(source('animal-credit-feedback.js'), sandbox);
  runInNewContext(source('animal-card-front.js'), sandbox);
  runInNewContext(source('animal-reference-preview.js'), sandbox);
  runInNewContext(source('animal-stats-motion.js'), sandbox);
  runInNewContext(source('animal-detail.js'), sandbox);
  return {
    get html() { return element('animal-content').innerHTML; }, get redirectedTo() { return redirectedTo; }, elements, calls,
    settle: () => new Promise(setImmediate),
    click: id => (element(id).listeners.get('click') || element(id).onclick)?.(),
    changeHash(hash) { sandbox.location.hash = hash; windowListeners.get('hashchange')?.(); },
  };
}

test('only the skunk identity gets a full reference chapter, which survives live-rule loading and supports deep links', async () => {
  const skunk = context.window.ZOO_ROLES.find(role => animalKeyForRole(role.id, context.window.ZOO_VERSION) === 'skunk');
  assert.ok(skunk);
  const page = render({ animal:skunk, search:`?id=${skunk.id}`, hash:'#reflection-rules', response:async url =>
    url === `/api/animals/${skunk.id}` ? { ok:true, json:async () => ({ animal:skunk }) } : { ok:false } });
  await page.settle();
  assert.equal([...page.html.matchAll(/data-reflection-animal="/g)].length, context.window.ZOO_ROLES.length);
  assert.ok(page.html.indexOf('id="reflection-rules"') > page.html.indexOf('id="interactions"'));
  assert.ok(page.html.indexOf('id="reflection-rules"') < page.html.indexOf('id="performance"'));
  assert.match(page.html, /class="detail-index has-reflection"/);
  assert.match(page.html, /href="#reflection-rules"><span>03<\/span>反弹规则/);
  assert.match(page.html, /href="#performance"><span>04<\/span>/);
  assert.match(page.html, /href="#history"><span>05<\/span>/);
  assert.equal(page.elements.get('reflection-rules').scrolled, true);
  page.elements.get('reflection-rules').scrolled = false;
  page.changeHash('#mechanics');
  assert.equal(page.elements.get('reflection-rules').scrolled, false);
  page.changeHash('#reflection-rules');
  assert.equal(page.elements.get('reflection-rules').scrolled, true);
  assert.doesNotMatch(page.elements.get('animal-interactions-current').innerHTML, /data-reflection-animal/);
  for (const other of [undefined, { ...skunk, animalKey:'bear' }]) {
    const normal = render({ animal:other, search:other ? `?id=${other.id}` : '?id=1' });
    assert.doesNotMatch(normal.html, /id="reflection-rules"|has-reflection/);
    assert.match(normal.html, /href="#performance"><span>03<\/span>/);
  }
});

test('detail renders red/green semantic changes and escapes all supplied text and source URLs', () => {
  const { html } = render({ authorSource: 'javascript:bad()' });
  assert.match(html, /<del\b/);
  assert.match(html, /<ins\b/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|<img onerror|href="javascript:/);
});

test('timeline puts newest versions and revisions first without mutating the source history', () => {
  const history = [
    { version: '原始手册', date: null, summary: '原始PDF' },
    { version: '0930', date: null, summary: '九月版' },
    { version: '1013', date: '2026-10-12T02:00:00Z', summary: '最新版本较早记录' },
    { version: '1007', date: '2026-10-14', summary: '旧版本较晚代码记录' },
    { version: '1013', date: '2026-10-12T03:00:00Z', summary: '最新版本较晚记录' },
    { version: '1013', date: '2026-10-12T03:00:00Z', summary: '同刻后续修订' },
  ];
  const original = history.map(event => event.summary);
  const { html } = render({ history });
  const shown = [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map(match => match[1]);
  assert.deepEqual(shown, ['同刻后续修订', '最新版本较晚记录', '最新版本较早记录', '旧版本较晚代码记录', '九月版', '原始PDF新增']);
  assert.deepEqual(history.map(event => event.summary), original);
});

test('every animal shows the latest catalog description edit with its before/after and feedback', () => {
  const data = { window: {} };
  runInNewContext(source('roles.js'), data);
  data.window.ZOO_ANIMAL_HISTORY = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  for (const role of data.window.ZOO_ROLES) {
    const history = data.window.ZOO_ANIMAL_HISTORY[role.id].history;
    // Animals introduced by 1107 adopted topics start with their proposal revision.
    const introduced = history.find(event => event.version === '1107' && event.kind === 'introduced');
    if (introduced) {
      assert.equal(introduced.diffs.find(diff => diff.field === 'interactions').after, role.interactions.join('\n'), role.name);
      assert.match(introduced.revisionId, /^topic-/);
      continue;
    }
    const edits = history.filter(event => event.editorialBatch === '2026-10-14-interactions');
    assert.equal(edits.length, 1, role.name);
    const edit = edits[0];
    assert.equal(edit.version, '1013');
    assert.equal(edit.date, role.id === 28 ? '2026-10-15T08:00:01+08:00' : '2026-10-14');
    // The latest 1107 revision supersedes earlier interaction text.
    const adopted = history.findLast(event => event.version === '1107' && event.diffs?.some(diff => diff.field === 'interactions'));
    const currentInteractions = adopted ? adopted.diffs.find(diff => diff.field === 'interactions').after : edit.after;
    assert.equal(currentInteractions, role.interactions.join('\n'), role.name);
    assert.notEqual(edit.before, edit.after);
    const { html } = render({ history });
    const timeline = html.slice(html.indexOf('id="history"'));
    const first = [...timeline.matchAll(/<li class="detail-event(?:\s[^\"]*)?">([\s\S]*?)<\/li>/g)]
      .map(match => match[1])
      .find(item => item.includes(`data-revision-id="${edit.revisionId}"`));
    assert.ok(first, `${role.name}: editorial revision remains present in the timeline`);
    assert.match(first, /<span>资料修订<\/span>/);
    assert.ok(first.includes(`<h3>${edit.summary}</h3>`));
    assert.ok(first.includes(`data-revision-id="${edit.revisionId}"`));
    assert.match(first, /data-revision-current-credit="PinkYuDeer#5929"/);
    assert.match(first, /<(?:del|ins)\b/);
    assert.doesNotMatch(first, /待核实|Codex/);
  }
});

test('the earliest animal record has one distinct origin even when later records also say added', () => {
  for (const [version, label] of [['0927', 'v26.9.27'], ['0930', 'v26.9.30'], ['1007', 'v26.10.7'], ['1013', 'v26.10.13']]) {
    const history = [
      { revisionId: 'first', version, date: '2026-09-27', summary: '最初收录', kind: 'archive', before: '', after: '原始技能' },
      { revisionId: 'later', version: '1014', date: '2026-10-14', summary: '新增交互说明', kind: 'added', before: '原始技能', after: '补充技能' },
    ];
    const original = JSON.stringify(history);
    const { html } = render({ history });
    const origins = [...html.matchAll(/<li class="detail-event\s[^"]*\bdetail-event-origin\b[^"]*">([\s\S]*?)<\/li>/g)];
    assert.equal(origins.length, 1, version);
    assert.match(origins[0][1], /data-revision-id="first"/);
    assert.match(origins[0][1], /<h3>[^<]*新增[^<]*<\/h3>/);
    assert.doesNotMatch(origins[0][1], /首次加入：/);
    assert.ok(html.includes('<span class="detail-era-label">首次加入</span><strong>' + label + '</strong>'));
    assert.match(html, /class="detail-era[^"]* is-origin"/);
    assert.equal(JSON.stringify(history), original, 'rendering does not rewrite the archived source');
  }
});

test('first appearance takes precedence over the latest label for a single-version timeline', () => {
  const { html } = render({ history: [{ version: '1013', summary: '新动物', before: '', after: '技能' }] });
  assert.match(html, /<span class="detail-era-label">首次加入<\/span><strong>v26\.10\.13<\/strong>/);
  assert.doesNotMatch(html, /<span class="detail-era-label">最近记录<\/span>|首次加入：/);
});

test('same-day revisions have a separate version marker above the introduction', () => {
  const history = [
    { version: '1007', date: '2026-10-07T08:00:00+08:00', summary: '首次收录', after: '原始技能' },
    { version: '1007', date: '2026-10-07T09:00:00+08:00', summary: '当天修订', before: '原始技能', after: '修订技能' },
    { version: '1007', date: '2026-10-07T10:00:00+08:00', summary: '再次修订', before: '修订技能', after: '最终技能' },
  ];
  const original = JSON.stringify(history);
  const { html } = render({ history });
  const eras = html.split('<li class="detail-era').slice(1);
  assert.equal(eras.length, 2);
  assert.match(eras[0], /<span class="detail-era-label">最近记录<\/span><strong>v26\.10\.7<\/strong>/);
  assert.match(eras[0], /<h3>当天修订<\/h3>/);
  assert.match(eras[0], /<h3>再次修订<\/h3>/);
  assert.doesNotMatch(eras[0], /首次收录|detail-event-origin/);
  assert.match(eras[1], /is-origin/);
  assert.match(eras[1], /<span class="detail-era-label">首次加入<\/span><strong>v26\.10\.7<\/strong>/);
  assert.match(eras[1], /<h3>首次收录新增<\/h3>/);
  assert.doesNotMatch(eras[1], /当天修订|再次修订/);
  assert.equal(JSON.stringify(history), original);
});

test('identical September handbook snapshots stay archived but do not repeat the timeline origin', () => {
  const fields = text => [
    { field: 'skill', after: '技能' }, { field: 'tagline', after: '简介' },
    { field: 'rules', after: text }, { field: 'positioning', after: '定位' },
  ];
  const history = [
    { revisionId: 'initial', version: '0927', pdfArchive: 'initial', summary: '宗师初版手册', before: '', after: '技能', diffs: fields('原始规则') },
    { revisionId: 'september', version: '0930', pdfArchive: '0930', summary: '首车畅聊至凌晨三点规则版', before: '旧排版', after: '新排版', diffs: fields('原始规则') },
  ];
  const original = JSON.stringify(history);
  const unchanged = render({ history }).html;
  assert.match(unchanged, /data-revision-id="initial"/);
  assert.doesNotMatch(unchanged, /data-revision-id="september"|data-history-version="0930"/);
  assert.equal(JSON.stringify(history), original);
  history[1].diffs = fields('修订规则');
  const changed = render({ history }).html;
  assert.match(changed, /data-revision-id="september"/);
  assert.equal([...changed.matchAll(/class="detail-event\s[^"]*\bdetail-event-origin\b/g)].length, 1);
});

test('invalid animal identifiers show an error rather than another animal', () => {
  for (const search of ['?id=999', '?id=abc', '?id=-1', '']) {
    const { html } = render({ search });
    assert.match(html, /未找到这只动物/);
    assert.doesNotMatch(html, /id="animal-name"/);
  }
});

test('full skills and interactions are always visible, without supplementary source links', () => {
  const { html } = render();
  assert.match(html, /<(?:section|article|div)\b[^>]*id="animal-skill-full"/);
  assert.match(html, /<(?:section|article|div)\b[^>]*id="animal-interactions-current"/);
  assert.doesNotMatch(html, /<details\b[^>]*id="animal-(?:skill-full|interactions-current)"/);
  assert.match(html, /<strong><a class="animal-reference" data-animal-preview="2" data-animal="2" href="\/animal\.html\?id=2">测试对手<\/a><\/strong>/);
  assert.match(html, /交互&lt;script&gt;/);
  assert.match(html, /class="detail-description-label">核心介绍<\/p>/);
  assert.doesNotMatch(html, /交互补充资料与规则来源|\/manual\.html#animal-interaction-/);
});

const databaseAnimal = {
  id: 1, name: '测试动物', skill: '数据库技能', effect: '数据库描述', brief: '数据库核心机制',
  when: '对局结束后', rules: '数据库完整规则', interactions: ['与测试对手的数据库交互'],
};
const jsonResponse = data => ({ ok: true, json: async () => data });

test('database rules replace the cached mechanics and interactions with escaped, linked content', async () => {
  const animal = {
    ...databaseAnimal, skill: '技能<script>', brief: '数据库核心<b>', when: '赛后<img>',
    rules: '数据库规则<script>alert(1)</script>', note: '执行提示<svg>',
    interactions: ['数据库更新：测试动物与测试对手交互<img onerror=bad>'],
  };
  const f = render({ response: async url => url === '/api/animals/1' ? jsonResponse({ version: '1013', animal }) : { ok: false } });
  await f.settle();
  const mechanics = f.elements.get('animal-mechanics');
  const interactions = f.elements.get('animal-interactions-current');
  assert.match(mechanics.innerHTML, /技能&lt;script&gt;/);
  assert.match(mechanics.innerHTML, /数据库核心&lt;b&gt;/);
  assert.match(mechanics.innerHTML, /赛后&lt;img&gt;/);
  assert.match(mechanics.innerHTML, /数据库规则&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(mechanics.innerHTML, /执行提示&lt;svg&gt;/);
  assert.doesNotMatch(mechanics.innerHTML, /完整规则|<script>|<img>|<svg>|<details\b/);
  assert.match(interactions.innerHTML, /数据库更新： 测试动物与 <strong><a class="animal-reference" data-animal-preview="2" data-animal="2" href="\/animal\.html\?id=2">测试对手<\/a><\/strong>/);
  assert.match(interactions.innerHTML, /交互&lt;img onerror=bad&gt;/);
  assert.doesNotMatch(interactions.innerHTML, /href="[^"]*\?id=1"|<img|<details\b|来源|manual\.html/);
  assert.equal(f.elements.get('animal-role-status').innerHTML, '');
  assert.equal(mechanics.attributes.get('aria-busy'), 'false');
  assert.equal(interactions.attributes.get('aria-busy'), 'false');
  const request = f.calls.find(call => call.url === '/api/animals/1');
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.headers.Accept, 'application/json');
});

test('a database failure preserves the hero and saved rules, then retries only the animal request', async () => {
  const f = render({ response: async (url, options, attempt) => {
    if (url !== '/api/animals/1') return jsonResponse({ versions: [] });
    if (attempt === 1) throw new Error('暂时离线');
    return jsonResponse({ version: '1013', animal: databaseAnimal });
  } });
  const initialPage = f.html;
  const savedMechanics = f.elements.get('animal-mechanics').innerHTML;
  const savedInteractions = f.elements.get('animal-interactions-current').innerHTML;
  await f.settle();
  assert.equal(f.html, initialPage);
  assert.match(f.html, /id="animal-name">测试动物/);
  assert.equal(f.elements.get('animal-mechanics').innerHTML, savedMechanics);
  assert.match(savedMechanics, /完整规则/);
  assert.equal(f.elements.get('animal-interactions-current').innerHTML, savedInteractions);
  assert.match(f.elements.get('animal-role-status').innerHTML, /最新资料暂时无法读取.*已保存的内容/);
  assert.equal(typeof f.elements.get('animal-role-retry').listeners.get('click'), 'function');
  await f.click('animal-role-retry');
  assert.match(f.elements.get('animal-mechanics').innerHTML, /数据库完整规则/);
  assert.match(f.elements.get('animal-interactions-current').innerHTML, /数据库交互/);
  assert.equal(f.elements.get('animal-role-status').innerHTML, '');
  assert.equal(f.calls.filter(call => call.url === '/api/animals/1').length, 2);
  assert.equal(f.calls.filter(call => call.url === '/api/animals/1/stats').length, 1);
});

test('invalid database records cannot replace the selected animal rules', async () => {
  for (const animal of [{ ...databaseAnimal, id: 2 }, { ...databaseAnimal, interactions: [{ text: '<script>' }] }]) {
    const f = render({ response: async url => url === '/api/animals/1' ? jsonResponse({ version: '1013', animal }) : { ok: false } });
    const saved = f.elements.get('animal-mechanics').innerHTML;
    await f.settle();
    assert.equal(f.elements.get('animal-mechanics').innerHTML, saved);
    assert.match(f.elements.get('animal-role-status').innerHTML, /id="animal-role-retry"/);
  }
});

test('timeline groups revisions by version and keeps real source links in optional details', () => {
  const { html } = render({ history: [
    { version: '1007', certainty: 'confirmed', summary: '旧版修改' },
    { version: '1013', certainty: 'confirmed', date: '2026-10-12T02:00:00Z', summary: '本版首次修改', sources: [{ label: '原始提案', url: '/discussions?topic=real' }] },
    { version: '1013', certainty: 'confirmed', date: '2026-10-12T03:00:00Z', summary: '本版后续修改', before: '旧规则', after: '新规则' },
  ] });
  const timeline = html.slice(html.indexOf('id="history"'));
  assert.equal([...timeline.matchAll(/data-history-version="1013"/g)].length, 1);
  assert.equal([...timeline.matchAll(/data-history-version="1007"/g)].length, 1);
  assert.ok(timeline.indexOf('本版后续修改') < timeline.indexOf('本版首次修改'));
  assert.ok(timeline.indexOf('本版首次修改') < timeline.indexOf('旧版修改'));
  assert.match(timeline, /<details\b[^>]*>[\s\S]*href="http:\/\/localhost\/discussions\?topic=real"[\s\S]*<\/details>/);
  assert.doesNotMatch(timeline, /<details\b[^>]*\bopen\b|data-stats-version|对局数据正在加载|版本未确认，无可归属/);
});

test('every timeline revision names its own author and carries independent feedback context', () => {
  const history = [
    { revisionId: 'animal-1-1013-proposal', version: '1013', summary: '提案作者<script>', revisionAuthor: { name: '提案者#1234', status: 'confirmed', kind: 'proposal', label: '提案作者' } },
    { revisionId: 'animal-1-1013-record', version: '1013', summary: '提交记录', revisionAuthor: { name: 'PinkYuDeer', status: 'confirmed', kind: 'record', label: '修订记录作者' } },
    { revisionId: 'animal-1-0930-manual', version: '0930', summary: '早期手册', revisionAuthor: { name: '待确认', names: [], status: 'pending', kind: 'unknown', label: '修订作者' } },
    { revisionId: 'animal-1-initial', version: '原始手册', summary: '缺少署名的旧记录' },
  ];
  const { html } = render({ history });
  const timeline = html.slice(html.indexOf('id="history"'));
  const entries = [...timeline.matchAll(/<li class="detail-event(?:\s[^"]*)?">([\s\S]*?)<\/li>/g)].map(match => match[1]);
  assert.equal(entries.length, history.length);
  assert.equal([...timeline.matchAll(/data-credit-feedback="revision"/g)].length, history.length);
  assert.equal([...timeline.matchAll(/data-credit="revision">待确认<\/span>/g)].length, 2);
  assert.match(timeline, /href="\/p\/%E6%8F%90%E6%A1%88%E8%80%85%231234"/);
  assert.doesNotMatch(timeline, /href="\/p\/PinkYuDeer"|设计师#1234|最终优化者/);
  assert.match(timeline, /data-revision-summary="提案作者&lt;script&gt;"/);
  assert.doesNotMatch(timeline, /<script>/);
  for (const event of history) {
    const entry = entries.find(item => item.includes(`data-revision-id="${event.revisionId}"`));
    assert.ok(entry, event.revisionId);
    assert.match(entry, /class="detail-event-credit"/);
    assert.ok(entry.includes(`data-revision-version="${event.version}"`));
    assert.equal([...entry.matchAll(/data-credit-feedback="revision"/g)].length, 1);
  }
});

test('older effect labels become core introductions and historical interaction-source links stay hidden', () => {
  const { html } = render({ history: [{
    revisionId: 'animal-1-1013-labels', version: '1013', summary: '修订规则', before: '旧规则', after: '新规则',
    diffs: [
      { field: 'effect', label: '旧标题', before: '旧介绍', after: '新的核心介绍' },
      { field: 'legacy-effect', label: '一句话口号', before: '旧说明', after: '新说明' },
      { field: 'rules', label: '技能规则', before: '旧限制', after: '新限制' },
    ],
    sources: [
      { label: '交互补充资料', url: '/manual.html#animal-interaction-1' },
      { label: '交互补充资料外链', url: 'https://example.com/manual.html#animal-interaction-2' },
      { label: '保留的提案来源', url: '/discussions?topic=real-source' },
    ],
  }] });
  const timeline = html.slice(html.indexOf('id="history"'));
  assert.equal([...timeline.matchAll(/<h4>核心介绍<\/h4>/g)].length, 2);
  assert.match(timeline, /<h4>技能规则<\/h4>/);
  assert.doesNotMatch(timeline, /一句话口号|旧标题|交互补充资料|\/manual\.html#animal-interaction-/);
  assert.match(timeline, /href="http:\/\/localhost\/discussions\?topic=real-source"/);
});

test('all shipped animal history revisions have stable valid feedback identities and usable author fallbacks', () => {
  const data = { window: {} };
  data.window.ZOO_ANIMAL_HISTORY = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  const ids = new Set();
  let revisions = 0;
  for (const record of Object.values(data.window.ZOO_ANIMAL_HISTORY)) {
    const { html } = render({ history: record.history });
    const timeline = html.slice(html.indexOf('id="history"'));
    const initial = record.history.find(event => event.pdfArchive === 'initial');
    const visible = record.history.filter(event => event.pdfArchive !== '0930' || !initial ||
      ['skill', 'tagline', 'rules', 'positioning'].some(field => {
        const value = row => row.diffs?.find(diff => diff.field === field)?.after || '';
        return value(event) !== value(initial);
      }));
    assert.equal([...timeline.matchAll(/data-credit-feedback="revision"/g)].length, visible.length);
    assert.equal([...timeline.matchAll(/class="detail-event\s[^"]*\bdetail-event-origin\b/g)].length, 1);
    assert.doesNotMatch(timeline, /data-revision-id=""|data-revision-current-credit=""/);
    for (const event of record.history) {
      assert.match(event.revisionId, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/);
      assert.equal(ids.has(event.revisionId), false, `duplicate feedback identity: ${event.revisionId}`);
      ids.add(event.revisionId); revisions++;
      assert.ok(String(event.version).length <= 80);
      assert.ok(event.summary && event.summary.length <= 600);
      assert.doesNotMatch(event.summary, /[\r\n]/);
      assert.ok(event.revisionAuthor);
      if (event.revisionAuthor.status === 'pending') {
        assert.equal(event.revisionAuthor.name, '待确认');
        assert.deepEqual(Array.from(event.revisionAuthor.names), []);
      }
    }
  }
  assert.ok(revisions > 100, 'exercise the complete shipped history rather than a single fixture');
});

const statsRow = (version, values = {}) => ({
  version, rounds: 0, selectedRounds: 0, selections: 0, selectionRate: null,
  bans: 0, banRounds: 0, banRate: null,
  placementSamples: 0, averagePlacement: null, wins: 0, winRate: null, topFour: 0, topFourRate: null,
  placementDistribution: Array(8).fill(0), totalScoreSamples: 0, averageFinalScore: null,
  scoreSamples: 0, unknownScoreSamples: 0, opponentSamples: 0, averageScore: null,
  averageSelfDelta: null, averageSelfPositive: null, averageSelfNegative: null,
  averageOpponentCount: null, averageOpponentDelta: null, averageOpponentPositive: null, averageOpponentNegative: null,
  ...values,
});
const performanceStats = () => ({
  roleId: 1,
  versions: [statsRow('1007', {
    rounds: 4, selectedRounds: 1, selections: 2, selectionRate: 25, banRounds: 4, banRate: 0,
    placementSamples: 2, averagePlacement: 7.5, winRate: 0, topFourRate: 0,
    placementDistribution: [0, 0, 0, 0, 0, 0, 1, 1], totalScoreSamples: 2, averageFinalScore: -2.5,
    scoreSamples: 1, unknownScoreSamples: 1, averageSelfDelta: -3.5, averageSelfPositive: 0, averageSelfNegative: -3.5,
    opponentSamples: 2, averageOpponentCount: 2, averageOpponentDelta: 1.75, averageOpponentPositive: 1.75, averageOpponentNegative: 0,
  }), statsRow('1013', {
    rounds: 12, selectedRounds: 8, selections: 10, selectionRate: 66.67, bans: 3, banRounds: 10, banRate: 30,
    placementSamples: 8, averagePlacement: 3.25, wins: 2, winRate: 25, topFour: 6, topFourRate: 75,
    placementDistribution: [2, 1, 1, 2, 1, 0, 1, 0], totalScoreSamples: 10, averageFinalScore: 6.4,
    scoreSamples: 7, unknownScoreSamples: 3, averageSelfDelta: 1.25, averageSelfPositive: 2.5, averageSelfNegative: -1.25,
    opponentSamples: 4, averageOpponentCount: 0.57, averageOpponentDelta: -0.75, averageOpponentPositive: 0.5, averageOpponentNegative: -1.25,
  })],
  unversioned: statsRow(null, { rounds: 928374, selections: 928374, bans: 928374, averageSelfDelta: 928374, scoreSamples: 928374 }),
});
const statsHistory = [
  { version: '0930', certainty: 'confirmed', summary: '早期版本' },
  { version: '1007', certainty: 'confirmed', summary: '上个版本' },
  { version: '1013', certainty: 'confirmed', summary: '当前版本' },
];
const textOnly = html => html.replace(/<[^>]*>/g, '');

test('version statistics show outcomes, eight placements, pick/ban rates and separate skill impact', async () => {
  const data = performanceStats();
  const before = JSON.stringify(data);
  const f = render({ history: statsHistory, response: async url => url.endsWith('/stats')
    ? jsonResponse(data) : jsonResponse({ version: '1013', animal: databaseAnimal }) });
  await f.settle();
  const container = f.elements.get('animal-stats');
  const selector = f.elements.get('animal-stat-version');
  const text = textOnly(container.innerHTML);
  assert.equal(selector.disabled, false);
  assert.equal(selector.value, '1013');
  assert.deepEqual([...selector.innerHTML.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]), ['1013', '1007', '0930']);
  assert.deepEqual([...selector.innerHTML.matchAll(/<option[^>]*>([^<]+)<\/option>/g)].map(match => match[1]), ['v26.10.13', 'v26.10.7', 'v26.9.30']);
  assert.match(text, /本版 12 局已确认对局.*10 次出场/);
  assert.match(text, /平均名次3\.25/);
  assert.match(text, /前四率75%/);
  assert.match(text, /夺冠率25%/);
  assert.match(text, /场均总分6\.4/);
  assert.match(text, /出场率66\.67%8 局出场/);
  assert.match(text, /禁用率30%3 局被禁用/);
  assert.match(text, /7 场完整技能记录.*3 场待补全/);
  assert.match(text, /对自己场均净收益\+1\.25分/);
  assert.match(text, /对其他玩家受影响者人均变化−0\.75分/);
  assert.match(text, /场均影响0\.57 人/);
  assert.deepEqual([...container.innerHTML.matchAll(/aria-label="第 (\d) 名：(\d+) 次"/g)].map(match => Number(match[2])), [2, 1, 1, 2, 1, 0, 1, 0]);
  assert.doesNotMatch(f.html + container.innerHTML + selector.innerHTML, /版本未知|animal-stats-unknown|928[ ,]?374/);
  assert.equal(container.attributes.get('aria-busy'), 'false');
  assert.equal(JSON.stringify(data), before, 'rendering must not rewrite API statistics');

  selector.value = '1007';
  selector.onchange();
  const previous = textOnly(container.innerHTML);
  assert.match(previous, /平均名次7\.5/);
  assert.match(previous, /前四率0%/);
  assert.match(previous, /夺冠率0%/);
  assert.match(previous, /场均总分-2\.5/);
  assert.match(previous, /对自己场均净收益−3\.5分/);
  assert.doesNotMatch(previous, /66\.67%|3\.25|6\.4/);

  selector.value = '0930';
  selector.onchange();
  const empty = textOnly(container.innerHTML);
  assert.match(empty, /尚无已确认对局/);
  assert.match(empty, /平均名次—/);
  assert.match(empty, /前四率—/);
  assert.match(empty, /夺冠率—/);
  assert.match(empty, /场均总分—/);
  assert.match(empty, /出场率—/);
  assert.match(empty, /禁用率—/);
  assert.match(empty, /尚无名次样本/);
  assert.doesNotMatch(empty, /\d+(?:\.\d+)?%/);
  assert.equal(f.calls.filter(call => call.url.endsWith('/stats')).length, 1, 'version switching uses the loaded version rows');
});

test('statistics retry restores historical-version navigation and switches to the selected version', async () => {
  const f = render({ history: statsHistory, response: async (url, options, attempt) => {
    if (!url.endsWith('/stats')) return jsonResponse({ version: '1013', animal: databaseAnimal });
    return attempt === 1 ? { ok: false } : jsonResponse(performanceStats());
  } });
  await f.settle();
  assert.match(f.elements.get('animal-stats').innerHTML, /暂时无法读取/);
  assert.equal(f.elements.get('animal-stat-version').disabled, true);
  assert.equal(f.elements.get('history-version-1007').disabled, true);
  assert.equal(typeof f.elements.get('animal-stat-retry').listeners.get('click'), 'function');
  await f.click('animal-stat-retry');
  assert.equal(f.elements.get('animal-stat-version').disabled, false);
  assert.equal(f.elements.get('history-version-1007').disabled, false);
  f.click('history-version-1007');
  assert.equal(f.elements.get('animal-stat-version').value, '1007');
  assert.match(textOnly(f.elements.get('animal-stats').innerHTML), /平均名次7\.5/);
  assert.equal(f.elements.get('performance').scrolled, true);
  assert.equal(f.elements.get('animal-stat-version').focused, true);
  assert.equal(f.calls.filter(call => call.url.endsWith('/stats')).length, 2);
});

test('original author and final optimizer are distinct credits in animal details', () => {
  const { html } = render({ optimizer: { name: '优化者#5678', status: 'confirmed', description: '定稿优化' } });
  assert.match(html, /原创作者：/);
  assert.match(html, /最终优化者：.*优化者#5678/);
  assert.match(html, /href="\/p\//);
  assert.match(html, /data-credit-feedback="author"/);
  assert.match(html, /data-credit-feedback="optimizer"/);
});

test('each confirmed optimizer has a separate profile link and escaped display name', () => {
  const names = ['第一位#1234', '第二位<img>#5678'];
  const { html } = render({ optimizer: { name: names.join('、'), names, status: 'confirmed' } });
  for (const name of names) assert.ok(html.includes(`href="/p/${encodeURIComponent(name)}"`));
  assert.match(html, /第二位&lt;img&gt;#5678/);
  assert.ok(!html.includes(`href="/p/${encodeURIComponent(names.join('、'))}"`));
});

test('missing, unconfirmed, and identical final optimizer credits are omitted', () => {
  for (const optimizer of [undefined, { name: '待确认', status: 'pending' }, { name: '某人#3456', status: 'pending' }, { name: '设计师#1234', status: 'confirmed' }, { name: ' 设计师#1234 ', status: 'confirmed' }, { name: '不需显示#1234', status: 'confirmed', sameAsAuthor: true }]) {
    const { html } = render({ optimizer });
    assert.doesNotMatch(html, /最终优化者：/);
    assert.match(html, /原创作者：/);
  }
});

test('retired pending table bookmarks return to the animal catalog', () => {
  for (const search of ['?pending=1', '?id=1&pending=1']) {
    const page = render({ search });
    assert.equal(page.redirectedTo, '/catalog#animals');
    assert.doesNotMatch(page.html, /<table\b|pending-download|待确认表/);
    assert.equal(page.calls.length, 0);
  }
});

test('animal details keep feedback controls without the retired confirmation table', () => {
  const { html } = render({ history: [] });
  assert.match(html, /data-credit-feedback="author"/);
  assert.match(html, /暂无历史修订记录/);
  assert.doesNotMatch(html, /pending=1|animal-history-pending|待确认表|补全图鉴资料/);
});

test('detail history displays a retry control after failure and renders full history after retry without reloading', async () => {
  const records = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  const page = render({ lazyHistory: true, response: (url, options, attempt) => {
    if (url === '/data/animal-history.json') return attempt === 1 ? { ok: false } : { ok: true, json: async () => records };
    if (url.endsWith('/stats')) return { ok: true, json: async () => ({ versions: [] }) };
    return { ok: false };
  } });
  assert.match(page.html, /正在读取历史资料/);
  await page.settle();
  assert.match(page.elements.get('animal-history-content').innerHTML, /id="history-retry"/);
  await page.click('history-retry');
  await page.settle();
  assert.match(page.elements.get('animal-history-content').innerHTML, /detail-timeline/);
  assert.match(page.elements.get('animal-history-content').innerHTML, /data-credit-feedback="revision"/);
  assert.equal(page.elements.get('animal-history-content').attributes.get('aria-busy'), 'false');
  assert.equal(page.calls.filter(call => call.url === '/data/animal-history.json').length, 2);
  assert.equal(page.calls.filter(call => call.url === '/api/animals/1').length, 1, 'history retry retains the current mechanics instead of rebuilding the page');
});

test('historical version statistics wait for delayed history metadata before binding navigation', async () => {
  let resolveHistory;
  const records = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  const page = render({ lazyHistory: true, response: url => {
    if (url === '/data/animal-history.json') return new Promise(resolve => { resolveHistory = resolve; });
    if (url.endsWith('/stats')) return { ok: true, json: async () => ({ versions: [] }) };
    return { ok: false };
  } });
  await page.settle();
  assert.equal(page.elements.get('animal-stat-version').disabled, true);
  resolveHistory({ ok: true, json: async () => records });
  await page.settle();
  assert.match(page.elements.get('animal-stat-version').innerHTML, /value="1007"/);
  assert.equal(page.elements.get('animal-stat-version').disabled, false);
});

test('lazy history restores hero discussion sources without replacing mechanics or duplicating requests', async () => {
  const records = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  const page = render({ authorSource: '', lazyHistory: true, response: url => url === '/data/animal-history.json'
    ? { ok: true, json: async () => records } : { ok: false } });
  assert.doesNotMatch(page.html.slice(0, page.html.indexOf('detail-index')), /议事厅记录/);
  await page.settle();
  const provenance = page.elements.get('animal-provenance');
  assert.equal(provenance.hidden, false);
  assert.match(provenance.innerHTML, /议事厅记录/);
  assert.match(provenance.innerHTML, /href="http:\/\/localhost\/discussions\?topic=/);
  assert.doesNotMatch(provenance.innerHTML, /javascript:|<script>/);
  assert.equal(page.calls.filter(call => call.url === '/data/animal-history.json').length, 1);
  assert.equal(page.calls.filter(call => call.url === '/api/animals/1').length, 1);
});
