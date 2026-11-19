import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { loadSiteModule, roomDom } from '#test/web/support/room-dom.mjs';

const catalog = publicCatalog();
const credits = { [catalog.roles[0].id]: { author: { name: '甲#1', status: 'confirmed' } } };
const documents = ['index.html', 'manual.html'];
const legacy = ['roles.js', 'app.js', 'scene.js', 'interaction-display.js', 'animal-reference-preview.js', 'homepage-loader.js'];

/** The real document's islands (without the hero scene) mounted from the real catalog. */
async function openGuide(t, filename = 'index.html') {
  const html = await readFile(new URL(`../../main/web/${filename}`, import.meta.url), 'utf8');
  const dom = roomDom(t, 'http://localhost/');
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)[1].replace(/<section id="zoo-scene"[\s\S]*?<div class="content-wrap">/, '<div>');
  dom.document.body.innerHTML = body;
  const { mountGuide } = await loadSiteModule(t, 'home/start.tsx');
  await dom.act(() => mountGuide({ catalog, credits }));
  return { ...dom, html, $: id => dom.document.getElementById(id) };
}

for (const filename of documents) {
  test(`${filename}: one site bundle replaces the old global scripts; every island host appears once`, async () => {
    const html = await readFile(new URL(`../../main/web/${filename}`, import.meta.url), 'utf8');
    assert.match(html, /<body data-site-page="guide">/);
    assert.equal(html.match(/<script type="module" src="\/room-next\/site\.js"><\/script>/g)?.length, 1);
    for (const name of legacy) assert.ok(!html.includes(`js/${name}`), name);
    for (const host of ['data-site-island="roles"', 'id="timing-list"', 'id="interaction-common-mechanisms"', 'id="animal-interaction-list"',
      'id="photo-credit-list"', 'id="sky-collection"']) assert.equal(html.split(host).length, 2, host);
  });
}

for (const filename of documents) test(`${filename} islands: role cards, timings, photo credits, one interaction entry per animal and god`,
  async t => {
  const page = await openGuide(t, filename);
  assert.equal(page.document.querySelectorAll('#role-grid .role-card').length, catalog.roles.length);
  assert.equal(page.document.querySelectorAll('#photo-credit-list li').length, catalog.photos.length);
  const timings = catalog.globals.ZOO_TIMINGS;
  assert.equal(page.document.querySelectorAll('.timing-row').length, timings.length);
  assert.equal(page.document.querySelectorAll('.timing-link').length, timings.flatMap(row => row.ids).length);
  assert.equal(page.document.querySelectorAll('.animal-interaction-item').length, catalog.roles.length + 1);
  for (const role of [...catalog.roles, catalog.globals.ZOO_GOD]) {
    const item = page.$(`animal-interaction-${role.id}`);
    assert.equal(item.querySelectorAll('.interaction-body li').length, (role.interactionDisplay?.texts ?? role.interactions).length);
    assert.deepEqual([...item.querySelectorAll('a[data-mechanism-link]')].map(link => link.getAttribute('href')),
      (role.interactionDisplay?.policies ?? []).map(row => `#${row.mechanismId}`));
    assert.equal(item.querySelector('.interaction-links a').getAttribute('href'), role.id === 'god' ? '#god-role' : `#role-${role.id}`);
  }
  assert.equal(page.document.querySelectorAll('#interaction-mechanisms').length, 1);
  for (const row of catalog.globals.ZOO_INTERACTION_MECHANISMS) assert.equal(page.document.querySelectorAll(`#${row.id}`).length, 1);
});

test('policy links open their one shared explanation and the closed sections around it, without leaving the page', async t => {
  const page = await openGuide(t);
  const link = page.document.querySelector('#animal-interaction-list a[data-mechanism-link]');
  const target = page.$(link.getAttribute('aria-controls'));
  const calls = [];
  target.scrollIntoView = options => calls.push(['scroll', options.block]);
  target.focus = options => calls.push(['focus', options.preventScroll]);
  await page.act(() => link.click());
  assert.equal(page.$('animal-interactions').open, true);
  assert.equal(page.$('interaction-mechanisms').open, true);
  assert.deepEqual(calls, [['scroll', 'center'], ['focus', true]]);
  assert.equal(page.window.location.hash, link.getAttribute('href'));
});

test('appendix links open the interaction notes of one animal inside their section; a timing link previews its card', async t => {
  const page = await openGuide(t);
  const role = catalog.roles.find(item => item.interactionTags?.reflector);
  const link = page.$(`animal-interaction-${role.id}`).querySelector('a[href="#reflection-rules"]');
  page.$('reflection-rules').scrollIntoView = () => {};
  await page.act(() => link.click());
  assert.equal(page.$('reflection-rules').open, true);
  assert.equal(page.window.location.hash, '#reflection-rules');
  const timing = page.document.querySelector('.timing-link');
  await page.act(() => timing.dispatchEvent(new page.window.FocusEvent('focus')));
  const preview = page.$('timing-role-preview');
  assert.ok(preview.classList.contains('is-visible'));
  assert.equal(preview.querySelector('.role-name').textContent, timing.firstChild.textContent.trim());
  await page.act(() => timing.dispatchEvent(new page.window.FocusEvent('blur')));
  assert.ok(!preview.classList.contains('is-visible'));
});
