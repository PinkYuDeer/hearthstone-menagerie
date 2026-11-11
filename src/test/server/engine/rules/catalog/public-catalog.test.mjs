import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';

const original = JSON.parse(await readFile(new URL('./fixtures/original-public-catalog.json', import.meta.url), 'utf8'));

test('first generated public roles, badges, ordering, God and common globals exactly equal the original executed catalog', () => {
  const photos = new Map(original.photos.map(photo => [photo.id, photo]));
  const animals = loadAllAnimals().map(animal => ({ ...animal, catalog: {
    ...animal.catalog, photo: { ...animal.catalog.photo, src: photos.get(animal.catalog.id).src },
  } }));
  assert.deepEqual(publicCatalog({ animals }), original);
});

test('current photo paths use animal keys while every other photo field and catalog identity remains unchanged', () => {
  const animals = loadAllAnimals(), data = publicCatalog();
  assert.equal(data.photos.length, animals.length);
  for (const animal of animals) {
    const photo = data.photos.find(row => row.id === animal.catalog.id);
    assert.equal(photo.src, `assets/animal-photos/${animal.key}.webp`);
    const expected = original.photos.find(row => row.id === animal.catalog.id);
    assert.deepEqual({ ...photo, src: expected.src }, expected);
  }
});

test('public field allowlists never expose executable definitions, params, records, facts, or undeclared catalog extras', () => {
  const animal = loadAllAnimals()[0];
  const input = { ...animal, params: { hidden: 1 }, records: { hidden: () => 'secret' }, uses: ['hidden.fact'],
    catalog: { ...animal.catalog, hidden: 'private', photo: { ...animal.catalog.photo, token: 'private' } } };
  const data = publicCatalog({ animals: [input] });
  assert.equal(Object.hasOwn(data.roles[0], 'hidden'), false);
  assert.equal(Object.hasOwn(data.roles[0], 'photo'), false);
  assert.equal(Object.hasOwn(data.roles[0], 'key'), false);
  assert.equal(Object.hasOwn(data.photos[0], 'token'), false);
  assert.equal(JSON.stringify(data).includes('private'), false);
  data.roles[0].name = 'modified';
  assert.notEqual(input.catalog.name, 'modified');
});
