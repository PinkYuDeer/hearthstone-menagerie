import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
const file = name => readFileSync(new URL(`../../dist/${name}`, import.meta.url), 'utf8');
runInNewContext(file('js/roles.js'), { window });
runInNewContext(file('js/animal-history.js'), { window });
const records = window.ZOO_ANIMAL_HISTORY;

test('all homepage animals have designer descriptions and sourced history', () => {
  assert.equal(Object.keys(records).length, window.ZOO_ROLES.length);
  for (const role of window.ZOO_ROLES) {
    const item = records[role.id];
    assert.ok(item.author.description, role.name);
    assert.ok(item.history.length, role.name);
    for (const event of item.history) {
      assert.notEqual(event.before, event.after, `${role.name}: ${event.summary}`);
      assert.ok(event.sources.length);
      for (const source of event.sources) {
        assert.match(source.url, /^(https:\/\/github\.com\/PinkYuDeer\/hearthstone-menagerie\/commit\/|\/discussions\?topic=|\/manual\.html|\/assets\/rules-history\/(?:initial-undated|0930)\.pdf#page=\d+$)/);
      }
      if (event.date) assert.ok(Number.isFinite(Date.parse(event.date)));
    }
  }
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
    assert.equal(archive.date, null, 'no PDF metadata is promoted to a release date');
    const path = archive.sources[0].url.split('#')[0];
    assert.equal(file(path.slice(1)).startsWith('%PDF-'), true);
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

test('unverified early authors stay pending and have a confirmation export', () => {
  const pending = Object.values(records).filter(item => item.author.status === 'pending');
  assert.equal(pending.length, 23);
  assert.ok(pending.every(item => item.pending.some(field => /作者/.test(field.field))));
  const csv = readFileSync(new URL('../../docs/animal-history-pending.csv', import.meta.url), 'utf8');
  for (const role of window.ZOO_ROLES.filter(role => records[role.id].author.status === 'pending')) {
    assert.ok(csv.includes(`"${role.id}","${role.name}"`));
  }
});

test('final optimizers are recorded separately and unresolved attributions appear in both exports', () => {
  for (const role of window.ZOO_ROLES) {
    const item = records[role.id];
    assert.ok(item.optimizer.description);
    assert.ok(item.pending.some(field => field.field === '最终优化者'));
    assert.notEqual(item.optimizer, item.author);
  }
  const exported = readFileSync(new URL('../../docs/animal-history-pending.csv', import.meta.url), 'utf8');
  assert.match(exported, /已确认原创作者.*已确认最终优化者/);
  assert.equal(readFileSync(new URL('../../dist/assets/animal-history-pending.csv', import.meta.url), 'utf8'), exported);
});

test('both catalog pages load provenance before rendering and expose confirmation tables', () => {
  for (const page of ['index.html', 'manual.html']) {
    const html = file(page);
    assert.ok(html.indexOf('js/animal-history.js') < html.indexOf('js/app.js'));
    assert.match(html, /href="\/animal\.html\?pending=1"/);
  }
  assert.match(file('js/scene.js'), /detail\.href = `\/animal\.html\?id=\$\{role\.id\}`/);
  assert.match(file('js/app.js'), /role-author-description/);
});
