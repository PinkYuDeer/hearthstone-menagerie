import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, writeFile, rm, rename, symlink, unlink } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { createVerifiedCardCatalogRegistry, ruleSnapshotCardBuilds } from '../../lib/verified-card-catalog.mjs';
import { signCardData } from '../../tools/battle-collector/publish-card-data.mjs';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const build = '255790', sourceSha256 = 'a'.repeat(64);
function envelope(revision = 1, races = ['DRAGON']) {
  const identity = { build, locale: 'zhCN', sourceUrl: `https://api.hearthstonejson.com/v1/${build}/zhCN/cards.json`,
    sourceSha256, sourceCardCount: 2 };
  return signCardData({ metadata: { ...identity, schemaVersion: 2, groups: [
    { race: races[0] ?? null, races, tavernTier: 2, rarity: 'COMMON', cardIds: ['DUAL'] },
    { race: null, races: [], tavernTier: 1, rarity: 'COMMON', cardIds: ['__proto__'] },
  ] }, definitions: { ...identity, schemaVersion: 1, definitions: {} }, revision }, key);
}
async function fixture(t) {
  const parent = workPath('tmp', 'tests', 'verified-card-catalog'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'case-'));
  const cleanup = [];
  t.after(async () => { for (const fn of cleanup) await fn(); await rm(directory, { recursive: true, force: true }); });
  const packagePath = join(directory, build + '.json');
  const put = async value => writeFile(packagePath, JSON.stringify(value));
  const registry = createVerifiedCardCatalogRegistry({ cardDataDirectory: directory, cardDataPublicKey: key.publicKey });
  return { directory, packagePath, put, registry, cleanup };
}

test('only an exact signed build creates immutable catalog profiles; captured transactions keep their version', async t => {
  const f = await fixture(t); await f.put(envelope());
  assert.equal(f.registry.getVerifiedCardCatalog(build), null);
  assert.deepEqual((await f.registry.prepare([build])).changedBuilds, [build]);
  const catalog = f.registry.getVerifiedCardCatalog(build), captured = f.registry.capture();
  assert.equal(catalog.build, build); assert.equal(catalog.sourceSha256, sourceSha256);
  assert.equal(Object.getPrototypeOf(catalog.cards), null); assert.deepEqual(catalog.cards.__proto__.races, []);
  assert.throws(() => catalog.cards.DUAL.races.push('ALL'), TypeError);
  await f.put(envelope(2, ['DRAGON', 'ELEMENTAL'])); await f.registry.prepare([build]);
  assert.equal(f.registry.getVerifiedCardCatalog(build).revision, 2); assert.equal(captured(build), catalog);
  assert.equal(f.registry.getVerifiedCardCatalog('254477'), null);
  assert.deepEqual((await f.registry.prepare([build])).changedBuilds, []);
});

test('missing, corrupt, wrong signature and rollback packages invalidate the previous catalog without stale fallback', async t => {
  const f = await fixture(t); await f.put(envelope(2)); await f.registry.prepare([build]);
  const good = f.registry.capture();
  await f.put({ ...envelope(3), signature: 'AA==' }); await f.registry.prepare([build]);
  assert.equal(f.registry.getVerifiedCardCatalog(build), null); assert.equal(good(build).revision, 2);
  await f.put(envelope(1)); await f.registry.prepare([build]); assert.equal(f.registry.getVerifiedCardCatalog(build), null);
  await f.put(envelope(2, ['ALL'])); await f.registry.prepare([build]); assert.equal(f.registry.getVerifiedCardCatalog(build), null);
  await f.put(envelope(3)); await f.registry.prepare([build]); assert.equal(f.registry.getVerifiedCardCatalog(build).revision, 3);
  await rm(f.packagePath); await f.registry.prepare([build]); assert.equal(f.registry.getVerifiedCardCatalog(build), null);
});

test('build discovery consumes fixed observations and entity provenance without accepting uploaded catalog data', () => {
  const snapshot = { sources: [{ rounds: [{ sections: { buildObservations: [{ value: { build: '255790' } }],
    combatOpenings: [{ value: { friendlyBoard: [{ metadata: { gameBuild: '255790' } }],
      opponentBoard: [{ metadata: { catalogBuild: '254477' } }] } }] } }] }], catalog: { build: '999999' } };
  assert.deepEqual(ruleSnapshotCardBuilds(snapshot), ['254477', '255790']);
  assert.deepEqual(ruleSnapshotCardBuilds(null), []);
});

test('a cached package is invalidated when its parent becomes a junction to the same unchanged file', async t => {
  const f = await fixture(t), directory = join(f.directory, 'packages'), moved = join(f.directory, 'moved');
  await mkdir(directory); await writeFile(join(directory, build + '.json'), JSON.stringify(envelope()));
  const registry = createVerifiedCardCatalogRegistry({ cardDataDirectory: directory, cardDataPublicKey: key.publicKey });
  await registry.prepare([build]); assert.equal(registry.getVerifiedCardCatalog(build).revision, 1);
  await rename(directory, moved); await symlink(moved, directory, 'junction');
  f.cleanup.push(() => unlink(directory));
  await registry.prepare([build]); assert.equal(registry.getVerifiedCardCatalog(build), null);
});

test('anonymous fixed-build HTTP returns signed packages before login and fails closed for invalid content', async t => {
  const f = await fixture(t); const signed = envelope(); await f.put(signed);
  const server = await createServer({ sqliteFile: join(f.directory, 'website.sqlite'), dataFile: join(f.directory, 'rooms.json'),
    pagesFromDist: true, mengConfig: null, cardDataDirectory: f.directory, cardDataPublicKey: key.publicKey });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  f.cleanup.push(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); });
  const origin = `http://127.0.0.1:${server.address().port}`, path = '/collector/v1/card-data/';
  let response = await fetch(origin + path + build, { redirect: 'manual' });
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), signed);
  const etag = response.headers.get('etag'); assert.equal(response.headers.get('set-cookie'), null);
  response = await fetch(origin + path + build, { headers: { 'if-none-match': etag } }); assert.equal(response.status, 304);
  response = await fetch(origin + path + build, { method: 'HEAD' }); assert.equal(response.status, 200); assert.equal(await response.text(), '');
  for (const [suffix, status] of [['254477', 404], ['current', 400], ['255790%2fsecret', 400]]) {
    response = await fetch(origin + path + suffix, { redirect: 'manual' }); assert.equal(response.status, status);
  }
  response = await fetch(origin + path + build, { method: 'POST' }); assert.equal(response.status, 405);
  await f.put({ ...signed, signature: 'AA==' });
  response = await fetch(origin + path + build, { redirect: 'manual' }); assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'card_data_invalid' });
});
