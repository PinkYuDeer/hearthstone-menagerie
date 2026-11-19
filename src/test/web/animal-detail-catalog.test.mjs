import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { generatedInteractionEntries } from '#server/engine/rules/catalog/interaction-texts.mjs';
import { loadSiteModule, roomDom } from '#test/web/support/room-dom.mjs';

const animals = loadAllAnimals(), catalog = publicCatalog({ animals });
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
const reply = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** The real page entry and catalog; only transport is replaced. The rule API answers when the test says so. */
async function openDetail(t, role, { history = { history: [] }, stats = { versions: [] }, search = `?id=${role.id}` } = {}) {
  const dom = roomDom(t, `http://localhost/animal.html${search}`);
  dom.document.body.innerHTML = '<main id="animal-content" aria-busy="true"><p>正在整理动物资料……</p></main>';
  const requests = [];
  let completeRole;
  const roleResponse = new Promise(resolve => { completeRole = resolve; });
  const histories = Object.fromEntries(catalog.roles.map(item => [item.id, { author: { name: '待确认' }, optimizer: { name: '待确认' },
    history: [] }]));
  histories[role.id] = { author: { name: '甲#1', status: 'confirmed' }, optimizer: { name: '待确认' }, ...history };
  const fetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url, options });
    if (url === '/assets/animal-catalog.json') return reply(catalog);
    if (url === '/data/animal-credits.json') return reply(histories);
    if (url === '/data/animal-history.json') return reply(histories);
    if (url === `/api/animals/${role.id}`) return roleResponse;
    if (url === `/api/animals/${role.id}/stats`) return reply(stats);
    if (url === `/api/animals/${role.id}/credit-feedback`) return reply({ ok: true });
    throw new Error(`Unexpected animal detail request: ${url}`);
  };
  t.after(() => { globalThis.fetch = fetch; });
  const { startAnimalPage } = await loadSiteModule(t, 'animal/start.tsx');
  await dom.act(() => startAnimalPage(dom.document.getElementById('animal-content')));
  await dom.act(settle);
  return { ...dom, requests, async refresh(animal) {
    await dom.act(async () => {
      completeRole(reply({ animal }));
      await settle();
    });
  } };
}

/** Every interaction line and policy tag of the shown role, and each shared mechanism exactly once. */
function assertInteractions(page, role) {
  const root = page.document.getElementById('animal-interactions-current');
  const rows = [...root.querySelectorAll('.detail-interactions li')];
  assert.equal(rows.length, role.interactionDisplay.texts.length);
  rows.forEach((row, index) => {
    assert.equal(row.querySelector('.detail-interaction-index').textContent, String(index + 1).padStart(2, '0'));
    const names = [...row.querySelectorAll('a.animal-reference')].map(link => link.textContent.replace(/「.*$/, ''));
    for (const name of names) assert.ok(role.interactionDisplay.texts[index].includes(name));
  });
  const tags = [...root.querySelectorAll('.interaction-policy-tag')];
  assert.deepEqual(tags.map(node => node.dataset.interactionPolicy), role.interactionDisplay.policies.map(row => row.policy));
  assert.deepEqual(tags.map(node => node.textContent), role.interactionDisplay.policies.map(row => row.label));
  assert.deepEqual(tags.map(node => node.getAttribute('href')), role.interactionDisplay.policies.map(row => `#${row.mechanismId}`));
  assert.equal(root.querySelectorAll('#interaction-mechanisms').length, 1);
  for (const row of catalog.globals.ZOO_INTERACTION_MECHANISMS) assert.equal(root.querySelectorAll(`#${row.id}`).length, 1);
}

for (const key of ['bear', 'skunk', 'parrot', 'turtle', 'koala']) {
  test(`animal detail ${key}: catalog text paints first, the database copy replaces it, other animals link with their skill`, async t => {
    const definition = animals.find(animal => animal.key === key);
    const initial = catalog.roles.find(role => role.id === definition.catalog.id);
    const fresh = publicCatalog({ animals: [definition] }).roles[0];
    const generated = generatedInteractionEntries(definition, { animals });
    assert.deepEqual(initial.interactions.slice(0, generated.length), generated.map(entry => entry.text));
    assert.notDeepEqual(fresh.interactions, initial.interactions, 'A real smaller loaded catalog changes generated provider names');
    const page = await openDetail(t, initial);
    const root = page.document.getElementById('animal-interactions-current');
    assertInteractions(page, initial);
    assert.equal(page.document.title, `${initial.name} · 动物详情 · 萌友小酒馆`);
    assert.equal(root.getAttribute('aria-busy'), 'true');
    await page.refresh(fresh);
    assertInteractions(page, fresh);
    assert.equal(root.getAttribute('aria-busy'), 'false');
    assert.equal(page.document.getElementById('animal-role-status').textContent, '');
    assert.equal(page.document.getElementById('animal-content').getAttribute('aria-busy'), 'false');
    const api = page.requests.filter(request => request.url.startsWith('/api/'));
    assert.deepEqual(api.map(request => request.url).sort(), [`/api/animals/${initial.id}`, `/api/animals/${initial.id}/stats`]);
    assert.ok(page.requests.every(request => request.options.credentials === 'same-origin' && request.options.headers.Accept === 'application/json'));
  });
}

test('animal detail: a version link in the history selects that version of the statistics', async t => {
  const role = catalog.roles[0];
  const event = { version: '1012', certainty: 'confirmed', summary: '调整', before: '旧文本', after: '新文本', date: '2026-10-12' };
  const page = await openDetail(t, role, { history: { history: [event] },
    stats: { versions: [{ version: '1012', rounds: 3, selections: 2, placementSamples: 2, averagePlacement: 3.5 }] } });
  const select = page.document.getElementById('animal-stat-version');
  assert.equal(select.value, catalog.globals.ZOO_VERSION);
  assert.equal(page.document.querySelector('.detail-diff del').textContent, '旧');
  const link = page.document.querySelector('[data-history-version="1012"]');
  assert.equal(link.disabled, false);
  await page.act(() => link.click());
  assert.equal(select.value, '1012');
  assert.match(page.document.querySelector('.detail-stat-sampleline').textContent, /本版 3 局已确认对局/);
  assert.equal(page.document.querySelector('.detail-stats dd').textContent, '3.5');
});

test('animal detail: the credit “?” opens one feedback form and sends the shown credit once', async t => {
  const role = catalog.roles[0];
  const page = await openDetail(t, role);
  const button = page.document.querySelector('.detail-author .credit-feedback-button');
  assert.equal(button.getAttribute('aria-label'), `反馈${role.name}的原创作者署名`);
  await page.act(() => button.click());
  const dialog = page.document.getElementById('animal-credit-feedback');
  assert.match(dialog.textContent, /原创作者：甲#1/);
  const text = dialog.querySelector('textarea');
  await page.act(() => {
    text.value = '来源是第 3 号议题';
    text.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
  await page.act(async () => {
    dialog.querySelector('form').dispatchEvent(new page.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  });
  const sent = page.requests.filter(request => request.url.endsWith('/credit-feedback'));
  assert.equal(sent.length, 1);
  const body = JSON.parse(sent[0].options.body);
  assert.deepEqual({ field: body.field, currentCredit: body.currentCredit, message: body.message },
    { field: 'author', currentCredit: '甲#1', message: '来源是第 3 号议题' });
  assert.match(body.requestId, /^[0-9a-f-]{36}$/);
  assert.match(dialog.textContent, /已通知管理/);
});

test('animal detail: an unknown id explains itself and links back to the catalog', async t => {
  const page = await openDetail(t, catalog.roles[0], { search: '?id=999' });
  assert.equal(page.document.querySelector('.detail-error h1').textContent, '未找到这只动物');
  assert.equal(page.document.querySelector('.detail-error a').getAttribute('href'), '/catalog#animals');
});
