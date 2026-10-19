import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/navigation.js', import.meta.url), 'utf8');
class Element {
  constructor(tagName = 'A', attributes = {}, content = '') {
    this.tagName = tagName; this.attributes = new Map(Object.entries(attributes)); this.innerHTML = content;
    this.dataset = {}; this.children = []; this.listeners = new Map();
    if (attributes['data-nav-icon']) this.dataset.navIcon = attributes['data-nav-icon'];
    if (attributes.href) this.href = attributes.href;
  }
  querySelector(selector) {
    const icon = selector.match(/^\[data-nav-icon="([^"]+)"\]$/)?.[1];
    return this.children.find(node => icon ? node.dataset.navIcon === icon : selector === '.nav-identity' && node.attributes.get('class') === 'nav-identity') || null;
  }
  insertBefore(node, next) {
    if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
    node.parentElement = this; this.children.splice(this.children.indexOf(next), 0, node);
  }
  append(node) {
    if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
    node.parentElement = this; this.children.push(node);
  }
  insertAdjacentHTML(position, html) { assert.equal(position, 'afterbegin'); this.innerHTML = html + this.innerHTML; }
  addEventListener(event, callback) { this.listeners.set(event, callback); }
}
function harness(links, { identity = true, account } = {}) {
  const nav = new Element('NAV'), head = new Element('HEAD');
  for (const [name, attributes = {}] of links) nav.append(new Element('A', { 'data-nav-icon': name, href: '/' + name, ...attributes }, name));
  if (identity) nav.append(new Element('SPAN', { class: 'nav-identity' }));
  const label = account && { id: 'session-identity-label', closest: () => null };
  const document = {
    cookie: '', head,
    getElementById: id => id === 'session-identity-label' ? label : head.children.find(node => node.id === id) || null,
    querySelectorAll: selector => selector === 'nav[aria-label="赛事导航"], nav[aria-label="主要导航"]' ? [nav] : selector === '[data-nav-icon]' ? nav.children.filter(node => node.dataset.navIcon) : [],
    createElement: tagName => new Element(tagName.toUpperCase()),
  };
  const context = vm.createContext({ document, location: { pathname: '/catalog' }, addEventListener() {},
    fetch: async () => ({ json: async () => ({ enabled: true, account }) }),
  });
  const run = () => vm.runInContext(client, context, { filename: 'navigation.js' });
  run();
  return { nav, head, context, run, order: () => nav.children.map(node => node.dataset.navIcon || 'identity') };
}

test('all main page navigation declares the bureau immediately before discussions', () => {
  let pages = 0;
  for (const file of readdirSync(new URL('../../dist/', import.meta.url)).filter(file => file.endsWith('.html'))) {
    const html = readFileSync(new URL('../../dist/' + file, import.meta.url), 'utf8');
    const nav = html.match(/<nav\b[^>]*aria-label="(?:赛事导航|主要导航)"[^>]*>[\s\S]*?<\/nav>/)?.[0];
    if (!nav) continue;
    pages++;
    const links = [...nav.matchAll(/data-nav-icon="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, ['catalog', 'arena', 'bureau', 'discussions'], file);
    assert.match(html, /<script\b[^>]*src="\/?js\/navigation\.js"[^>]*defer/, file);
    assert.equal((nav.match(/href="\/god-bureau"/g) || []).length, 1, file);
  }
  assert.ok(pages >= 9, 'includes home, role manual, arena, catalog, animal, discussions, profile, coins and bureau');
});

test('shared navigation injects the bureau before discussions, or before identity when discussions is absent', () => {
  for (const links of [[['catalog'], ['arena'], ['discussions']], [['catalog'], ['arena']]]) {
    const h = harness(links);
    const expected = links.some(([name]) => name === 'discussions')
      ? ['catalog', 'arena', 'bureau', 'discussions', 'identity'] : ['catalog', 'arena', 'bureau', 'identity'];
    assert.deepEqual(h.order(), expected);
    const bureau = h.nav.querySelector('[data-nav-icon="bureau"]');
    assert.equal(bureau.href, '/god-bureau'); assert.equal(bureau.textContent, '神明调度局');
    assert.match(bureau.innerHTML, /^<svg\b[^>]*aria-hidden="true"[^>]*focusable="false"/);
    h.run();
    assert.deepEqual(h.order(), expected);
    assert.equal((bureau.innerHTML.match(/<svg\b/g) || []).length, 1);
  }
  assert.deepEqual(harness([['catalog'], ['arena']], { identity: false }).order(), ['catalog', 'arena', 'bureau']);
});

test('shared navigation reorders the original link and preserves active-page attributes and mounted icons', () => {
  for (const current of ['bureau', 'discussions']) {
    const h = harness([['catalog'], ['arena'], ['discussions', current === 'discussions' ? { 'aria-current': 'page' } : {}], ['bureau', current === 'bureau' ? { 'aria-current': 'page' } : {}]]);
    const bureau = h.nav.querySelector('[data-nav-icon="bureau"]');
    const originalMarkup = bureau.innerHTML;
    assert.deepEqual(h.order(), ['catalog', 'arena', 'bureau', 'discussions', 'identity']);
    assert.equal(h.nav.querySelector(`[data-nav-icon="${current}"]`).attributes.get('aria-current'), 'page');
    h.run();
    assert.equal(h.nav.querySelector('[data-nav-icon="bureau"]'), bureau);
    assert.equal(bureau.innerHTML, originalMarkup);
    assert.equal(h.nav.children.filter(node => node.dataset.navIcon === 'bureau').length, 1);
  }
});

test('only judges with an unconfigured divine office load its prompt and reuse the script', async () => {
  for (const account of [{ canJudge: false }, { canJudge: true, divineOffice: { configuredAt: '2026-10-17T00:00:00Z' } }]) {
    const h = harness([['catalog'], ['discussions']], { account });
    await h.context.ZooAccountReady;
    assert.equal(h.head.children.some(node => node.src === '/js/divine-office.js'), false);
  }
  const account = { canJudge: true, divineOffice: { configuredAt: null } };
  const h = harness([['catalog'], ['discussions']], { account });
  await h.context.ZooAccountReady;
  const script = h.head.children.find(node => node.src === '/js/divine-office.js');
  assert.ok(script); assert.equal(script.id, 'zoo-divine-office-script'); assert.equal(script.defer, true);
  h.run(); await h.context.ZooAccountReady;
  assert.equal(h.head.children.filter(node => node.src === '/js/divine-office.js').length, 1);
  const considered = [];
  h.context.ZooDivineOffice = { consider: value => considered.push(value) };
  script.listeners.get('load')();
  assert.equal(considered[0], account);
  h.run(); await h.context.ZooAccountReady;
  assert.equal(considered.at(-1), account);
  assert.equal(h.head.children.filter(node => node.src === '/js/divine-office.js').length, 1);
});
