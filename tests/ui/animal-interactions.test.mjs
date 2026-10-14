import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const dist = new URL('../../dist/', import.meta.url);
const source = readFileSync(new URL('js/app.js', dist), 'utf8');
function renderGuide() {
  const elements = new Map(['role-grid', 'timing-list', 'animal-interaction-list'].map(id => [id, { innerHTML: '' }]));
  const scope = { window: {}, document: { getElementById: id => elements.get(id) } };
  runInNewContext(readFileSync(new URL('js/roles.js', dist), 'utf8'), scope);
  runInNewContext(readFileSync(new URL('js/animal-card-front.js', dist), 'utf8'), scope);
  runInNewContext(readFileSync(new URL('js/animal-reference-preview.js', dist), 'utf8'), scope);
  runInNewContext(source.slice(0, source.indexOf('const hoverAvailable=')) + '\nwindow.renderInteraction=animalInteractionMarkup;', scope);
  return { ...scope.window, cards: elements.get('role-grid').innerHTML, supplements: elements.get('animal-interaction-list').innerHTML };
}

test('both guides keep per-animal supplements in their own section and card backs lead to full introductions', () => {
  const guide = renderGuide();
  const ids = [...guide.supplements.matchAll(/id="animal-interaction-(\d+|god)"/g)].map(match => match[1]);
  assert.deepEqual(ids, [...Array.from({ length: guide.ZOO_ROLES.length }, (_, i) => String(i + 1)), 'god']);
  for (const role of [...guide.ZOO_ROLES, guide.ZOO_GOD]) {
    assert.match(guide.supplements, new RegExp(`id="animal-interaction-${role.id}"`));
    if (role.id !== 'god') assert.match(guide.cards, new RegExp(`href="/animal.html\\?id=${role.id}"`));
  }
  assert.doesNotMatch(guide.cards, /角色定位|class="role-position"/);
  assert.doesNotMatch(guide.cards, /class="rule-reference"|动物交互补充说明|动物详情 · 版本历史与统计/);
  assert.match(guide.cards, /title="点击查看图鉴"/);
  assert.doesNotMatch(guide.cards, /role-back-bottom|查看完整介绍/);
  for (const filename of ['index.html', 'manual.html']) {
    const html = readFileSync(new URL(filename, dist), 'utf8');
    assert.match(html, /href="css\/animal-interactions\.css"/);
    assert.ok(html.indexOf('id="animal-interactions"') > html.indexOf('id="supplements"'));
    assert.match(html, /id="animal-interaction-list"/);
    assert.ok(html.indexOf('js/animal-card-front.js') < html.indexOf('js/animal-reference-preview.js'));
    assert.ok(html.indexOf('js/animal-reference-preview.js') < html.indexOf('js/app.js'));
    assert.ok(html.indexOf('css/animal-reference-preview.css') > html.indexOf('css/theme.css'));
  }
});

test('guide interactions use the same highlighted animal and skill references as detail interactions', () => {
  const guide = renderGuide();
  const target = guide.ZOO_ROLES.find(role => role.id === 20), owner = guide.ZOO_ROLES.find(role => role.id === 19);
  const html = guide.renderInteraction({ ...owner, interactions: [`${target.name}会影响${owner.name}。`] });
  assert.match(html, /<strong><a class="animal-reference"[^>]*data-animal-preview="20"[^>]*>熊猫「团宠」<\/a><\/strong>/);
  assert.doesNotMatch(html, /data-animal-preview="11"|data-animal-preview="19"/);
  assert.match(html, /鸳鸯/);
});

test('supplement rendering escapes names, skill titles and interaction text', () => {
  const guide = renderGuide();
  const html = guide.renderInteraction({ id: 1, name: '<img src=x>', skill: '<script>bad()</script>', interactions: ['<b>原文 & 说明</b>'] });
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(html, /&lt;b&gt;原文 &amp; 说明&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<img|<script|<b>/);
});

function navigation(hash, { loading = false } = {}) {
  const listeners = new Map(), scrolls = [], history = [];
  const outer = { open: false };
  const entry = { open: false, scrollIntoView: () => scrolls.push({ outer: outer.open, entry: entry.open }) };
  const classes = new Set(loading ? ['homepage-loading'] : []);
  const scope = { location: { hash }, guideMotion: { matches: true }, cancelReveal() {}, hideTimingPreview() {}, revealRole() {},
    history: { pushState: (...args) => history.push(args[2]) },
    document: { documentElement: { classList: { contains: name => classes.has(name) } },
      getElementById: id => id === 'animal-interactions' ? outer : id === 'animal-interaction-5' ? entry : null,
      addEventListener: (name, listener) => listeners.set(`document:${name}`, listener) },
    window: { addEventListener: (name, listener) => listeners.set(name, listener) },
  };
  runInNewContext(source.slice(source.indexOf('function openGuideReference(')), scope);
  return { scope, outer, entry, scrolls, history, listeners, classes };
}

test('deep links open the supplement and animal entry before scrolling, after the page is ready', () => {
  const f = navigation('#animal-interaction-5', { loading: true });
  assert.equal(f.outer.open, false);
  f.classes.delete('homepage-loading');
  f.listeners.get('homepage:ready')();
  assert.deepEqual(f.scrolls, [{ outer: true, entry: true }]);
  assert.equal(f.scope.openGuideReference('#animal-interaction-999'), false);
  assert.equal(f.scope.openGuideReference('#animal-interaction-5" onclick="bad()'), false);
});

test('same-page supplement links expand a closed entry without blocking modified clicks', () => {
  const f = navigation('');
  const event = { target: { closest: () => ({ getAttribute: () => '#animal-interaction-5' }) }, button: 0, preventDefault() { this.defaultPrevented = true; } };
  f.listeners.get('document:click')({ ...event, ctrlKey: true });
  assert.equal(f.outer.open, false);
  f.listeners.get('document:click')(event);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(f.scrolls, [{ outer: true, entry: true }]);
  assert.deepEqual(f.history, ['#animal-interaction-5']);
});
