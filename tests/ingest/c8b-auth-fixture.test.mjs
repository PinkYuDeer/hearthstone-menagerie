import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AccountStore } from '../../lib/accounts.mjs';
import { ensureC8bAuthFixture, secureCredentialPath } from '../../tools/ingest/c8b-auth-fixture.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { startFormalBetaIngestV2 } from '../../tools/formal-beta/run-v2.mjs';
import { ingestV2DeploymentConfig } from '../../tools/formal-beta/v2-config.mjs';
import { ROOT } from '../../tools/formal-beta/config.mjs';

const noSecurity = async () => {};

test('C8b auth fixture creates certified judge and unique players only in external credentials', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-')), outputPath = join(directory, 'credentials.json');
  const db = new DatabaseSync(join(directory, 'accounts.sqlite'));
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const accounts = new AccountStore(db); accounts.bootstrapInvite();
  const first = await ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'a'.repeat(32), rooms: 1,
    sourcesPerRoom: 2, securePath: noSecurity });
  assert.deepEqual({ created: first.created, playerCount: first.playerCount }, { created: true, playerCount: 2 });
  const value = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(value.state, 'ready');
  assert.equal(value.players.length, 2); assert.equal(new Set(value.players.map(item => item.accountId)).size, 2);
  assert.equal(accounts.authenticate(value.judge.accountCookie.slice('zoo_account='.length)).canJudge, true);
  assert(value.players.every(item => accounts.authenticate(item.accountCookie.slice('zoo_account='.length))?.id === item.accountId));
  assert.equal(value.environment.ZOO_C8B_PLAYER_IDENTITIES.includes(value.players[0].password), false);
  const originalTokens = [value.judge.accountCookie, ...value.players.map(item => item.accountCookie)];
  const second = await ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'b'.repeat(32), rooms: 1,
    sourcesPerRoom: 2, securePath: noSecurity });
  const refreshed = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(second.created, false); assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 3);
  assert.notDeepEqual([refreshed.judge.accountCookie, ...refreshed.players.map(item => item.accountCookie)], originalTokens);
  assert.equal(refreshed.environment.ZOO_C8B_INTERNAL_TOKEN, 'b'.repeat(32));
});

test('C8b auth fixture rejects credential paths outside ZOO_WORK_ROOT before creating accounts', async () => {
  const db = new DatabaseSync(':memory:'), accounts = new AccountStore(db); accounts.bootstrapInvite();
  try {
    await assert.rejects(ensureC8bAuthFixture({ accounts, outputPath: join(process.cwd(), 'credentials.json'),
      internalToken: 'x'.repeat(32), rooms: 1, sourcesPerRoom: 1 }), /ZOO_WORK_ROOT/);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 0);
  } finally { db.close(); }
});

test('C8b auth fixture resumes a persisted plan after account provisioning is interrupted', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-resume-')), outputPath = join(directory, 'credentials.json');
  const db = new DatabaseSync(join(directory, 'accounts.sqlite'));
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const accounts = new AccountStore(db); accounts.bootstrapInvite();
  let interrupted = false;
  await assert.rejects(ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'r'.repeat(32), rooms: 1,
    sourcesPerRoom: 8, securePath: noSecurity, onProvisioned(event) {
      if (!interrupted && event.kind === 'player') { interrupted = true; throw new Error('simulated interruption'); }
    } }), /simulated interruption/);
  const plan = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(plan.state, 'provisioning');
  assert.equal(plan.players.length, 8);
  const partialCount = db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count;
  assert(partialCount >= 2 && partialCount < 9);
  const recovered = await ensureC8bAuthFixture({ accounts, outputPath, internalToken: 's'.repeat(32), rooms: 1,
    sourcesPerRoom: 8, securePath: noSecurity });
  assert.equal(recovered.created, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 9);
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).state, 'ready');
});

test('C8b auth fixture fails closed when private path security cannot be applied', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-acl-fail-')), outputPath = join(directory, 'credentials.json');
  const db = new DatabaseSync(join(directory, 'accounts.sqlite'));
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const accounts = new AccountStore(db); accounts.bootstrapInvite();
  await assert.rejects(ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'a'.repeat(32), rooms: 1,
    sourcesPerRoom: 1, securePath: async () => { throw new Error('DACL denied'); } }), /DACL denied/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 0);
  await assert.rejects(readFile(outputPath), error => error.code === 'ENOENT');
});

test('C8b auth fixture retries the same accounts after the final external write fails', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-write-')), outputPath = join(directory, 'credentials.json');
  const db = new DatabaseSync(join(directory, 'accounts.sqlite'));
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const accounts = new AccountStore(db); accounts.bootstrapInvite();
  let securityCalls = 0;
  await assert.rejects(ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'w'.repeat(32), rooms: 1,
    sourcesPerRoom: 3, securePath: async () => {
      securityCalls++;
      if (securityCalls === 5) throw new Error('simulated final write failure');
    } }), /simulated final write failure/);
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).state, 'provisioning');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 4);
  await ensureC8bAuthFixture({ accounts, outputPath, internalToken: 'w'.repeat(32), rooms: 1,
    sourcesPerRoom: 3, securePath: noSecurity });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 4);
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).state, 'ready');
});

test('C8b auth fixture rejects junctions in credential path ancestors', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-link-'));
  const target = join(directory, 'target'), link = join(directory, 'link');
  await mkdir(target); await symlink(target, link, 'junction');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:'), accounts = new AccountStore(db); accounts.bootstrapInvite();
  try {
    await assert.rejects(ensureC8bAuthFixture({ accounts, outputPath: join(link, 'credentials.json'),
      internalToken: 'a'.repeat(32), rooms: 1, sourcesPerRoom: 1, securePath: noSecurity }), /reparse link/);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 0);
  } finally { db.close(); }
});

test('Windows credential DACL uses a constant script and out-of-band path argument', async t => {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'c8b-auth-acl-')), path = join(directory, 'odd ; path.json');
  await writeFile(path, '{}'); t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  await secureCredentialPath(path, { platform: 'win32', run: async (...args) => { calls.push(args); } });
  assert.equal(calls.length, 1);
  const [command, args, options] = calls[0];
  assert.equal(command, 'powershell.exe'); assert.equal(args.includes(path), false);
  assert.equal(args[4].includes(path), false); assert.equal(options.windowsHide, true);
  assert.equal(options.env.ZOO_C8B_ACL_PATH, path); assert.equal(options.env.ZOO_C8B_ACL_KIND, 'file');
});

class FakeWebsite extends EventEmitter {
  constructor() { super(); this.accounts = {}; this.listening = false; this.closed = 0; this.connectionsClosed = 0; }
  listen() { this.listening = true; queueMicrotask(() => this.emit('listening')); }
  closeAllConnections() { this.connectionsClosed++; }
  close(callback) { this.listening = false; this.closed++; queueMicrotask(() => callback?.()); }
}

async function runtimeTestConfig(t, authEnabled = true) {
  const root = join(process.cwd(), 'data', 'formal-beta-v2', 'unit-tests'); await mkdir(root, { recursive: true });
  const dataDirectory = await mkdtemp(join(root, 'run-v2-')); t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  return ingestV2DeploymentConfig({ websitePort: 4176, ingestPort: 4183, dataDirectory, authEnabled });
}

test('formal beta v2 rejects credential output when authentication is disabled', async () => {
  await assert.rejects(startFormalBetaIngestV2({ authEnabled: false }, {
    c8bCredentialOutput: workPath('tests', 'must-not-exist.json'),
  }), /requires --auth-enabled/);
});

test('formal beta v2 closes the website when ingest startup fails', async t => {
  const website = new FakeWebsite(), config = await runtimeTestConfig(t);
  await assert.rejects(startFormalBetaIngestV2(config, { createWebsite: async () => website,
    startIngestService: async () => { throw new Error('ingest failed'); } }), /ingest failed/);
  assert.equal(website.closed, 1); assert.equal(website.connectionsClosed, 1);
});

test('formal beta v2 closes website and ingest when fixture creation fails', async t => {
  const website = new FakeWebsite(), config = await runtimeTestConfig(t);
  let ingestClosed = 0;
  await assert.rejects(startFormalBetaIngestV2(config, { c8bCredentialOutput: workPath('tests', 'unused.json'),
    createWebsite: async () => website, startIngestService: async () => ({ close: async () => { ingestClosed++; } }),
    ensureFixture: async () => { throw new Error('fixture failed'); } }), /fixture failed/);
  assert.equal(ingestClosed, 1); assert.equal(website.closed, 1); assert.equal(website.connectionsClosed, 1);
});

test('formal beta v2 enables the draw confirmation and refresh flow whenever authentication is on', async t => {
  for (const authEnabled of [true, false]) {
    const website = new FakeWebsite(), config = await runtimeTestConfig(t, authEnabled);
    let options = null;
    const runtime = await startFormalBetaIngestV2(config, { createWebsite: async value => { options = value; return website; },
      startIngestService: async () => ({ close: async () => {} }) });
    assert.equal(options.refreshCoinsEnabled, authEnabled);
    assert.equal(options.pagesFromDist, true); assert.equal(options.betaTestRooms, true);
    assert.ok(options.companionUpdatesDirectory.replaceAll('\\', '/').endsWith('data/formal-beta/companion-updates'));
    assert.equal(options.companionPackageFile, join(ROOT, 'data/formal-beta/companion-package.zip'));
    await runtime.stop();
  }
});
