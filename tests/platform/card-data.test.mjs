import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../../services/platform/contracts.ts';
import { CARD_DATA_LIMITS, verifyCardDataEnvelope, createCardDataService, enrichCardMetadata } from '../../services/platform/card-data.ts';
import { signCardData, publishCardData } from '../../tools/battle-collector/publish-card-data.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const build = '999901', hash = 'a'.repeat(64), secret = 'card-data-fixture-secret-at-least-32-bytes';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const wrongKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = key.publicKey.export({ format: 'jwk' });
const publicRoot = { modulus: Buffer.from(jwk.n, 'base64url').toString('base64'), exponent: Buffer.from(jwk.e, 'base64url').toString('base64') };
function catalogs(gameBuild = build) {
  const source = { build: gameBuild, locale: 'zhCN', sourceUrl: `https://api.hearthstonejson.com/v1/${gameBuild}/zhCN/cards.json`, sourceSha256: hash, sourceCardCount: 2 };
  return { metadata: { ...source, schemaVersion: 2, groups: [{ race: 'DRAGON', races: ['DRAGON', 'BEAST'], tavernTier: 4, rarity: 'EPIC', cardIds: ['TEST_CARD', 'TEST_GIFT'] }] },
    definitions: { ...source, definitions: { TEST_GIFT: { name: '测试', text: '第一行\n第二行', mechanics: [], referencedTags: [], isDarkGift: true } } } };
}
function envelope(revision = 1, gameBuild = build) { return signCardData({ ...catalogs(gameBuild), revision }, key); }
function mutatePayload(signed, transform) {
  const payload = JSON.parse(Buffer.from(signed.payload, 'base64')); transform(payload);
  const raw = Buffer.from(JSON.stringify(payload));
  return { schemaVersion: 1, payload: raw.toString('base64'), signature: sign('RSA-SHA256', raw, key.privateKey).toString('base64') };
}
async function directory(t) {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, 'card-data-')); t.after(() => rm(folder, { recursive: true, force: true })); return folder;
}
test('card-data envelope uses the installed RSA root and validates the exact catalog pair', () => {
  const signed = envelope(); const result = verifyCardDataEnvelope(signed, publicRoot, build);
  assert.equal(result.payload.revision, 1); assert.equal(result.cards.size, 2);
  assert.equal(result.definitions.definitions.TEST_GIFT.text, '第一行\n第二行');
  assert.throws(() => verifyCardDataEnvelope(signed, wrongKey.publicKey, build), /signature/);
  assert.throws(() => verifyCardDataEnvelope({ ...signed, payload: signed.payload.slice(4) }, publicRoot, build), /signature/);
  assert.throws(() => verifyCardDataEnvelope(signed, publicRoot, '999902'), /identity/);
  for (const transform of [p => { p.revision = 0; }, p => { p.product = 'Zoo Companion'; },
    p => { p.metadata.sha256 = 'b'.repeat(64); }, p => { p.definitions.bytes++; }])
    assert.throws(() => verifyCardDataEnvelope(mutatePayload(signed, transform), publicRoot, build));
  const pair = catalogs(); pair.definitions.sourceSha256 = 'b'.repeat(64);
  assert.throws(() => signCardData({ ...pair, revision: 1 }, key), /catalog pair/);
});
test('card-data decoding rejects oversized, noncanonical and duplicate catalog inputs', () => {
  const signed = envelope();
  assert.throws(() => verifyCardDataEnvelope({ ...signed, payload: 'A'.repeat(CARD_DATA_LIMITS.envelopeBytes) }, publicRoot), /envelope/);
  assert.throws(() => verifyCardDataEnvelope({ ...signed, signature: signed.signature + '\n' }, publicRoot), /base64/);
  const pair = catalogs(); pair.metadata.groups[0].cardIds.push('TEST_CARD');
  assert.throws(() => signCardData({ ...pair, revision: 1 }, key), /card ID/);
  const unknown = catalogs(); unknown.definitions.definitions.OUTSIDE = unknown.definitions.definitions.TEST_GIFT;
  assert.throws(() => signCardData({ ...unknown, revision: 1 }, key), /definition/);
});
test('card-data HTTP serves only verified fixed-build packages and does not need account credentials', async t => {
  const folder = await directory(t); const signed = envelope(); await writeFile(join(folder, build + '.json'), JSON.stringify(signed));
  const store = { epoch: 'fixture', limits: DEFAULT_LIMITS };
  const app = await createPlatformApp({ store, internalToken: secret, pairingSecret: secret, role: 'ingest', cardDataDirectory: folder, cardDataPublicKey: publicRoot });
  t.after(() => app.close());
  const response = await app.inject('/collector/v1/card-data/' + build);
  assert.equal(response.statusCode, 200); assert.deepEqual(response.json(), signed);
  assert.equal(response.headers['cache-control'], 'no-cache'); assert.match(response.headers.etag, /^"[a-f0-9]{64}"$/);
  for (const path of ['999902', '0', '01', 'abc', '%2e%2e%2fanything', '999901.json', '999901%5c..'])
    assert.equal((await app.inject('/collector/v1/card-data/' + path)).statusCode, 404);
  await writeFile(join(folder, build + '.json'), JSON.stringify({ ...signed, signature: envelope(2).signature }));
  const invalid = await app.inject('/collector/v1/card-data/' + build);
  assert.equal(invalid.statusCode, 503); assert.equal(invalid.json().code, 'platform_temporarily_unavailable');
});
test('card-data runtime requires public trust and refuses observed revision rollback or collision', async t => {
  const folder = await directory(t), file = join(folder, build + '.json');
  await writeFile(file, JSON.stringify(envelope(2)));
  assert.equal(await createCardDataService({ cardDataDirectory: folder }).get(build), null);
  const service = createCardDataService({ cardDataDirectory: folder, cardDataPublicKey: publicRoot });
  assert.equal((await service.get(build)).payload.revision, 2);
  await writeFile(file, JSON.stringify(envelope(1))); await assert.rejects(service.get(build), /rollback/);
  await writeFile(file, JSON.stringify(envelope(2))); await assert.rejects(service.get(build), /collision/);
  await writeFile(file, JSON.stringify(envelope(3))); assert.equal((await service.get(build)).payload.revision, 3);
});
test('server metadata helper requires exact build and preserves observed tags and log-only costs', () => {
  const checked = verifyCardDataEnvelope(envelope(), publicRoot, build);
  const matched = enrichCardMetadata(checked, build, 'TEST_CARD');
  assert.deepEqual(matched.races, ['DRAGON', 'BEAST']); assert.equal(matched.tavernTier, 4); assert.equal(matched.cost, null);
  const changed = enrichCardMetadata(checked, build, 'TEST_CARD', { CARDRACE: 'MURLOC', TECH_LEVEL: '6', COST: '3', BACON_SELL_VALUE: '2' });
  assert.deepEqual(changed.races, ['MURLOC']); assert.equal(changed.tavernTier, 6); assert.equal(changed.cost, 3); assert.equal(changed.sellValue, 2);
  assert.equal(enrichCardMetadata(checked, '999902', 'TEST_CARD').tavernTier, null);
  assert.equal(enrichCardMetadata(checked, build, 'UNKNOWN').catalogVersionStatus, 'card_unknown');
  assert.equal(enrichCardMetadata(checked, build, 'TEST_CARD', { TECH_LEVEL: 'bad' }).tavernTier, null);
});
test('publisher generates both catalogs from a pinned full source, preserves trust and requires increasing revisions', async t => {
  const folder = await directory(t), source = join(folder, 'cards.json'), trust = join(folder, 'deployment.json'), signing = join(folder, 'test-key.pem');
  const cards = Array.from({ length: 30000 }, (_, i) => ({ id: i === 0 ? 'BG36_MidGameEffect_000_TEST' : 'FIXTURE_' + i,
    name: 'Fixture', ...(i === 0 ? { text: 'Fixture', isBattlegroundsDarkGift: true } : {}), races: [] }));
  const raw = Buffer.from(JSON.stringify(cards)); await writeFile(source, raw);
  await writeFile(trust, JSON.stringify({ updatePublicKey: publicRoot }));
  await writeFile(signing, key.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const args = { build, revision: 1, input: source, sourceSha256: createHash('sha256').update(raw).digest('hex'), outputDirectory: join(folder, 'published'), trustFile: trust, signingKeyFile: signing };
  const output = await publishCardData(args); const signed = JSON.parse(await readFile(output.output));
  assert.equal(verifyCardDataEnvelope(signed, publicRoot, build).cards.size, 30000);
  await assert.rejects(publishCardData(args), /Revision must increase/);
  const concurrent = await Promise.allSettled([publishCardData({ ...args, revision: 2 }), publishCardData({ ...args, revision: 2 })]);
  assert.equal(concurrent.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(verifyCardDataEnvelope(JSON.parse(await readFile(output.output)), publicRoot, build).payload.revision, 2);
  await assert.rejects(publishCardData({ ...args, revision: 2, sourceSha256: '0'.repeat(64) }), /pinned|generation failed/);
  await writeFile(trust, JSON.stringify({ updatePublicKey: { ...publicRoot, modulus: Buffer.from(wrongKey.publicKey.export({ format: 'jwk' }).n, 'base64url').toString('base64') } }));
  await assert.rejects(publishCardData({ ...args, revision: 2 }), /signature/);
});
