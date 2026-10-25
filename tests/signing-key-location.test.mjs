import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, createPublicKey, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadOrCreateUpdateSigningKey, prepareCompanionUpdate, publishCompanionUpdate,
  resolveUpdateSigningKeyLocation, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';
import { parsePublishUpdateArguments } from '../tools/zoo-platform/publish-update.mjs';
import { migrateSigningKeys, parseSigningMigrationArguments, signingMigrationPaths } from '../tools/maintenance/migrate-signing-keys.mjs';
import { workPath, workRoot } from '../tools/maintenance/work-root.mjs';

const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const sha = pem => createHash('sha256').update((pem?.type === 'public' ? pem : createPublicKey(pem)).export({ type: 'spki', format: 'der' })).digest('hex');
const execute = promisify(execFile);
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
  const parameters = parsePublishUpdateArguments(['prepare', '--package', root, '--signing-key', absent]).parameters;
  assert.equal(parameters.signingKeyFile, resolve(absent));
  assert.equal(parameters.signingDirectory, undefined);
  assert.equal(parsePublishUpdateArguments(['prepare', '--package', root]).parameters.signingDirectory, undefined);
  assert.throws(() => parsePublishUpdateArguments(['prepare', '--package', root, '--signing', root, '--signing-key', absent]), /Choose/);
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

test('workspace build binds an explicit PEM and restores the caller environment even when the publisher fails',
  { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t), script = join(root, 'tools/live-test/build-client.ps1');
    const publisher = join(root, 'tools/zoo-platform/publish-windows.ps1'), keyFile = join(root, 'fixture.pem');
    await mkdir(dirname(script), { recursive: true }); await mkdir(dirname(publisher), { recursive: true });
    await writeFile(script, await readFile(new URL('../tools/live-test/build-client.ps1', import.meta.url)));
    await writeFile(keyFile, keyPair().privateKey);
    await writeFile(publisher, "Write-Output ('SELECTED_KEY=' + $env:ZOO_UPDATE_SIGNING_KEY); throw 'EXPECTED_FIXTURE_STOP'");
    const escape = value => "'" + value.replaceAll("'", "''") + "'";
    const command = `$ErrorActionPreference='Stop'; $env:ZOO_UPDATE_SIGNING_KEY='caller-sentinel';
      try { & ${escape(script)} -SkipTests -SigningKeyFile ${escape(keyFile)} }
      catch { if($_.Exception.Message -ne 'EXPECTED_FIXTURE_STOP') { throw } }
      if($env:ZOO_UPDATE_SIGNING_KEY -ne 'caller-sentinel') { throw 'caller environment changed' };
      Write-Output 'CALLER_RESTORED'`;
    const { stdout } = await execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 30000 });
    assert.ok(stdout.includes('SELECTED_KEY=' + keyFile)); assert.ok(stdout.includes('CALLER_RESTORED'));
    await assert.rejects(execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script, '-SkipTests',
      '-SigningKeyFile', join(root, 'missing.pem')], { windowsHide: true, timeout: 30000 }));
    await assert.rejects(stat(join(root, 'missing.pem')), { code: 'ENOENT' });
  });

test('handoff preparation re-signs both copied packages with a fixture identity without reading the operator PEM',
  { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t), app = join(root, 'data/live-test/update-candidate/app');
    for (const file of ['tools/live-test/test-update-handoff.ps1', 'tools/zoo-platform/publish-update.mjs', 'lib/companion-updates.mjs']) {
      const target = join(root, file); await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await readFile(new URL('../' + file, import.meta.url)));
    }
    await mkdir(app, { recursive: true }); await writeFile(join(app, 'Zoo.Desktop.exe'), 'dummy executable; never launched');
    await writeFile(join(app, 'update-installed.json'), JSON.stringify({ payload: Buffer.from(JSON.stringify({ version: '0.1.2', build: 7 })).toString('base64') }));
    const launcher = join(root, 'tools/zoo-platform/artifacts/dist/Zoo.exe');
    await mkdir(dirname(launcher), { recursive: true }); await writeFile(launcher, 'dummy outer launcher');
    const operatorPem = join(root, 'operator-must-not-be-read.pem'); await writeFile(operatorPem, 'deliberately invalid operator PEM');
    const output = join(root, 'isolated-handoff');
    const { stdout } = await execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File',
      join(root, 'tools/live-test/test-update-handoff.ps1'), '-OutputDirectory', output, '-PrepareOnly'],
      { windowsHide: true, timeout: 30000, env: { ...process.env, ZOO_WORK_ROOT: workRoot(), ZOO_UPDATE_SIGNING_KEY: operatorPem } });
    const result = JSON.parse(stdout); assert.equal(result.fixturePrepared, true); assert.equal(result.desktopStarted, false);
    assert.ok(result.targetBuild > result.baselineBuild);
    const key = await loadOrCreateUpdateSigningKey(result.signingDirectory);
    for (const relative of ['installation/app/update-installed.json', 'next-signed-package/app/update-installed.json']) {
      verifyCompanionUpdateEnvelope(JSON.parse(await readFile(join(output, relative), 'utf8')), key.publicKey);
    }
    assert.equal(await readFile(operatorPem, 'utf8'), 'deliberately invalid operator PEM');
    await assert.rejects(stat(join(root, 'data/companion-update-signing')), { code: 'ENOENT' });
    await assert.rejects(stat(join(output, 'unpublished-repository')), { code: 'ENOENT' });
  });
