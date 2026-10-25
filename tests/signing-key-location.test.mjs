import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, createPublicKey, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { loadOrCreateUpdateSigningKey, prepareCompanionUpdate, publishCompanionUpdate,
  resolveUpdateSigningKeyLocation, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';
import { migrateSigningKeys, parseSigningMigrationArguments, signingMigrationPaths } from '../tools/maintenance/migrate-signing-keys.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const sha = pem => createHash('sha256').update((pem?.type === 'public' ? pem : createPublicKey(pem)).export({ type: 'spki', format: 'der' })).digest('hex');
async function fixture(t) {
  const parent = process.platform === 'win32' ? workPath('tests') : tmpdir();
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'signing-'));
  t.after(() => {
    const child = relative(resolve(parent), resolve(root));
    assert.ok(child && !child.startsWith('..') && !isAbsolute(child), 'cleanup stays in the fixture parent');
    return rm(root, { recursive: true, force: true });
  });
  return root;
}

test('existing PEM supports arbitrary filenames; explicit fixture directories ignore operator environment', async t => {
  const root = await fixture(t), keyFile = join(root, 'external', 'original-production-identity.rsa');
  await mkdir(dirname(keyFile)); const key = keyPair(); await writeFile(keyFile, key.privateKey);
  assert.deepEqual(resolveUpdateSigningKeyLocation({}, { ZOO_UPDATE_SIGNING_KEY: keyFile }), { path: resolve(keyFile), allowCreate: false });
  assert.throws(() => resolveUpdateSigningKeyLocation({}, {}), /ZOO_UPDATE_SIGNING_KEY/);
  assert.throws(() => resolveUpdateSigningKeyLocation({ signingDirectory: root, signingKeyFile: keyFile }), /choose/);
  const before = process.env.ZOO_UPDATE_SIGNING_KEY;
  process.env.ZOO_UPDATE_SIGNING_KEY = keyFile;
  t.after(() => { if (before === undefined) delete process.env.ZOO_UPDATE_SIGNING_KEY; else process.env.ZOO_UPDATE_SIGNING_KEY = before; });
  const loaded = await loadOrCreateUpdateSigningKey();
  assert.equal(sha(loaded.publicKey), sha(key.publicKey));
  const isolated = await loadOrCreateUpdateSigningKey(join(root, 'explicit-fixture'));
  assert.notEqual(sha(isolated.publicKey), sha(key.publicKey));
  assert.equal(await readFile(keyFile, 'utf8'), key.privateKey);
  assert.deepEqual(resolveUpdateSigningKeyLocation({ signingDirectory: join(root, 'fixture') }, { ZOO_UPDATE_SIGNING_KEY: keyFile }),
    { path: join(root, 'fixture', 'private-key.pem'), allowCreate: true });
});

test('configured missing or malformed keys fail without generating replacements', async t => {
  const root = await fixture(t), absent = join(root, 'must-stay-absent', 'arbitrary.pem');
  await assert.rejects(loadOrCreateUpdateSigningKey(undefined, absent), /missing.*restore/);
  await assert.rejects(stat(dirname(absent)), { code: 'ENOENT' });
  const invalid = join(root, 'invalid.pem'); await writeFile(invalid, 'fixture invalid PEM');
  await assert.rejects(loadOrCreateUpdateSigningKey(undefined, invalid), /cannot be read/);
  assert.equal(await readFile(invalid, 'utf8'), 'fixture invalid PEM');
});

test('existing file identity signs and verifies an isolated update; wrong trust root is rejected', async t => {
  const root = await fixture(t), signingKeyFile = join(root, 'retained-identity.rsa'), key = keyPair();
  await writeFile(signingKeyFile, key.privateKey);
  const packageDirectory = join(root, 'package'), repositoryDirectory = join(root, 'feed');
  await mkdir(join(packageDirectory, 'app'), { recursive: true });
  await writeFile(join(packageDirectory, 'app', 'Zoo.Desktop.exe'), 'fixture executable only');
  const parameters = { packageDirectory, repositoryDirectory, signingKeyFile, serverUrl: 'http://127.0.0.1:4175' };
  const prepared = await prepareCompanionUpdate(parameters);
  assert.equal(verifyCompanionUpdateEnvelope(prepared.envelope, createPublicKey(key.publicKey)).build, prepared.payload.build);
  await publishCompanionUpdate(parameters);
  assert.deepEqual(JSON.parse(await readFile(join(repositoryDirectory, 'stable.json'), 'utf8')), prepared.envelope);
  const wrong = join(root, 'wrong.rsa'); await writeFile(wrong, keyPair().privateKey);
  await assert.rejects(prepareCompanionUpdate({ ...parameters, signingKeyFile: wrong, installedDirectory: packageDirectory }), /signature/);
  assert.equal(await readFile(signingKeyFile, 'utf8'), key.privateKey);
});

async function migrationFixture(t) {
  const root = await fixture(t), options = { workspace: join(root, 'main'), betaWorkspace: join(root, 'beta'),
    signingRoot: join(root, 'owner-keystore'), backupRoot: join(root, 'local-backup') };
  const keys = [keyPair(), keyPair()];
  const plans = signingMigrationPaths(options);
  for (const [index, plan] of plans.entries()) {
    const key = keys[index === 0 ? 0 : 1];
    await mkdir(dirname(plan.source), { recursive: true }); await writeFile(plan.source, key.privateKey);
    for (const feed of plan.feeds) {
      const bytes = Buffer.from(JSON.stringify({ fixture: plan.site }));
      await mkdir(dirname(feed), { recursive: true });
      await writeFile(feed, JSON.stringify({ schemaVersion: 1, payload: bytes.toString('base64'),
        signature: sign('RSA-SHA256', bytes, key.privateKey).toString('base64') }));
    }
  }
  return { options, plans };
}

test('migration defaults to dry-run, preserves every public identity and verifies owner ACL before deleting sources', async t => {
  const { options, plans } = await migrationFixture(t);
  assert.deepEqual(parseSigningMigrationArguments([]), {});
  const dry = await migrateSigningKeys(options);
  assert.equal(dry.dryRun, true); assert.equal(dry.keys.length, 3);
  assert.notEqual(dry.keys[0].publicKeySha256, dry.keys[1].publicKeySha256);
  assert.equal(dry.keys[1].publicKeySha256, dry.keys[2].publicKeySha256);
  for (const plan of plans) { await stat(plan.source); await assert.rejects(stat(plan.destination), { code: 'ENOENT' }); }
  const migrated = await migrateSigningKeys({ ...options, execute: true });
  assert.equal(migrated.dryRun, false);
  for (const result of migrated.keys) {
    assert.equal(result.sourceRemoved, true); assert.equal(result.ownerPermissionsVerified, true);
    await assert.rejects(stat(result.source), { code: 'ENOENT' });
    assert.equal(sha(await readFile(result.destination)), result.publicKeySha256);
    assert.deepEqual(await readFile(result.backup), await readFile(result.destination));
    assert.ok(result.verifiedFeeds.length >= 1);
  }
  const rerun = await migrateSigningKeys(options);
  assert.ok(rerun.keys.every(key => key.alreadyMigrated && !key.sourceRemoved));
});

test('migration refuses conflicting destinations and incorrect existing feeds before touching sources', async t => {
  const { options, plans } = await migrationFixture(t);
  await mkdir(dirname(plans[0].destination), { recursive: true });
  await writeFile(plans[0].destination, keyPair().privateKey);
  await assert.rejects(migrateSigningKeys({ ...options, execute: true }), /conflicts/);
  for (const plan of plans) await stat(plan.source);
  await rm(plans[0].destination);
  await writeFile(plans[1].feeds[0], JSON.stringify({ schemaVersion: 1, payload: 'e30=', signature: 'AA==' }));
  await assert.rejects(migrateSigningKeys({ ...options, execute: true }), /feed does not verify/);
  for (const plan of plans) await stat(plan.source);
  assert.throws(() => signingMigrationPaths({ ...options, signingRoot: join(options.workspace, 'data/key') }), /outside/);
  assert.throws(() => signingMigrationPaths({ ...options, backupRoot: options.signingRoot }), /separate/);
  assert.throws(() => parseSigningMigrationArguments(['--execute', '--dry-run']), /choose/);
});

test('migration retains sources when backup is blocked or existing feeds are absent', async t => {
  const { options, plans } = await migrationFixture(t);
  await writeFile(options.backupRoot, 'fixture blocking the backup directory');
  await assert.rejects(migrateSigningKeys({ ...options, execute: true }));
  for (const plan of plans) await stat(plan.source);
  await rm(options.backupRoot);
  for (const feed of plans[0].feeds) await rm(feed);
  await assert.rejects(migrateSigningKeys({ ...options, execute: true }), /no existing signed feed/);
  for (const plan of plans) await stat(plan.source);
  assert.throws(() => signingMigrationPaths({ ...options, signingRoot: dirname(options.workspace) }), /outside/);
});
