import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, linkSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { once } from 'node:events';
import { AccountStore } from '../lib/accounts.mjs';
import { createServer } from '../server.mjs';
import { syncMainAccounts, databaseFingerprints } from '../tools/formal-beta/sync-main-accounts.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

const PASSWORD = 'source-sync-password-1234';
const BETA_PASSWORD = 'existing-beta-password-5678';
const STAMP = '2026-09-17T12:34:56.000Z';
const fileHash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const row = (db, id) => db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const completion = (db, id) => db.prepare("SELECT * FROM account_tutorial_completions WHERE account_id=? AND mode='judge'").get(id);

async function fixture(t) {
  const parent = workPath('tmp', 'formal-account-sync-tests');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'case-'));
  const sourceFile = join(directory, 'source.sqlite'), targetFile = join(directory, 'target.sqlite');
  const sourceDb = new DatabaseSync(sourceFile), targetDb = new DatabaseSync(targetFile);
  t.after(() => {
    sourceDb.close(); targetDb.close();
    const inside = relative(resolve(parent), resolve(directory));
    assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside), 'cleanup must stay inside the owned temporary parent');
    rmSync(directory, { recursive: true, force: true });
  });
  const source = new AccountStore(sourceDb), target = new AccountStore(targetDb);
  const owner = await source.register({ name: 'SyncOwner#1001', password: PASSWORD, inviteCode: source.bootstrapInvite().code });
  const player = await source.register({ name: 'SyncPlayer#1002', password: PASSWORD,
    inviteCode: source.createInvite(owner.account.id, { tier: 'ordinary' }).code });
  return { directory, sourceFile, targetFile, sourceDb, targetDb, source, target, owner, player,
    backupRoot: join(directory, 'backups') };
}

const run = (f, options = {}) => syncMainAccounts({ sourceFile: f.sourceFile, targetFile: f.targetFile,
  backupRoot: f.backupRoot, ...options });
function certify(db, id, version = 1, stamp = STAMP, withCompletion = true) {
  db.prepare("INSERT OR IGNORE INTO account_achievements VALUES(?,'judge_tutorial',?)").run(id, stamp);
  if (withCompletion) db.prepare(`INSERT INTO account_tutorial_completions VALUES(?,'judge',?,?)
    ON CONFLICT(account_id,mode) DO UPDATE SET completed_at=excluded.completed_at,completed_version=excluded.completed_version`)
    .run(id, stamp, version);
}

test('dry-run leaves both files unchanged and reports only aggregate account and judge counts', async t => {
  const f = await fixture(t);
  certify(f.sourceDb, f.player.account.id);
  const before = [fileHash(f.sourceFile), fileHash(f.targetFile)];
  const report = run(f);
  assert.equal(report.plannedImports, 2);
  assert.equal(report.plannedJudgeAchievements, 1);
  assert.equal(report.plannedJudgeCompletions, 1);
  assert.equal(report.imported, 0);
  assert.equal(report.canApply, true);
  assert.equal(report.applied, false);
  assert.deepEqual([fileHash(f.sourceFile), fileHash(f.targetFile)], before);
  assert.equal(existsSync(f.backupRoot), false);
  for (const secret of [PASSWORD, f.player.account.id, f.player.account.name, f.owner.token, 'scrypt$'])
    assert.ok(!JSON.stringify(report).includes(secret), 'summary must not expose identities or credentials');
});

test('new accounts keep the original ID and login password with ordinary beta permissions', async t => {
  const f = await fixture(t);
  certify(f.sourceDb, f.player.account.id, 2);
  f.sourceDb.prepare("INSERT INTO account_achievements VALUES(?,'player_tutorial',?)").run(f.player.account.id, STAMP);
  const sourceFinal = databaseFingerprints(f.sourceDb);
  const report = run(f, { apply: true });
  assert.equal(report.imported, 2);
  assert.equal(report.judgeAchievements, 1);
  assert.equal(report.judgeCompletions, 1);
  assert.equal(report.applied, true);
  assert.equal(count(f.targetDb, 'account_sessions'), 0);
  assert.equal(count(f.targetDb, 'account_legacy_tokens'), 0);
  for (const identity of [f.owner, f.player]) {
    const original = row(f.sourceDb, identity.account.id), imported = row(f.targetDb, identity.account.id);
    assert.equal(imported.password_hash, original.password_hash);
    assert.notEqual(imported.management_password_hash, original.management_password_hash);
    assert.notEqual(imported.redeemed_invite_id, original.redeemed_invite_id);
    assert.equal(imported.invite_tier, 'ordinary');
    assert.equal(imported.issued_count, 0);
    const login = await f.target.login({ name: identity.account.name, password: PASSWORD });
    assert.equal(login.account.id, identity.account.id);
    assert.equal(login.account.canInvite, false);
    assert.equal(login.account.canJudge, identity === f.player);
  }
  assert.equal(f.target.authenticate(f.owner.token), null);
  assert.equal(f.targetDb.prepare("SELECT COUNT(*) AS n FROM account_achievements WHERE tier<>'judge_tutorial'").get().n, 0);
  assert.deepEqual(databaseFingerprints(f.sourceDb), sourceFinal);
});

test('a matching BattleTag with a different ID keeps beta identity and password while receiving judge certification', async t => {
  const f = await fixture(t);
  const existing = await f.target.register({ name: f.player.account.name, password: BETA_PASSWORD,
    inviteCode: f.target.bootstrapInvite().code });
  const previousAccount = row(f.targetDb, existing.account.id);
  assert.notEqual(existing.account.id, f.player.account.id);
  certify(f.sourceDb, f.player.account.id, 2);
  const report = run(f, { apply: true });
  assert.equal(report.imported, 1);
  assert.equal(report.alreadyPresent, 1);
  assert.equal(report.matchedByName, 1);
  assert.equal(report.judgeAchievements, 1);
  assert.deepEqual(row(f.targetDb, existing.account.id), previousAccount);
  assert.equal(row(f.targetDb, f.player.account.id), undefined);
  const login = await f.target.login({ name: f.player.account.name, password: BETA_PASSWORD });
  assert.equal(login.account.id, existing.account.id);
  assert.equal(login.account.canJudge, true);
  assert.equal(completion(f.targetDb, existing.account.id).completed_version, 2);
  await assert.rejects(f.target.login({ name: f.player.account.name, password: PASSWORD }), { code: 'LOGIN_INVALID' });
});

test('an existing same-ID beta password is preserved and does not prevent judge synchronization', async t => {
  const f = await fixture(t);
  run(f, { apply: true });
  await f.target.changePassword(f.player.account.id, { currentPassword: PASSWORD, password: BETA_PASSWORD });
  const previousAccount = row(f.targetDb, f.player.account.id);
  certify(f.sourceDb, f.player.account.id);
  const report = run(f, { apply: true });
  assert.equal(report.imported, 0);
  assert.equal(report.alreadyPresent, 2);
  assert.equal(report.judgeAchievements, 1);
  assert.deepEqual(row(f.targetDb, f.player.account.id), previousAccount);
  assert.equal((await f.target.login({ name: f.player.account.name, password: BETA_PASSWORD })).account.canJudge, true);
  await assert.rejects(f.target.login({ name: f.player.account.name, password: PASSWORD }), { code: 'LOGIN_INVALID' });
});

test('tutorial versions and dates stay historical; expired passes are not renewed and newer beta versions win', async t => {
  const f = await fixture(t);
  certify(f.sourceDb, f.player.account.id, 1);
  run(f, { apply: true });
  f.target.tutorialVersions = () => ({ player: 1, judge: 4 });
  const profile = f.target.profile(f.player.account.id);
  assert.equal(profile.canJudge, false);
  assert.equal(profile.judgeCertificate.expired, true);
  assert.equal(profile.judgeCertificate.completedAt, STAMP);
  assert.equal(completion(f.targetDb, f.player.account.id).completed_version, 1);
  const betaStamp = '2026-10-19T02:03:04.000Z';
  certify(f.targetDb, f.player.account.id, 5, betaStamp);
  certify(f.sourceDb, f.player.account.id, 2, '2026-10-20T02:03:04.000Z');
  const report = run(f, { apply: true });
  assert.equal(report.plannedJudgeCompletions, 0);
  assert.equal(report.judgeCompletions, 0);
  assert.equal(completion(f.targetDb, f.player.account.id).completed_version, 5);
  assert.equal(completion(f.targetDb, f.player.account.id).completed_at, betaStamp);
});

test('a historical judge badge without a completion stays V1 with its original earned date', async t => {
  const f = await fixture(t);
  certify(f.sourceDb, f.player.account.id, 1, STAMP, false);
  const report = run(f, { apply: true });
  assert.equal(report.judgeCompletions, 1);
  assert.equal(completion(f.targetDb, f.player.account.id).completed_version, 1);
  assert.equal(completion(f.targetDb, f.player.account.id).completed_at, STAMP);
  assert.equal(f.sourceDb.prepare('SELECT COUNT(*) AS n FROM account_tutorial_completions').get().n, 0);
});

test('an uncertified main-site account does not revoke a beta judge badge or completion', async t => {
  const f = await fixture(t);
  run(f, { apply: true });
  certify(f.targetDb, f.player.account.id, 3);
  const before = databaseFingerprints(f.targetDb);
  const report = run(f, { apply: true });
  assert.equal(report.plannedJudgeAchievements, 0);
  assert.equal(report.plannedJudgeCompletions, 0);
  assert.deepEqual(databaseFingerprints(f.targetDb), before);
});

test('deleted accounts, unclaimed legacy names and invitation-unbound identities are excluded', async t => {
  const f = await fixture(t);
  f.sourceDb.exec("ALTER TABLE accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  f.sourceDb.prepare("UPDATE accounts SET status='deleted' WHERE id=?").run(f.player.account.id);
  await f.source.bindLegacy('UnclaimedSync#1003', ['test-only-legacy-proof']);
  const unbound = await f.source.register({ name: 'UnboundSync#1004', password: PASSWORD,
    inviteCode: f.source.createInvite(f.owner.account.id, { tier: 'ordinary' }).code });
  f.sourceDb.prepare('UPDATE accounts SET redeemed_invite_id=NULL WHERE id=?').run(unbound.account.id);
  const report = run(f, { apply: true });
  assert.equal(report.imported, 1);
  assert.equal(count(f.targetDb, 'accounts'), 1);
  for (const name of [f.player.account.name, 'UnclaimedSync#1003', 'UnboundSync#1004'])
    assert.equal(f.targetDb.prepare('SELECT id FROM accounts WHERE name=?').get(name), undefined);
});

test('an insert trigger failure rolls back all accounts, closed invitations and judge records', async t => {
  const f = await fixture(t);
  certify(f.sourceDb, f.player.account.id);
  f.targetDb.exec(`CREATE TRIGGER reject_second_sync BEFORE INSERT ON accounts WHEN (SELECT COUNT(*) FROM accounts)>0
    BEGIN SELECT RAISE(ABORT,'test-only failure'); END`);
  const before = databaseFingerprints(f.targetDb);
  assert.throws(() => run(f, { apply: true }), { code: 'ACCOUNT_SYNC_ROLLED_BACK' });
  assert.deepEqual(databaseFingerprints(f.targetDb), before);
  assert.equal(count(f.targetDb, 'accounts'), 0);
  assert.equal(count(f.targetDb, 'account_invites'), 0);
  assert.equal(count(f.targetDb, 'account_achievements'), 0);
  assert.equal(count(f.targetDb, 'account_tutorial_completions'), 0);
});

test('automatic backup retains every old table, restores cleanly, and repeated sync makes no changes', async t => {
  const f = await fixture(t);
  f.targetDb.exec("CREATE TABLE unrelated_private_state(id INTEGER PRIMARY KEY,payload BLOB); INSERT INTO unrelated_private_state VALUES(1,x'001122ff')");
  const existing = await f.target.register({ name: 'BetaExisting#9001', password: BETA_PASSWORD,
    inviteCode: f.target.bootstrapInvite().code });
  certify(f.sourceDb, f.player.account.id);
  const before = databaseFingerprints(f.targetDb);
  const report = run(f, { apply: true });
  assert.ok(report.backupFile && existsSync(report.backupFile));
  const snapshot = new DatabaseSync(report.backupFile, { readOnly: true });
  const restoredFile = join(f.directory, 'recovery.sqlite');
  try {
    assert.deepEqual(databaseFingerprints(snapshot), before);
    await backup(snapshot, restoredFile);
  } finally { snapshot.close(); }
  const restored = new DatabaseSync(restoredFile, { readOnly: true });
  try {
    assert.deepEqual(databaseFingerprints(restored), before);
    assert.equal(restored.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { restored.close(); }
  assert.equal(row(f.targetDb, existing.account.id).name, 'BetaExisting#9001');
  assert.equal(f.targetDb.prepare('SELECT hex(payload) AS value FROM unrelated_private_state').get().value, '001122FF');
  const after = databaseFingerprints(f.targetDb), backupCount = readdirSync(f.backupRoot).length;
  const repeated = run(f, { apply: true });
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.judgeAchievements, 0);
  assert.equal(repeated.judgeCompletions, 0);
  assert.deepEqual(databaseFingerprints(f.targetDb), after);
  assert.equal(readdirSync(f.backupRoot).length, backupCount);
});

test('same files and hard links are rejected before writes or backup creation', async t => {
  const f = await fixture(t);
  const before = fileHash(f.sourceFile);
  assert.throws(() => run(f, { targetFile: f.sourceFile, apply: true }), { code: 'SOURCE_TARGET_MUST_DIFFER' });
  const alias = join(f.directory, 'source-hardlink.sqlite');
  linkSync(f.sourceFile, alias);
  assert.throws(() => run(f, { targetFile: alias, apply: true }), { code: 'SOURCE_TARGET_MUST_DIFFER' });
  assert.equal(fileHash(f.sourceFile), before);
  assert.equal(existsSync(f.backupRoot), false);
});

test('a same-ID different-name conflict blocks the whole batch and preserves existing beta data', async t => {
  const f = await fixture(t);
  run(f, { apply: true });
  f.targetDb.prepare('UPDATE accounts SET name=? WHERE id=?').run('OtherSyncIdentity#9999', f.player.account.id);
  certify(f.sourceDb, f.owner.account.id);
  const before = databaseFingerprints(f.targetDb), report = run(f, { apply: true });
  assert.equal(report.canApply, false);
  assert.equal(report.applied, false);
  assert.deepEqual(databaseFingerprints(f.targetDb), before);
});

test('synced original passwords establish HTTP sessions with the correct judge permission', async t => {
  const f = await fixture(t);
  run(f, { apply: true });
  const server = await createServer({ dataFile: join(f.directory, 'isolated-rooms.json'),
    sqliteFile: f.targetFile, mengConfig: null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const before = await fetch(origin + '/api/auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ name: f.player.account.name, password: PASSWORD }) });
    assert.equal(before.status, 200);
    assert.equal((await before.json()).account.canJudge, false);
    const existingCookie = before.headers.get('set-cookie')?.split(';')[0];
    assert.ok(existingCookie?.startsWith('zoo_account='));
    certify(f.sourceDb, f.player.account.id);
    assert.equal(run(f, { apply: true }).judgeAchievements, 1);
    const refreshed = await fetch(origin + '/api/auth/me', { headers: { Cookie: existingCookie } });
    assert.equal(refreshed.status, 200);
    assert.equal((await refreshed.json()).account.canJudge, true, 'a running server must see the certificate without restart or re-login');
    for (const identity of [f.player, f.owner]) {
      const response = await fetch(origin + '/api/auth/login', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ name: identity.account.name, password: PASSWORD }) });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.account.id, identity.account.id);
      assert.equal(result.account.canJudge, identity === f.player);
      const cookie = response.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie?.startsWith('zoo_account='));
      const current = await fetch(origin + '/api/auth/me', { headers: { Cookie: cookie } });
      assert.equal(current.status, 200);
      const me = await current.json();
      assert.equal(me.account.id, identity.account.id);
      assert.equal(me.account.canJudge, identity === f.player);
      assert.ok(!JSON.stringify(result).includes('scrypt$'));
    }
  } finally {
    server.closeAllConnections();
    await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
  }
});
