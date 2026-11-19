import test from 'node:test';
import assert from 'node:assert/strict';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { loadSiteModule, roomDom } from '#test/web/support/room-dom.mjs';

const catalog = publicCatalog();
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
const reply = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** The shared achievement renderer (profile page script) as a recording fake: 20 gameplay cards, 9 per page. */
function fakeRenderer(calls) {
  const section = (total, html) => ({ total, items: Array.from({ length: total }, (_, index) => ({ earned: index === 0 })), html });
  return {
    rarityTiers: [{ id: 'rare', label: '稀有' }],
    loadStats: async () => ({ loaded: true }),
    mount: () => calls.push('mount'),
    render: () => ({ gameplay: section(20, ''), tutorial: section(2, '<p>证书</p>'), identity: section(0, '') }),
    renderCollection(account, options) {
      calls.push(`page ${options.page} ${options.rarity}`);
      const pageCount = options.rarity === 'rare' ? 1 : 3;
      const page = Math.min(options.page, pageCount);
      return { page, pageCount, collectionTotal: 22, total: 20, unlocked: 1, html: `<article>第${page}页</article>` };
    },
  };
}

async function openCatalog(t, hash = '') {
  const dom = roomDom(t, `http://localhost/catalog${hash}`);
  dom.document.body.innerHTML = '<main id="catalog-content" aria-busy="true"></main>';
  const calls = [], visits = [];
  globalThis.ZooAchievementRenderer = fakeRenderer(calls);
  globalThis.ZooAccountReady = Promise.resolve(null);
  dom.window.location.assign = url => visits.push(url);
  const fetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (url === '/assets/animal-catalog.json') return reply(catalog);
    if (url === '/data/animal-credits.json') return reply({ 1: { author: { name: '甲#1', status: 'confirmed' } } });
    throw new Error(`Unexpected catalog request: ${url}`);
  };
  t.after(() => {
    globalThis.fetch = fetch;
    delete globalThis.ZooAchievementRenderer;
    delete globalThis.ZooAccountReady;
  });
  const { startCatalogPage } = await loadSiteModule(t, 'catalog/start.tsx');
  await dom.act(() => startCatalogPage(dom.document.getElementById('catalog-content')));
  await dom.act(settle);
  return { ...dom, calls, visits, $: id => dom.document.getElementById(id) };
}

test('catalog animals: every animal in catalog order; the search matches name, title, skill, effect and brief', async t => {
  const page = await openCatalog(t);
  const cards = [...page.document.querySelectorAll('.role-card')];
  assert.deepEqual(cards.map(card => Number(card.dataset.animal)), catalog.roles.map(role => role.id));
  assert.equal(page.$('catalog-animal-count').textContent, String(catalog.roles.length));
  assert.equal(page.$('catalog-animal-results').textContent, `共 ${catalog.roles.length} 只动物 · 最近调整优先展示`);
  const role = catalog.roles[5], search = page.$('catalog-animal-search');
  await page.act(() => {
    search.value = role.skill;
    search.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
  const shown = cards.filter(card => !card.hidden).map(card => Number(card.dataset.animal));
  assert.ok(shown.includes(role.id));
  assert.equal(page.$('catalog-animal-results').textContent, `找到 ${shown.length} 只动物`);
  await page.act(() => {
    search.value = '没有这种动物';
    search.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
  assert.equal(page.$('catalog-animal-empty').hidden, false);
});

test('catalog card: 完整技能 pins the back face, Escape turns it back, a click elsewhere opens the animal page', async t => {
  const page = await openCatalog(t);
  const role = catalog.roles[0], card = page.$(`role-${role.id}`);
  const back = card.querySelector('.platform-back'), toggle = card.querySelector('.role-toggle');
  assert.equal(back.getAttribute('aria-hidden'), 'true');
  await page.act(() => toggle.click());
  assert.ok(card.classList.contains('is-flipped') && card.classList.contains('is-pinned'));
  assert.equal(back.getAttribute('aria-hidden'), 'false');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(card.querySelector('.platform-front').getAttribute('aria-hidden'), 'true');
  assert.match(back.textContent, new RegExp(role.skill));
  await page.act(() => card.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.ok(!card.classList.contains('is-flipped'));
  await page.act(() => card.querySelector('.role-brief').click());
  assert.deepEqual(page.visits, [`/animal.html?id=${role.id}`]);
  await page.act(() => card.querySelector('.credit-feedback-button').click());
  assert.deepEqual(page.visits, [`/animal.html?id=${role.id}`], 'the credit button opens feedback, not the animal page');
});

test('catalog tabs: #achievements opens that tab; arrow keys move between tabs and update the hash', async t => {
  const page = await openCatalog(t, '#achievements');
  assert.equal(page.$('catalog-animals').hidden, true);
  assert.equal(page.$('catalog-achievements').hidden, false);
  assert.equal(page.$('catalog-tab-achievements').getAttribute('aria-selected'), 'true');
  await page.act(() => page.$('catalog-tab-achievements').dispatchEvent(new page.window.KeyboardEvent('keydown',
    { key: 'ArrowRight', bubbles: true })));
  assert.equal(page.$('catalog-animals').hidden, false);
  assert.equal(page.window.location.hash, '#animals');
  assert.equal(page.document.activeElement, page.$('catalog-tab-animals'));
});

test('catalog achievements: counts, rarity filter and paging go through the shared renderer', async t => {
  const page = await openCatalog(t, '#achievements');
  assert.equal(page.$('catalog-achievement-count').textContent, '22');
  assert.equal(page.$('catalog-achievement-status').textContent, '共 22 项');
  assert.equal(page.$('catalog-achievement-page').textContent, '第 1 / 3 页');
  await page.act(() => page.$('catalog-achievement-next').click());
  assert.equal(page.$('catalog-gameplay-achievements').textContent, '第2页');
  assert.equal(page.$('catalog-achievement-prev').disabled, false);
  await page.act(() => page.document.querySelector('[data-achievement-rarity="rare"]').click());
  assert.equal(page.$('catalog-achievement-pagination').hidden, true);
  await page.act(() => page.document.querySelector('[data-achievement-filter="tutorial"]').click());
  assert.equal(page.$('catalog-category-gameplay').hidden, true);
  assert.equal(page.$('catalog-achievement-status').textContent, '共 2 项');
  assert.ok(page.calls.includes('page 2 all') && page.calls.includes('page 1 rare') && page.calls.includes('mount'));
});
