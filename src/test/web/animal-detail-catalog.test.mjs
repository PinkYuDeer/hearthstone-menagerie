import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { generatedInteractionEntries } from '#server/engine/rules/catalog/interaction-texts.mjs';
import { Document } from '#test/web/support/dom.mjs';

const animals = loadAllAnimals(), catalog = publicCatalog({ animals });
const scripts = await Promise.all(['rules-version-label.js', 'animal-reference-preview.js', 'animal-detail.js']
  .map(name => readFile(new URL(`../../main/web/js/${name}`, import.meta.url), 'utf8')));
const labels = { immunity: '会被免疫', reflection: '会被反弹', copy: '可被复制', armor: '受护甲影响' };

/** Real page modules and catalog, with only DOM, transport and layout animation replaced. */
function openDetail(role) {
  const document = new Document();
  document.body.innerHTML = '<main id="animal-content" aria-busy="true"></main>';
  const requests = [], motionCalls = [];
  let completeRole;
  const roleResponse = new Promise(resolve => { completeRole = resolve; });
  const window = { ZOO_ROLES: catalog.roles, ZOO_PHOTOS: catalog.photos, ...catalog.globals,
    ZOO_ANIMAL_HISTORY: Object.fromEntries(catalog.roles.map(item => [item.id, { history: [] }])),
    ZooAnimalStatsMotion: { create(container) {
      return { cancel() { motionCalls.push('cancel'); }, render(markup) { motionCalls.push('render'); container.innerHTML = markup; } };
    } } };
  const context = { window, document, URL, URLSearchParams,
    location: { origin: 'https://beta.example.test', search: `?id=${role.id}` },
    fetch(url, options) {
      requests.push({ url, options });
      if (url === `/api/animals/${role.id}`) return roleResponse;
      if (url === `/api/animals/${role.id}/stats`) return Promise.resolve({ ok: true, json: async () => ({ versions: [] }) });
      throw new Error(`Unexpected animal detail request: ${url}`);
    } };
  for (let index = 0; index < scripts.length; index++) runInNewContext(scripts[index], context);
  return { document, window, requests, motionCalls, async refresh(animal) {
    completeRole({ ok: true, json: async () => ({ animal }) });
    await new Promise(resolve => setImmediate(resolve));
  } };
}

function assertInteractions(page, role) {
  const root = page.document.getElementById('animal-interactions-current');
  assert.ok(root);
  const rows = root.querySelectorAll('.detail-interactions li');
  assert.equal(rows.length, role.interactions.length);
  for (let index = 0; index < rows.length; index++) {
    const expected = page.document.createElement('p');
    expected.innerHTML = page.window.ZooAnimalReferences.render(role.interactions[index], role.id);
    assert.equal(rows[index].querySelector('p').innerHTML, expected.innerHTML);
    assert.equal(rows[index].querySelector('.detail-interaction-index').textContent, String(index + 1).padStart(2, '0'));
  }
  const expectedKeys = Object.keys(labels).filter(key => role.interactionTags?.[key] === true);
  const tags = root.querySelectorAll('.detail-policy-tag');
  assert.deepEqual(tags.map(node => node.dataset.interactionPolicy), expectedKeys);
  assert.deepEqual(tags.map(node => node.textContent), expectedKeys.map(key => labels[key]));
  assert.equal(root.querySelectorAll('.detail-policy-tags').length, expectedKeys.length ? 1 : 0);
  if (expectedKeys.length) assert.equal(root.querySelector('.detail-policy-tags').getAttribute('aria-label'), '交互策略');
}

for (const key of ['bear', 'skunk', 'parrot', 'turtle', 'koala']) {
  test(`animal detail ${key}: real generated catalog interactions and boolean tags survive initial render and API refresh`, async () => {
    const definition = animals.find(animal => animal.key === key);
    const initial = catalog.roles.find(role => role.id === definition.catalog.id);
    const fresh = publicCatalog({ animals: [definition] }).roles[0];
    const generated = generatedInteractionEntries(definition, { animals });
    assert.deepEqual(initial.interactions.slice(0, generated.length), generated.map(entry => entry.text));
    assert.notDeepEqual(fresh.interactions, initial.interactions, 'A real smaller loaded catalog changes generated provider names');
    const page = openDetail(initial), root = page.document.getElementById('animal-interactions-current');
    assertInteractions(page, initial);
    assert.equal(page.document.title, `${initial.name} · 动物详情 · 萌友小酒馆`);
    assert.equal(root.getAttribute('aria-busy'), 'true');
    await page.refresh(fresh);
    assertInteractions(page, fresh);
    assert.equal(root.getAttribute('aria-busy'), 'false');
    assert.equal(page.document.getElementById('animal-role-status').textContent, '');
    assert.deepEqual(page.requests.map(request => request.url), [`/api/animals/${initial.id}`, `/api/animals/${initial.id}/stats`]);
    assert.ok(page.requests.every(request => request.options.credentials === 'same-origin'
      && request.options.headers.Accept === 'application/json'));
    assert.deepEqual(page.motionCalls, ['cancel', 'render']);
  });
}

test('animal detail API tags require literal true, not truthy strings or numbers; refresh removes old tags', async () => {
  const definition = animals.find(animal => animal.key === 'skunk');
  const role = catalog.roles.find(item => item.id === definition.catalog.id), page = openDetail(role);
  assertInteractions(page, role);
  const fresh = { ...role, interactionTags: { immunity: 'true', reflection: 1, copy: true, armor: false } };
  await page.refresh(fresh);
  assertInteractions(page, fresh);
  assert.equal(page.document.getElementById('animal-interactions-current').querySelectorAll('.detail-policy-tag').length, 1);
});
