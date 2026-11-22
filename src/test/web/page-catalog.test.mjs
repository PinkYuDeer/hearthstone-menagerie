import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPageModule, roomDom } from '#test/web/support/room-dom.mjs';
import { catalog, fakeFetch, histories, roles, settle } from '#test/web/support/catalog-fixture.mjs';

async function open(t, { hash = '', account = null } = {}) {
  const dom = roomDom(t, `https://zoo.example/catalog${hash}`);
  dom.window.happyDOM.settings.device.prefersReducedMotion = 'reduce';
  // The shared js/ achievement scripts read browser globals by bare name when they load.
  for (const name of ['matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    globalThis[name] = dom.window[name].bind(dom.window);
    t.after(() => delete globalThis[name]);
  }
  const visits = [];
  t.mock.method(dom.window.location, 'assign', url => visits.push(url));
  const { CatalogApp } = await loadPageModule(t, 'catalog/catalog-app.tsx');
  const { fetcher } = fakeFetch({ '/assets/animal-catalog.json': catalog, '/data/animal-history.json': histories,
    '/api/auth/me': { enabled: !!account, account } });
  dom.mount(CatalogApp, { fetcher });
  await settle(dom);
  return { dom, root: dom.root, visits };
}

test('catalog animals: every card in published order with credits; search narrows the grid and says how many matched', async t => {
  const { root, dom } = await open(t);
  const cards = [...root.querySelectorAll('.role-card')];
  assert.deepEqual(cards.map(card => card.id), roles.map(role => `role-${role.id}`));
  assert.equal(root.querySelector('#catalog-animal-count').textContent, '3');
  assert.equal(root.querySelector('#catalog-animal-results').textContent, '共 3 只动物 · 最近调整优先展示');
  const bird = root.querySelector('#role-2');
  assert.equal(bird.querySelector('.role-index').textContent, '02');
  assert.equal(bird.querySelector('.role-badge').className, 'role-badge adjusted');
  assert.deepEqual([...bird.querySelectorAll('.effect-group')].map(node => node.textContent), ['先飞', '后落']);
  assert.equal(bird.querySelector('.platform-front .role-author').textContent, '作者甲#1');
  assert.deepEqual([...bird.querySelectorAll('.platform-back .role-credit')].map(node => node.firstChild.textContent),
    ['原创作者：', '最终优化者：'], 'the back adds a distinct final optimizer');
  const repeated = root.querySelector('#role-1 .platform-back .role-credit:nth-child(2)');
  assert.equal(repeated, null, 'an optimizer equal to the author is not repeated');
  const search = root.querySelector('#catalog-animal-search');
  for (const [query, visible, status] of [['俯冲', ['role-2'], '找到 1 只动物'], ['没有这个', [], '找到 0 只动物']]) {
    await dom.act(() => {
      search.value = query;
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.deepEqual([...root.querySelectorAll('.role-card:not([hidden])')].map(card => card.id), visible, query);
    assert.equal(root.querySelector('#catalog-animal-results').textContent, status);
    assert.equal(root.querySelector('#catalog-animal-empty').hidden, visible.length > 0);
  }
});

test('catalog animals: 完整技能 turns a card over and Escape turns it back; a click on the card opens the animal page', async t => {
  const { root, dom, visits } = await open(t);
  const card = root.querySelector('#role-2');
  const toggle = card.querySelector('.role-toggle');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(card.querySelector('.platform-back').hasAttribute('inert'));
  await dom.act(() => toggle.click());
  assert.ok(card.classList.contains('is-flipped'));
  assert.equal(card.querySelector('.platform-front .role-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(card.querySelector('.platform-back').getAttribute('aria-hidden'), 'false');
  assert.deepEqual([...card.querySelectorAll('.role-rules p')].map(p => p.textContent), ['可以借用甲虫「复制」。', '执行时联系裁判。']);
  await dom.act(() => card.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(card.classList.contains('is-flipped'), false);
  await dom.act(() => card.querySelector('.role-brief').click());
  assert.deepEqual(visits, ['/animal.html?id=2']);
});

test('catalog: a #role-N address scrolls to that card and leaves it turned over and highlighted', async t => {
  const { root, dom } = await open(t, { hash: '#role-1' });
  await dom.act(() => new Promise(resolve => setTimeout(resolve, 150)));
  const card = root.querySelector('#role-1');
  assert.ok(card.classList.contains('is-pinned') && card.classList.contains('flash') && card.classList.contains('is-flipped'));
  assert.equal(dom.document.activeElement, card);
});

test('catalog achievements: the tab follows #achievements and arrow keys; categories filter the shared renderer output', async t => {
  const { root, dom } = await open(t, { hash: '#achievements' });
  const [animals, achievements] = [...root.querySelectorAll('[role="tab"]')];
  assert.equal(achievements.getAttribute('aria-selected'), 'true');
  assert.equal(root.querySelector('#catalog-animals').hidden, true);
  assert.match(root.querySelector('#catalog-achievement-status').textContent, /^共 \d+ 项$/);
  assert.ok(root.querySelector('#catalog-gameplay-achievements').children.length > 0, 'the renderer draws gameplay achievements');
  assert.match(root.querySelector('#catalog-achievement-count').textContent, /^\d+$/);
  const gameplay = root.querySelector('[data-achievement-filter="gameplay"]');
  await dom.act(() => gameplay.click());
  assert.equal(gameplay.getAttribute('aria-pressed'), 'true');
  assert.equal(root.querySelector('#catalog-category-tutorial').hidden, true);
  assert.equal(root.querySelector('#catalog-category-gameplay').hidden, false);
  await dom.act(() => achievements.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  assert.equal(animals.getAttribute('aria-selected'), 'true');
  assert.equal(dom.window.location.hash, '#animals');
  assert.equal(dom.document.activeElement, animals);
});
