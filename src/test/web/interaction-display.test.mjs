import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { Document, Element } from '#test/web/support/dom.mjs';

const catalog = publicCatalog();
const source = Object.fromEntries(await Promise.all(['animal-reference-preview.js', 'interaction-display.js', 'app.js']
  .map(async name => [name, await readFile(new URL(`../../main/web/js/${name}`, import.meta.url), 'utf8')])));
function page({ loadHelper = true } = {}) {
  const document = new Document(), listeners = new Map(), histories = [];
  const window = { ZOO_ROLES: catalog.roles, ...catalog.globals,
    addEventListener(type, handler) { listeners.set(type, handler); } };
  const location = { origin: 'https://beta.example.test', hash: '' };
  const context = { document, window, location, URL, setTimeout, clearTimeout,
    history: { pushState(_state, _title, hash) { histories.push(hash); location.hash = hash; } } };
  if (loadHelper) {
    for (const name of ['animal-reference-preview.js', 'interaction-display.js']) runInNewContext(source[name], context);
  }
  return { document, window, location, context, listeners, histories };
}

test('policy links open their one local explanation and all closed parent sections, without leaving the page', async () => {
  const p = page(), role = catalog.roles.find(row => row.id === 31), display = p.window.ZooInteractionDisplay;
  p.document.body.innerHTML = `<details id="animal-interactions"><div>${display.tags(role)}${display.mechanisms()}</div></details>`;
  const link = p.document.querySelector('a[data-mechanism-link]'), target = p.document.getElementById(link.getAttribute('aria-controls'));
  const calls = [];
  target.scrollIntoView = options => calls.push(['scroll', options.block]);
  target.focus = options => calls.push(['focus', options.preventScroll]);
  const event = await p.document.dispatch('click', link);
  assert.equal(event.defaultPrevented, true);
  assert.equal(p.document.getElementById('animal-interactions').open, true);
  assert.equal(p.document.getElementById('interaction-mechanisms').open, true);
  assert.deepEqual(calls, [['scroll', 'center'], ['focus', true]]);
  assert.deepEqual(p.histories, [link.getAttribute('href')]);
  assert.equal(p.document.querySelectorAll(`#${target.id}`).length, 1);
});

test('hash links restore the same mechanism after page reload and homepage loader completion; unknown links are not intercepted', () => {
  const p = page(), display = p.window.ZooInteractionDisplay;
  p.document.body.innerHTML = display.mechanisms();
  const target = catalog.globals.ZOO_INTERACTION_MECHANISMS[0];
  p.location.hash = `#${target.id}`;
  p.document.documentElement.classList.add('homepage-loading');
  p.listeners.get('hashchange')();
  assert.equal(p.document.getElementById('interaction-mechanisms').open, false);
  p.document.documentElement.classList.remove('homepage-loading');
  p.listeners.get('homepage:ready')();
  assert.equal(p.document.getElementById('interaction-mechanisms').open, true);
  assert.equal(display.reveal('#interaction-mechanism-copy-missing'), false);
  assert.equal(display.reveal('#animal-interaction-1'), false);
});

for (const filename of ['index.html', 'manual.html']) {
  test(`${filename} loads the shared interaction scripts in order and renders one full set of common mechanisms`, async () => {
    const p = page({ loadHelper: false });
    const html = await readFile(new URL(`../../main/web/${filename}`, import.meta.url), 'utf8');
    p.document.documentElement.innerHTML = html.match(/<html[^>]*>([\s\S]*)<\/html>/i)[1];
    p.document.body = p.document.querySelector('body');
    assert.ok(p.document.querySelector('link[rel="stylesheet"][href="css/interaction-display.css"]'));
    assert.equal(p.document.querySelectorAll('#interaction-common-mechanisms').length, 1);
    assert.equal(p.document.querySelectorAll('.interaction-common').length, 0);
    const scripts = p.document.querySelectorAll('script[src]').map(node => ({
      name: new URL(node.getAttribute('src'), p.location.origin).pathname.replace(/^\/js\//, ''),
      deferred: node.hasAttribute('defer'),
    })).filter(({ name }) => Object.hasOwn(source, name));
    assert.deepEqual(scripts.map(({ name }) => name), Object.keys(source));
    assert.ok(scripts.every(({ deferred }) => deferred));

    // Run the actual display scripts from the real document in its declared order.
    // Card flip/hover is outside this module test; stub only those card/event edges.
    const previous = Element.prototype.addEventListener;
    Element.prototype.addEventListener = () => {};
    p.window.ZooAnimalCards = { authorLine: () => '', badge: () => '', front: () => '<div class="platform-front"></div>' };
    Object.assign(p.context, { matchMedia: () => ({ matches: false }), addEventListener() {} });
    try {
      for (const { name } of scripts) runInNewContext(source[name], p.context);
    } finally {
      if (previous) Element.prototype.addEventListener = previous;
      else delete Element.prototype.addEventListener;
    }
    assert.equal(p.document.querySelectorAll('.animal-interaction-item').length, catalog.roles.length + 1);
    for (const role of [...catalog.roles, catalog.globals.ZOO_GOD]) {
      const item = p.document.getElementById(`animal-interaction-${role.id}`);
      const expected = p.window.ZooInteractionDisplay.texts(role), rows = item.querySelectorAll('.interaction-body li');
      assert.equal(rows.length, expected.length);
      const links = item.querySelectorAll('a[data-mechanism-link]').map(link => link.getAttribute('href'));
      assert.deepEqual(links, (role.interactionDisplay?.policies ?? []).map(row => `#${row.mechanismId}`));
      for (let index = 0; index < rows.length; index++) {
        const rendered = p.document.createElement('p');
        rendered.innerHTML = p.window.ZooAnimalReferences.render(expected[index], role.id);
        assert.equal(rows[index].innerHTML, rendered.innerHTML);
      }
    }
    assert.equal(p.document.querySelectorAll('#interaction-mechanisms').length, 1);
    const common = p.document.getElementById('interaction-common-mechanisms');
    for (const row of catalog.globals.ZOO_INTERACTION_MECHANISMS) {
      assert.equal(p.document.querySelectorAll(`#${row.id}`).length, 1);
      const target = common.querySelector(`#${row.id}`), expected = p.document.createElement('p');
      expected.innerHTML = p.window.ZooAnimalReferences.render(row.text);
      assert.equal(target.querySelector('p').innerHTML, expected.innerHTML);
    }
  });
}
