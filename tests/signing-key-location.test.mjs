import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, createPublicKey, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
