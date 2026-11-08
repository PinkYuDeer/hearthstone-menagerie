import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { applyConfirmedAnimalCredits, pendingCreditsCsv } from '../../tools/rules/update-animal-credits.mjs';

const window = {};
const file = name => readFileSync(new URL(`../../dist/${name}`, import.meta.url), 'utf8');
runInNewContext(file('js/roles.js'), { window });
window.ZOO_ANIMAL_HISTORY = JSON.parse(file('data/animal-history.json'));
const records = window.ZOO_ANIMAL_HISTORY;

test('all homepage animals have designer descriptions and sourced history', () => {
  assert.ok(window.ZOO_ROLES.every(role => records[role.id]), 'every current catalog animal has a historical record');
  for (const role of window.ZOO_ROLES) {
    const item = records[role.id];
    assert.ok(item.author.description, role.name);
    assert.ok(item.history.length, role.name);
    assert.ok(item.history.some(event => event.sources.length), `${role.name} retains original historical evidence`);
    for (const event of item.history) {
      assert.notEqual(event.before, event.after, `${role.name}: ${event.summary}`);
      if (!event.sources.length) {
        if (event.kind === 'editorial') {
          if (event.editorialBatch === '2026-10-14-interactions') {
            assert.equal(event.revisionAuthor.name, event.editorialAuthor);
            assert.equal(event.revisionAuthor.status, 'confirmed');
          } else {
            assert.match(event.revisionId, /^animal-7-editorial-2026-11-08-parrot-interactions/);
            assert.equal(event.revisionAuthor.status, 'confirmed');
            assert.equal(event.revisionAuthor.name, 'PinkYuDeer#5929');
          }
          // The latest 1107 revision supersedes earlier interaction text.
          const adopted = item.history.findLast(other => other.version === '1107' && other.diffs?.some(diff => diff.field === 'interactions'));
          const current = adopted ? adopted.diffs.find(diff => diff.field === 'interactions').after : event.after;
          assert.equal(current, role.interactions.join('\n'), 'record the current catalog text without inventing an external source');
          assert.equal(event.diffs.find(diff => diff.field === 'interactions').before, event.before);
          assert.equal(event.diffs.find(diff => diff.field === 'interactions').after, event.after);
          continue;
        }
        // These current interaction updates only linked to the retiring
        // manual supplements; retain the records with attribution pending.
        assert.match(event.revisionId, /^animal-(?:7|11)-rules-1013$/);
        assert.equal(event.opinionStatus, 'pending');
        assert.equal(event.revisionAuthor.status, 'pending');
      }
      for (const source of event.sources) {
        assert.match(source.url, /^(https:\/\/github\.com\/PinkYuDeer\/hearthstone-menagerie\/commit\/|\/discussions\?topic=|\/assets\/rules-history\/(?:initial-undated|0930)\.pdf#page=\d+$)/);
      }
      if (event.date) assert.ok(Number.isFinite(Date.parse(event.date)));
    }
  }
});

test('parrot has one consolidated editorial revision today with the confirmed author and final interactions', () => {
  const edits = records[7].history.filter(event => event.kind === 'editorial' && event.date === '2026-11-08');
  assert.equal(edits.length, 1);
  assert.equal(edits[0].revisionAuthor.name, 'PinkYuDeer#5929');
  assert.equal(edits[0].revisionAuthor.status, 'confirmed');
  assert.equal(window.ZOO_ROLES.find(role => role.name === '鹦鹉').interactions.length, 10);
  assert.equal(edits[0].after, window.ZOO_ROLES.find(role => role.name === '鹦鹉').interactions.join('\n'));
  assert.ok(edits[0].before.includes('复制小鹿「联动」或鼠鼠「偷梁换柱」'), 'retain the initial text before all edits today');
  assert.ok(edits[0].after.includes('复制穿山甲「禁上怪」或犀牛「铁皮铁甲」时，原持有者与复制者不受限制。'));
});

test('both supplied PDFs cover exactly their documented animals and preserve earlier mechanisms', () => {
  const archives = Object.values(records).flatMap(item => item.history.filter(event => event.pdfArchive));
  assert.equal(archives.filter(event => event.pdfArchive === 'initial').length, 10);
  assert.equal(archives.filter(event => event.pdfArchive === '0930').length, 20);
  const event = (id, key) => records[id].history.find(item => item.pdfArchive === key);
  assert.match(event(2, 'initial').after, /上浮1位/);
  assert.match(event(2, '0930').after, /上浮2位/);
  assert.match(event(4, 'initial').after, /神灵瞭望/);
  assert.match(event(4, '0930').after, /联动/);
  assert.match(event(10, 'initial').after, /借势/);
  assert.match(event(10, '0930').after, /魅惑/);
  assert.match(event(12, '0930').after, /让你扣分≥10分/);
  assert.equal(records[21].history.some(event => event.pdfArchive), false);
  for (const archive of archives) {
    assert.equal(archive.date, archive.pdfArchive === 'initial' ? '2026-09-27' : '2026-09-30', 'archive dates follow the user-confirmed handbook dates');
    const path = archive.sources[0].url.split('#')[0];
    assert.equal(file(path.slice(1)).startsWith('%PDF-'), true);
  }
});

test('handbook and first-week revisions retain the confirmed author and complete BattleTags', () => {
  for (const [id, record] of Object.entries(records)) {
    for (const event of record.history) {
      if (event.pdfArchive || event.version === '1007') {
        assert.equal(event.revisionAuthor.name, '念你一代宗师#51999', `${id}: ${event.revisionId}`);
        assert.equal(event.revisionAuthor.status, 'confirmed');
      }
      for (const name of [event.revisionAuthor?.name, ...(event.revisionAuthor?.names || [])]) {
        if (name?.includes('PinkYuDeer')) assert.equal(name, 'PinkYuDeer#5929', `${id}: ${event.revisionId}`);
      }
      if (event.pdfArchive === 'initial') assert.equal(event.version, '0927');
    }
  }
});

test('1007 history connects back to PDF rules and early missing-rule notices are updated', () => {
  const earliestCode = records[4].history.find(event => event.version === '1007');
  assert.match(earliestCode.before, /联动/);
  assert.ok(earliestCode.sources.some(source => source.url.startsWith('/assets/rules-history/0930.pdf')));
  for (let id = 1; id <= 20; id++) {
    assert.equal(records[id].pending.some(item => item.field === '1007 之前的首次发布版本与规则'), false);
    assert.ok(records[id].pending.some(item => item.field === '首次发布与准确日期'));
  }
});

test('rooster credits the user-confirmed designer and preserves the distinct proposal submitter', () => {
  const author = records[24].author;
  assert.equal(author.name, 'MMM#5212');
  assert.equal(author.status, 'confirmed');
  assert.match(author.description, /念你一代宗师#51999/);
  assert.match(author.sourceUrl, /^\/discussions\?topic=/);
});

test('all original authors are now confirmed and resolved credit requests are removed', () => {
  const pending = Object.values(records).filter(item => item.author.status === 'pending');
  assert.equal(pending.length, 0);
  for (let id = 1; id <= 23; id++) {
    assert.equal(records[id].pending.some(item => ['原始作者', '最终优化者'].includes(item.field)), false);
    assert.ok(records[id].pending.some(item => item.field.includes('首次发布')));
    assert.ok(records[id].pending.some(item => item.field === '早期调整的意见来源'));
  }
});

test('user-confirmed credits exactly match the supplied 1013 attribution table', () => {
  const confirmed = JSON.parse(readFileSync(new URL('../../project/data/rules-history/animal-credits-1013.json', import.meta.url), 'utf8'));
  assert.equal(confirmed.version, '1013');
  assert.equal(confirmed.animals.length, 23);
  assert.deepEqual(confirmed.animals.map(item => item.id), Array.from({ length: 23 }, (_, i) => i + 1));
  for (const credit of confirmed.animals) {
    const item = records[credit.id];
    assert.equal(item.author.name, credit.author);
    assert.equal(item.author.status, 'confirmed');
    assert.equal(item.author.sourceKind, 'user-confirmation');
    assert.equal(item.author.sourceVersion, '1013');
    assert.equal(item.author.sourceUrl, null, 'user confirmation has no invented link');
    assert.equal(item.optimizer.status, 'confirmed');
    assert.equal(item.optimizer.sourceKind, 'user-confirmation');
    assert.equal(item.optimizer.sourceUrl, null);
    const names = credit.optimizers.length ? credit.optimizers : [credit.author];
    assert.deepEqual(Array.from(item.optimizer.names), names);
    assert.equal(item.optimizer.name, names.join('、'));
    assert.equal(item.optimizer.sameAsAuthor, credit.optimizers.length === 0);
  }
  assert.deepEqual(Array.from(records[3].optimizer.names), ['大嘟丨落叶#5558', '唛唛唛朴#5320']);
  assert.deepEqual(Array.from(records[4].optimizer.names), ['灼眼的杀手#51183', '大嘟丨落叶#5558']);
  assert.equal(records[17].optimizer.name, 'MMM#5212');
});

test('final optimizers remain separate and only unresolved attributions remain in both exports', () => {
  for (const role of window.ZOO_ROLES) {
    const item = records[role.id];
    assert.ok(item.optimizer.description);
    assert.equal(item.pending.some(field => field.field === '最终优化者'), role.id >= 24);
    assert.notEqual(item.optimizer, item.author);
  }
  const exported = readFileSync(new URL('../../project/data/rules-history/animal-history-pending.csv', import.meta.url), 'utf8');
  assert.match(exported, /已确认原创作者.*已确认最终优化者/);
  assert.match(exported, /"1","狮子","1107","念你一代宗师#51999",""/);
  assert.match(exported, /"3","鼠鼠","1107","念你一代宗师#51999","大嘟丨落叶#5558、唛唛唛朴#5320"/);
  assert.equal(exported.includes('"原始作者；'), false);
  const exportedAnimals = [...exported.matchAll(/^"(\d+)","([^"]+)",/gm)].map(([, id, name]) => ({ id: Number(id), name }));
  assert.equal(exportedAnimals.length, Object.values(records).filter(item => item.pending.length).length);
  for (const role of window.ZOO_ROLES) assert.equal(exportedAnimals.find(item => item.id === role.id)?.name, role.name);
  assert.equal(exported.replaceAll('\r\n', '\n'), pendingCreditsCsv(records, exportedAnimals, window.ZOO_VERSION).replaceAll('\r\n', '\n'));
  assert.equal(readFileSync(new URL('../../dist/assets/animal-history-pending.csv', import.meta.url), 'utf8'), exported);
});

test('reapplying credits preserves animal history and newer authors without duplicate pending changes', () => {
  const copy = JSON.parse(JSON.stringify(records));
  const originalHistory = JSON.stringify(Object.values(copy).map(item => item.history));
  const laterCredits = JSON.stringify([24, 25, 26, 27].map(id => copy[id]));
  applyConfirmedAnimalCredits(copy);
  const first = JSON.stringify(copy);
  applyConfirmedAnimalCredits(copy);
  assert.equal(JSON.stringify(copy), first);
  assert.equal(JSON.stringify(Object.values(copy).map(item => item.history)), originalHistory);
  assert.equal(JSON.stringify([24, 25, 26, 27].map(id => copy[id])), laterCredits);
  assert.equal(copy[25].author.name, '大嘟丨落叶#5558');
  assert.equal(copy[26].author.name, '鲍勃救我#5339');
  assert.equal(copy[27].author.name, '木意#51658');
  assert.match(readFileSync(new URL('../../tools/rules/import-pdf-history.mjs', import.meta.url), 'utf8'), /applyConfirmedAnimalCredits\(records\)/);
});

test('catalog and detail pages keep animal links without retired confirmation tables', () => {
  for (const page of ['index.html', 'manual.html']) {
    const html = file(page);
    assert.ok(html.indexOf('js/animal-history-summary.js') < html.indexOf('js/app.js'));
    assert.doesNotMatch(html, /pending=1|animal-history-pending|待确认表/);
  }
  assert.doesNotMatch(file('animal.html'), /pending=1|animal-history-pending|待确认资料/);
  assert.match(file('js/scene.js'), /detail\.href = `\/animal\.html\?id=\$\{role\.id\}`/);
  assert.match(file('js/animal-card-front.js'), /role-credits/);
});
