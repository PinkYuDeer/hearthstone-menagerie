import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { createAnimalCatalogSeed } from '#server/engine/animal-catalog.mjs';

const original = JSON.parse(await readFile(new URL('./fixtures/original-public-catalog.json', import.meta.url), 'utf8'));
const originalIds = new Set(original.roles.map(role => role.id));
const originalAnimals = () => loadAllAnimals().filter(animal => originalIds.has(animal.catalog.id));

test('generated catalog preserves every original field including photos and rules while publishing stable room keys and interaction policy display', () => {
  const photos = new Map(original.photos.map(photo => [photo.id, photo]));
  const animals = originalAnimals().map(animal => ({ ...animal, catalog: {
    ...animal.catalog, photo: { ...animal.catalog.photo, src: photos.get(animal.catalog.id).src },
  } }));
  const generated = publicCatalog({ animals });
  for (const role of generated.roles) {
    const definition = animals.find(animal => animal.catalog.id === role.id);
    assert.deepEqual(role.interactionPolicies, definition.interactions);
    assert.ok(role.interactions.length >= 6);
    assert.ok(definition.catalog.interactions.every(text => role.interactions.includes(text)));
    assert.equal(role.key, definition.key);
    delete role.key;
    delete role.interactionPolicies; delete role.interactionTags; delete role.interactionDisplay;
    role.interactions = original.roles.find(row => row.id === role.id).interactions;
  }
  delete generated.globals.ZOO_INTERACTION_MECHANISMS;
  assert.deepEqual(generated, original);
});

test('current photo paths use animal keys while every other photo field and catalog identity remains unchanged', () => {
  const animals = loadAllAnimals(), data = publicCatalog();
  assert.equal(data.photos.length, animals.length);
  for (const animal of animals) {
    const photo = data.photos.find(row => row.id === animal.catalog.id);
    assert.equal(photo.src, `assets/animal-photos/${animal.key}.webp`);
    const expected = original.photos.find(row => row.id === animal.catalog.id);
    if (expected) assert.deepEqual({ ...photo, src: expected.src }, expected);
  }
});

test('a new authored identity automatically joins role, photo, timing and ordered releases without a global key list', () => {
  const animals = originalAnimals(), baseline = publicCatalog({ animals });
  const sample = animals.find(animal => animal.declare.stages.includes('pre'));
  const id = Math.max(...animals.map(animal => animal.catalog.id)) + 1;
  const appended = { ...sample, key: 'catalog-probe', catalog: { ...sample.catalog, id, name: 'Catalog probe',
    changedVersion: '1107', status: '新角色', photo: { ...sample.catalog.photo, id,
      src: 'assets/animal-photos/catalog-probe.webp' } } };
  const data = publicCatalog({ animals: [...animals, appended] });
  assert.equal(data.roles.length, baseline.roles.length + 1);
  assert.equal(data.photos.length, baseline.photos.length + 1);
  assert.equal(data.roles.find(role => role.id === id).status, '新角色');
  assert.equal(data.photos.find(photo => photo.id === id).src, appended.catalog.photo.src);
  assert.deepEqual(data.globals.ZOO_RELEASES, [...original.globals.ZOO_RELEASES, '1107']);
  assert.equal(data.globals.ZOO_VERSION, original.globals.ZOO_VERSION);
  for (const timing of baseline.globals.ZOO_TIMINGS) {
    const current = data.globals.ZOO_TIMINGS.find(row => row.title === timing.title);
    const included = timing.title === '赛前申报' || appended.catalog.when === timing.title;
    assert.deepEqual(current.ids, [...timing.ids, ...(included ? [id] : [])]);
  }
  const doubled = publicCatalog({ animals: [...animals, appended, { ...appended,
    catalog: { ...appended.catalog, id: id + 1 } }] });
  assert.deepEqual(doubled.globals.ZOO_RELEASES, data.globals.ZOO_RELEASES);
});

test('public field allowlists never expose executable definitions, params, records, facts, or undeclared catalog extras', () => {
  const animal = loadAllAnimals()[0];
  const input = { ...animal, params: { hidden: 1 }, records: { hidden: () => 'secret' }, uses: ['hidden.fact'],
    catalog: { ...animal.catalog, hidden: 'private', photo: { ...animal.catalog.photo, token: 'private' } } };
  const data = publicCatalog({ animals: [input] });
  assert.equal(Object.hasOwn(data.roles[0], 'hidden'), false);
  assert.equal(Object.hasOwn(data.roles[0], 'photo'), false);
  assert.equal(data.roles[0].key, animal.key);
  assert.equal(Object.hasOwn(data.photos[0], 'token'), false);
  assert.equal(JSON.stringify(data).includes('private'), false);
  data.roles[0].name = 'modified';
  assert.notEqual(input.catalog.name, 'modified');
});

test('the catalog sample read by page tests equals the catalog the server publishes', async () => {
  const url = new URL('../../../../../contracts/catalog/roles.json', import.meta.url), roles = createAnimalCatalogSeed().roles;
  if (process.env.UPDATE_PUBLIC_ROOM_CONTRACTS === '1') await writeFile(url, `${JSON.stringify(roles, null, 2)}
`);
  assert.deepEqual(roles, JSON.parse(await readFile(url, 'utf8')), '图鉴样本变化：contracts/catalog/roles.json');
});
