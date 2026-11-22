import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AnimalCatalogStore, createAnimalCatalogSeed, catalogAnimalId, catalogAnimalKey, catalogAnimalName }
  from '#server/engine/animal-catalog.mjs';
import elephant from '#server/engine/rules/animals/elephant.mjs';

const definition = patch => ({ ...elephant, catalog: { ...elephant.catalog, ...patch } });

test('图鉴seed：同一公开目录派生数字身份和key，公开数据而非评分实现决定hash', () => {
  const seed = createAnimalCatalogSeed({ animals: [elephant] });
  assert.equal(seed.roles[0].id, elephant.catalog.id);
  assert.equal(seed.roles[0].key, elephant.key);
  assert.equal(catalogAnimalId(elephant.key), elephant.catalog.id);
  assert.equal(catalogAnimalKey(elephant.catalog.id), elephant.key);
  assert.equal(catalogAnimalName(elephant.catalog.id), elephant.catalog.name);
  assert.equal(Object.hasOwn(seed.roles[0], 'photo'), false);
  assert.equal(Object.hasOwn(seed.roles[0], 'params'), false);
  assert.deepEqual(Object.keys(seed.globals).sort(),
    ['ZOO_GOD', 'ZOO_INTERACTION_MECHANISMS', 'ZOO_RELEASES', 'ZOO_TIMINGS', 'ZOO_TRIBES', 'ZOO_VERSION']);
  const privateChange = { ...elephant, params: { ...elephant.params, promote: 100 }, emit() { throw new Error('not public'); } };
  assert.equal(createAnimalCatalogSeed({ animals: [privateChange] }).sourceHash, seed.sourceHash);
  assert.notEqual(createAnimalCatalogSeed({ animals: [definition({ title: 'Public title changed' })] }).sourceHash, seed.sourceHash);
  assert.notEqual(createAnimalCatalogSeed({ animals: [definition({ photo: { ...elephant.catalog.photo, author: 'Changed credit' } })] })
    .sourceHash, seed.sourceHash);
});

test('图鉴store：相同seed不覆盖库中行，公开目录变化按原数字id原子同步', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const seed = createAnimalCatalogSeed({ animals: [elephant] });
  const store = new AnimalCatalogStore(db, seed);
  assert.deepEqual(store.get(elephant.catalog.id), { version: seed.globals.ZOO_VERSION, animal: seed.roles[0] });
  const stored = { ...seed.roles[0], title: 'Stored row retained' };
  db.prepare('UPDATE animal_catalog SET animal_json=? WHERE id=?').run(JSON.stringify(stored), elephant.catalog.id);
  store.synchronize(seed);
  assert.equal(store.get(elephant.catalog.id).animal.title, stored.title);
  const changed = createAnimalCatalogSeed({ animals: [definition({ title: 'New public release' })] });
  store.synchronize(changed);
  assert.deepEqual(store.get(elephant.catalog.id), { version: changed.globals.ZOO_VERSION, animal: changed.roles[0] });
  assert.equal(db.prepare('SELECT source_hash FROM animal_catalog_release WHERE id=1').get().source_hash, changed.sourceHash);
  for (const id of [0, -1, 1.5, '2']) assert.equal(store.get(id), null);
});

test('图鉴store：同步写入失败保留前次目录与release，错误不导致部分替换', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const seed = createAnimalCatalogSeed({ animals: [elephant] });
  const store = new AnimalCatalogStore(db, seed);
  const invalid = { ...seed, sourceHash: 'synthetic-next-release', roles: [seed.roles[0], seed.roles[0]] };
  assert.throws(() => store.synchronize(invalid));
  assert.deepEqual(store.get(elephant.catalog.id).animal, seed.roles[0]);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM animal_catalog').get().count, seed.roles.length);
  assert.equal(db.prepare('SELECT source_hash FROM animal_catalog_release WHERE id=1').get().source_hash, seed.sourceHash);
  assert.equal(db.isTransaction, false);
});
