import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = name => readFileSync(new URL(`../../dist/js/${name}`, import.meta.url), 'utf8');
const context = { window: {} };
runInNewContext(source('animal-diff.js'), context);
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

function render({ search = '?id=1', authorName = '设计师#1234', authorSource = '/discussions?topic=source', optimizer, history } = {}) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', value: '', setAttribute() {}, addEventListener() {} });
    return elements.get(id);
  };
  const sandbox = {
    window: { ZOO_VERSION: '1013', ZOO_ROLES: [{ id: 1, name: '测试动物', title: '<img onerror=bad>', skill: '技能', effect: '描述', brief: '核心机制', when: '赛后', rules: '完整规则', interactions: ['与测试对手交互<script>'] }, { id: 2, name: '测试对手' }],
      ZOO_PHOTOS: [], ZOO_ANIMAL_HISTORY: { 1: { author: { name: authorName, status: 'confirmed', description: '<script>bad()</script>', sourceUrl: authorSource }, pending: [{ field: '早期规则', reason: '<b>待确认</b>' }], history: [{ version: '1013', before: '旧的<script>', after: '新的<script>', summary: '调整', sources: [{ label: '来源', kind: 'proposal', url: 'javascript:bad()' }] }] } } },
    document: { getElementById: element, querySelectorAll: () => [], addEventListener() {}, title: '' }, location: { origin: 'http://localhost', pathname: '/animal.html', search },
    URL, URLSearchParams, Intl, AbortController, fetch: async () => ({ ok: false }), setTimeout,
  };
  sandbox.window.ZOO_ANIMAL_HISTORY[1].optimizer = optimizer;
  if (history) sandbox.window.ZOO_ANIMAL_HISTORY[1].history = history;
  runInNewContext(source('animal-diff.js'), sandbox);
  runInNewContext(source('animal-credit-feedback.js'), sandbox);
  runInNewContext(source('animal-detail.js'), sandbox);
  return { html: element('animal-content').innerHTML, elements };
}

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
  assert.deepEqual(shown, ['同刻后续修订', '最新版本较晚记录', '最新版本较早记录', '旧版本较晚代码记录', '九月版', '原始PDF']);
  assert.deepEqual(history.map(event => event.summary), original);
});

test('invalid animal identifiers show an error rather than another animal', () => {
  for (const search of ['?id=999', '?id=abc', '?id=-1', '']) {
    const { html } = render({ search });
    assert.match(html, /未找到这只动物/);
    assert.doesNotMatch(html, /id="animal-name"/);
  }
});

test('full skill registration and interactions open by default with links to other animals', () => {
  const { html } = render();
  assert.match(html, /<details[^>]*id="animal-skill-full"[^>]*open/);
  assert.match(html, /<details[^>]*id="animal-interactions-current"[^>]*open/);
  assert.match(html, /href="http:\/\/localhost\/animal\.html\?id=2">测试对手<\/a>/);
  assert.match(html, /交互&lt;script&gt;/);
});

test('original author and final optimizer are distinct credits in animal details', () => {
  const { html } = render({ optimizer: { name: '优化者#5678', status: 'confirmed', description: '定稿优化' } });
  assert.match(html, /原创作者：/);
  assert.match(html, /最终优化者：.*优化者#5678/);
  assert.match(html, /href="\/p\//);
  assert.match(html, /data-credit-feedback="author"/);
  assert.match(html, /data-credit-feedback="optimizer"/);
});

test('missing, unconfirmed, and identical final optimizer credits are omitted', () => {
  for (const optimizer of [undefined, { name: '待确认', status: 'pending' }, { name: '某人#3456', status: 'pending' }, { name: '设计师#1234', status: 'confirmed' }, { name: ' 设计师#1234 ', status: 'confirmed' }, { name: '不需显示#1234', status: 'confirmed', sameAsAuthor: true }]) {
    const { html } = render({ optimizer });
    assert.doesNotMatch(html, /最终优化者：/);
    assert.match(html, /原创作者：/);
  }
});

test('pending table presents unresolved information safely with a downloadable export', () => {
  const { html } = render({ search: '?pending=1' });
  assert.match(html, /<table\b/);
  assert.match(html, /早期规则/);
  assert.match(html, /&lt;b&gt;待确认&lt;\/b&gt;/);
  assert.match(html, /id="pending-download"/);
});

test('each confirmed optimizer has a separate profile link and escaped display name', () => {
  const names = ['第一位#1234', '第二位<img>#5678'];
  const { html } = render({ optimizer: { name: names.join('、'), names, status: 'confirmed' } });
  for (const name of names) assert.ok(html.includes(`href="/p/${encodeURIComponent(name)}"`));
  assert.match(html, /第二位&lt;img&gt;#5678/);
  assert.ok(!html.includes(`href="/p/${encodeURIComponent(names.join('、'))}"`));
});
