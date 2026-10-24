import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { AccountStore } from '../lib/accounts.mjs';
import { createServer } from '../server.mjs';
import { importAccounts, parseImportArguments } from '../tools/formal-beta/account-import.mjs';

const PASSWORD = 'import-account-test-password-1234';
const hashFile = file => createHash('sha256').update(readFileSync(file)).digest('hex');
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-formal-account-import-'));
  const sourceFile = join(directory, 'source.sqlite'), targetFile = join(directory, 'target.sqlite');
  const sourceDb = new DatabaseSync(sourceFile), targetDb = new DatabaseSync(targetFile);
  t.after(() => { sourceDb.close(); targetDb.close(); rmSync(directory, { recursive: true, force: true }); });
  const source = new AccountStore(sourceDb), target = new AccountStore(targetDb);
  const invitation = source.bootstrapInvite();
  const developer = await source.register({ name: 'ImportOwner#1001', password: PASSWORD, inviteCode: invitation.code });
  const ordinaryInvite = source.createInvite(developer.account.id, { tier: 'ordinary' });
  const ordinary = await source.register({ name: 'ImportPlayer#1002', password: PASSWORD, inviteCode: ordinaryInvite.code });
  await source.bindLegacy('UnclaimedLegacy#1003', ['legacy-test-proof']);
  return { directory, sourceFile, targetFile, sourceDb, targetDb, source, target, developer, ordinary };
}
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const run = (f, options = {}) => importAccounts({ sourceFile: f.sourceFile, targetFile: f.targetFile, ...options });

test('dry-run reports only counts, changes neither database, and includes only registered password identities', async t => {
  const f = await fixture(t), before = [hashFile(f.sourceFile), hashFile(f.targetFile)];
  const report = run(f);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.sourceAccounts, 3);
  assert.equal(report.eligibleAccounts, 2);
  assert.equal(report.skipped.passwordSetupRequired, 1);
  assert.equal(report.plannedImports, 2);
  assert.equal(report.canApply, true);
  assert.equal(report.applied, false);
  assert.equal(count(f.targetDb, 'accounts'), 0);
  assert.deepEqual([hashFile(f.sourceFile), hashFile(f.targetFile)], before);
  const output = JSON.stringify(report);
  for (const marker of [f.developer.account.id, f.developer.account.name, f.developer.token, 'scrypt$', PASSWORD])
    assert.ok(!output.includes(marker), 'reports must not expose account identity or credentials');
});

test('import preserves account ID and password login while isolating sessions, roles, privacy and invitation authority', async t => {
  const f = await fixture(t), sourceHash = hashFile(f.sourceFile);
  const report = run(f, { apply: true });
  assert.equal(report.imported, 2);
  assert.equal(report.applied, true);
  assert.equal(hashFile(f.sourceFile), sourceHash);
  assert.equal(count(f.targetDb, 'account_sessions'), 0);
  assert.equal(count(f.targetDb, 'account_legacy_tokens'), 0);
  assert.equal(count(f.targetDb, 'account_achievements'), 0);
  assert.equal(count(f.targetDb, 'account_tutorial_completions'), 0);
  assert.equal(f.target.authenticate(f.developer.token), null);
  for (const identity of [f.developer, f.ordinary]) {
    const login = await f.target.login({ name: identity.account.name, password: PASSWORD });
    assert.equal(login.account.id, identity.account.id);
    assert.equal(login.account.inviteTier, 'ordinary');
    assert.equal(login.account.canInvite, false);
    assert.equal(login.account.canJudge, false);
    assert.equal(login.account.recoveryInviteBound, true);
    const sourceRow = f.sourceDb.prepare('SELECT * FROM accounts WHERE id=?').get(identity.account.id);
    const targetRow = f.targetDb.prepare('SELECT * FROM accounts WHERE id=?').get(identity.account.id);
    assert.ok(sourceRow.password_hash === targetRow.password_hash, 'the original password verifier must be preserved');
    assert.ok(sourceRow.management_password_hash !== targetRow.management_password_hash, 'management credentials must be independent');
    assert.ok(sourceRow.redeemed_invite_id !== targetRow.redeemed_invite_id, 'main invitations must never be copied');
    assert.equal(targetRow.privacy_hide_stats, 1);
    assert.equal(targetRow.privacy_hide_achievements, 1);
    assert.equal(targetRow.privacy_hide_god_bureau, 1);
    const enrollment = f.targetDb.prepare('SELECT * FROM account_invites WHERE id=?').get(targetRow.redeemed_invite_id);
    assert.equal(enrollment.tier, 'ordinary');
    assert.equal(enrollment.issuer_id, null);
    assert.equal(enrollment.redeemed_by, identity.account.id);
    assert.ok(enrollment.revoked_at && enrollment.redeemed_at && enrollment.expires_at);
  }
  assert.equal(f.target.findByName('UnclaimedLegacy#1003'), null);
  const sessionCount = count(f.targetDb, 'account_sessions'), inviteCount = count(f.targetDb, 'account_invites');
  const repeated = run(f, { apply: true });
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.alreadyPresent, 2);
  assert.equal(count(f.targetDb, 'account_sessions'), sessionCount);
  assert.equal(count(f.targetDb, 'account_invites'), inviteCount);
  await assert.rejects(f.target.login({ name: f.ordinary.account.name, password: PASSWORD + '-wrong' }), { code: 'LOGIN_INVALID' });
});

test('same-name different-ID account aborts the entire import without overwriting beta identities', async t => {
  const f = await fixture(t);
  const invite = f.target.bootstrapInvite();
  await f.target.register({ name: f.ordinary.account.name, password: PASSWORD + '-beta', inviteCode: invite.code });
  const before = hashFile(f.targetFile), report = run(f, { apply: true });
  assert.equal(report.canApply, false);
  assert.equal(report.applied, false);
  assert.equal(report.conflicts.accountName, 1);
  assert.equal(report.imported, 0);
  assert.equal(hashFile(f.targetFile), before);
  assert.equal(count(f.targetDb, 'accounts'), 1);
  assert.equal((await f.target.login({ name: f.ordinary.account.name, password: PASSWORD + '-beta' })).account.name, f.ordinary.account.name);
});

test('a legacy identity that completed normal registration retains its existing ID and password compatibility', async t => {
  const f = await fixture(t);
  const originalId = f.source.findByName('UnclaimedLegacy#1003').id;
  const invitation = f.source.createInvite(f.developer.account.id, { tier: 'ordinary' });
  const registered = await f.source.register({ name: 'UnclaimedLegacy#1003', password: PASSWORD, inviteCode: invitation.code });
  assert.equal(registered.account.id, originalId);
  assert.equal(f.sourceDb.prepare('SELECT is_legacy FROM accounts WHERE id=?').get(originalId).is_legacy, 1);
  assert.equal(run(f, { apply: true }).imported, 3);
  const login = await f.target.login({ name: registered.account.name, password: PASSWORD });
  assert.equal(login.account.id, originalId);
});

test('same-ID name, password and disabled-account conflicts cannot silently rebind or refresh an existing identity', async t => {
  const f = await fixture(t);
  run(f, { apply: true });
  f.targetDb.prepare('UPDATE accounts SET name=? WHERE id=?').run('OtherIdentity#9999', f.ordinary.account.id);
  assert.equal(run(f).conflicts.accountId, 1);
  f.targetDb.prepare('UPDATE accounts SET name=?,password_hash=? WHERE id=?')
    .run(f.ordinary.account.name, 'scrypt$' + 'ab'.repeat(16) + '$' + 'ab'.repeat(32), f.ordinary.account.id);
  assert.equal(run(f, { apply: true }).conflicts.passwordChanged, 1);
  f.targetDb.prepare('UPDATE accounts SET password_hash=?,password_setup_required=1 WHERE id=?')
    .run(f.sourceDb.prepare('SELECT password_hash FROM accounts WHERE id=?').get(f.ordinary.account.id).password_hash, f.ordinary.account.id);
  assert.equal(run(f).conflicts.accountState, 1);
});

test('import failure rolls back every new account and closed enrollment', async t => {
  const f = await fixture(t);
  f.targetDb.exec(`CREATE TRIGGER reject_second_import BEFORE INSERT ON accounts WHEN (SELECT COUNT(*) FROM accounts)>0
    BEGIN SELECT RAISE(ABORT,'test-only failure'); END`);
  assert.throws(() => run(f, { apply: true }), { code: 'ACCOUNT_IMPORT_ROLLED_BACK' });
  assert.equal(count(f.targetDb, 'accounts'), 0);
  assert.equal(count(f.targetDb, 'account_invites'), 0);
});

test('same database, hard links, unsupported schema and ambiguous CLI flags fail closed', async t => {
  const f = await fixture(t);
  assert.throws(() => importAccounts({ sourceFile: f.sourceFile, targetFile: f.sourceFile }), { code: 'SOURCE_TARGET_MUST_DIFFER' });
  const alias = join(f.directory, 'hardlink.sqlite'); linkSync(f.sourceFile, alias);
  assert.throws(() => importAccounts({ sourceFile: f.sourceFile, targetFile: alias, apply: true }), { code: 'SOURCE_TARGET_MUST_DIFFER' });
  const empty = join(f.directory, 'empty.sqlite'); new DatabaseSync(empty).close();
  assert.throws(() => importAccounts({ sourceFile: f.sourceFile, targetFile: empty, apply: true }), { code: 'ACCOUNT_SCHEMA_UNSUPPORTED' });
  assert.throws(() => parseImportArguments(['--source', f.sourceFile, '--apply', '--dry-run']), { code: 'IMPORT_ARGUMENT_INVALID' });
  assert.equal(parseImportArguments(['--source', f.sourceFile]).apply, undefined);
  const cli = spawnSync(process.execPath, [resolve('tools/formal-beta/account-import.mjs'), '--source', f.sourceFile, '--target', f.targetFile], { encoding: 'utf8' });
  assert.equal(cli.status, 0);
  assert.equal(JSON.parse(cli.stdout).mode, 'dry-run');
  assert.equal(count(f.targetDb, 'accounts'), 0);
});

test('an imported main-site password establishes an ordinary beta website session through HTTP', async t => {
  let server;
  t.after(async () => {
    if (!server) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const f = await fixture(t);
  assert.equal(run(f, { apply: true }).imported, 2);
  server = await createServer({ dataFile: join(f.directory, 'target'), sqliteFile: f.targetFile, mengConfig: null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ name: f.ordinary.account.name, password: PASSWORD }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.account.id, f.ordinary.account.id);
  assert.equal(data.account.inviteTier, 'ordinary');
  assert.equal(data.account.canJudge, false);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie?.startsWith('zoo_account='));
  assert.ok(!JSON.stringify(data).includes('scrypt$'));
  const me = await fetch(origin + '/api/auth/me', { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).account.id, f.ordinary.account.id);
});

