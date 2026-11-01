import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { AccountStore } from '../../lib/accounts.mjs';
import { CommunityIdentityStore } from '../../lib/community-identities.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { applyAccountDeletionReplay, readAccountDeletionLedger, runAccountDeletionReplay } from '../../scripts/replay-account-deletions.mjs';

const initialAt = '2026-10-01T00:00:00.000Z', renameAt = '2026-10-15T00:00:00.000Z', deletedAt = '2026-10-31T00:00:00.000Z';
const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const accountRow = (db, id) => db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
const seed = (db, id, name, password = 'target-password-hash') => db.prepare(`INSERT INTO accounts
  (id,name,password_hash,management_password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)`).run(id, name, password, 'management-hash', initialAt, initialAt);

async function fixture(t) {
  const parent = workPath('tmp', 'account-deletion-replay-tests');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'case-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sourcePath = join(directory, 'latest.sqlite'), targetPath = join(directory, 'restored.sqlite');
  const source = new DatabaseSync(sourcePath);
  const sourceAccounts = new AccountStore(source);
  seed(source, 'former-id', '原名字#1234', 'source-secret-password-hash');
  sourceAccounts.lifecycle.claim(accountRow(source, 'former-id'), initialAt, { registration: true });
  sourceAccounts.lifecycle.rename(accountRow(source, 'former-id'), '注销时名字#5678', renameAt);
  sourceAccounts.lifecycle.tombstone(accountRow(source, 'former-id'), true, deletedAt);
  const ledger = readAccountDeletionLedger(source);
  assert.ok(!JSON.stringify(ledger).includes('source-secret-password-hash'));
  source.close();
  const target = new DatabaseSync(targetPath);
  // A pre-lifecycle account schema is a supported restore input.
  target.exec(`CREATE TABLE accounts (
    id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,management_password_hash TEXT NOT NULL,
    password_setup_required INTEGER NOT NULL DEFAULT 0,invite_tier TEXT NOT NULL DEFAULT 'ordinary'
      CHECK(invite_tier IN ('management','sponsor','beta','ordinary','tavern_founder','founder','developer')),
    issued_count INTEGER NOT NULL DEFAULT 0,redeemed_invite_id TEXT UNIQUE,is_legacy INTEGER NOT NULL DEFAULT 0,
    privacy_hide_stats INTEGER NOT NULL DEFAULT 0,privacy_hide_achievements INTEGER NOT NULL DEFAULT 0,
    privacy_hide_god_bureau INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE shared_discussion(id TEXT PRIMARY KEY,author TEXT NOT NULL,body TEXT NOT NULL);`);
  seed(target, 'former-id', '原名字#1234');
  seed(target, 'different-id', '注销时名字#5678');
  for (const [token, actor] of [
    ['former-stable', { accountId: 'former-id', name: '原名字#1234' }],
    ['former-legacy', { name: '注销时名字#5678' }],
    ['different-stable', { accountId: 'different-id', name: '注销时名字#5678' }],
    ['unrelated', { accountId: 'unrelated-id', name: '旁观者#9999' }],
  ]) target.prepare('INSERT INTO sessions VALUES(?,?)').run(token, JSON.stringify(actor));
  const shared = JSON.stringify({ id: 'room-id', players: [{ id: 'player', name: '原名字#1234' }], rounds: [{ score: 8 }] });
  target.prepare('INSERT INTO rooms VALUES(?,?)').run('room-id', shared);
  target.prepare('INSERT INTO account_match_history VALUES(?,?)').run('room-id', shared);
  target.prepare('INSERT INTO shared_discussion VALUES(?,?,?)').run('topic-id', '原名字#1234', '历史议题原文');
  target.close();
  return { directory, sourcePath, targetPath, ledger, shared, args: ['--source', sourcePath, '--db', targetPath] };
}

test('default deletion replay is a read-only preview and never creates a backup or migrates target schema', async t => {
  const h = await fixture(t);
  const before = await Promise.all([digest(h.sourcePath), digest(h.targetPath)]);
  const report = await runAccountDeletionReplay(h.args);
  assert.deepEqual(report, { dryRun: true, deletedAccounts: 1, nameLeases: 2, newTombstones: 0, accountsToDisable: 1,
    hiddenSignatures: 0, signatureReferencesToHide: 0,
    roomSessionsToRevoke: 2, schemaMigrationRequired: true });
  assert.deepEqual(await Promise.all([digest(h.sourcePath), digest(h.targetPath)]), before);
  assert.deepEqual((await readdir(h.directory)).sort(), ['latest.sqlite', 'restored.sqlite']);
  const db = new DatabaseSync(h.targetPath, { readOnly: true });
  try { assert.ok(!db.prepare('PRAGMA table_info(accounts)').all().some(row => row.name === 'status')); } finally { db.close(); }
});

test('apply snapshots an old restore copy, replays all name leases, queues purge and preserves shared records', async t => {
  const h = await fixture(t), sourceBefore = await digest(h.sourcePath);
  const report = await runAccountDeletionReplay([...h.args, '--apply']);
  assert.equal(report.dryRun, false);
  assert.equal(report.purgeJobsQueued, 1);
  assert.equal((await stat(join(report.backupDirectory, 'restored.sqlite'))).isFile(), true);
  const snapshot = new DatabaseSync(join(report.backupDirectory, 'restored.sqlite'), { readOnly: true });
  try {
    assert.equal(snapshot.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(accountRow(snapshot, 'former-id').password_hash, 'target-password-hash');
    assert.equal(snapshot.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 4);
  } finally { snapshot.close(); }
  const db = new DatabaseSync(h.targetPath);
  try {
    const former = accountRow(db, 'former-id');
    assert.equal(former.status, 'deleted');
    assert.equal(former.name, '!deleted:former-id');
    assert.equal(former.public_name, '注销时名字#5678');
    assert.equal(former.password_hash, 'deleted');
    assert.equal(former.hide_signature, 1);
    assert.equal(accountRow(db, 'different-id').status, 'active');
    assert.deepEqual(db.prepare('SELECT token FROM sessions ORDER BY token').all().map(row => row.token), ['different-stable', 'unrelated']);
    assert.equal(db.prepare('SELECT state FROM rooms').get().state, h.shared);
    assert.equal(db.prepare('SELECT state FROM account_match_history').get().state, h.shared);
    assert.equal(db.prepare('SELECT body FROM shared_discussion').get().body, '历史议题原文');
    assert.equal(db.prepare('SELECT completed_at FROM account_deletion_jobs WHERE account_id=?').get('former-id').completed_at, null);
    const leases = db.prepare('SELECT name,claimed_at,released_at FROM account_name_history WHERE account_id=? ORDER BY claimed_at').all('former-id');
    assert.deepEqual(leases.map(row => [row.name, row.claimed_at, row.released_at]), [
      ['原名字#1234', '0001-01-01T00:00:00.000Z', renameAt], ['注销时名字#5678', renameAt, deletedAt],
    ]);
    const lifecycle = new AccountStore(db).lifecycle;
    db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('former-id', 'private-asset', initialAt);
    let iterations = 0;
    while (lifecycle.purgeBatch({ limit: 10 }).pending) assert.ok(++iterations < 50);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_achievements WHERE account_id=?').get('former-id').n, 0);
  } finally { db.close(); }
  assert.equal(await digest(h.sourcePath), sourceBefore);
  assert.ok(!JSON.stringify(report).includes('password'));
  assert.ok(!JSON.stringify(report).includes('原名字'));
});

test('deletion replay is repeatable and a missing post-backup account becomes only a tombstone', async t => {
  const h = await fixture(t);
  const beforeDb = new DatabaseSync(h.targetPath);
  beforeDb.prepare('DELETE FROM accounts WHERE id=?').run('former-id');
  beforeDb.close();
  const first = await runAccountDeletionReplay([...h.args, '--apply']);
  assert.equal(first.newTombstones, 1);
  const state = () => {
    const db = new DatabaseSync(h.targetPath, { readOnly: true });
    try { return {
      former: accountRow(db, 'former-id'), leases: db.prepare('SELECT * FROM account_name_history ORDER BY account_id,name,claimed_at').all(),
      jobs: db.prepare('SELECT * FROM account_deletion_jobs').all(), sessions: db.prepare('SELECT * FROM sessions ORDER BY token').all(),
    }; } finally { db.close(); }
  };
  const applied = state();
  const repeatDb = new DatabaseSync(h.targetPath);
  let second;
  try { second = applyAccountDeletionReplay(repeatDb, h.ledger); } finally { repeatDb.close(); }
  assert.equal(second.newTombstones, 0);
  assert.equal(second.accountsToDisable, 0);
  assert.equal(second.roomSessionsToRevoke, 0);
  assert.deepEqual(state(), applied);
});

test('replay rejects source aliases and conflicting modes before any mutation', async t => {
  const h = await fixture(t), before = await digest(h.sourcePath);
  await assert.rejects(runAccountDeletionReplay(['--source', h.sourcePath, '--db', h.sourcePath, '--apply']), /同一个文件/);
  await assert.rejects(runAccountDeletionReplay([...h.args, '--dry-run', '--apply']), /不能同时/);
  assert.equal(await digest(h.sourcePath), before);
});

test('a failed replay rolls back account and room-session changes while preserving its pre-write snapshot', async t => {
  const h = await fixture(t);
  const initial = new DatabaseSync(h.targetPath);
  new AccountStore(initial);
  initial.exec("CREATE TRIGGER reject_replay BEFORE UPDATE OF status ON accounts WHEN NEW.status='deleted' BEGIN SELECT RAISE(ABORT,'replay failure'); END");
  initial.close();
  await assert.rejects(runAccountDeletionReplay([...h.args, '--apply']), /replay failure/);
  const target = new DatabaseSync(h.targetPath, { readOnly: true });
  try {
    assert.equal(accountRow(target, 'former-id').status, 'active');
    assert.equal(target.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 4);
    assert.equal(target.prepare('SELECT state FROM rooms').get().state, h.shared);
  } finally { target.close(); }
  const [snapshotDirectory] = await readdir(join(h.directory, 'backups'));
  const snapshot = new DatabaseSync(join(h.directory, 'backups', snapshotDirectory, 'restored.sqlite'), { readOnly: true });
  try {
    assert.equal(snapshot.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(accountRow(snapshot, 'former-id').password_hash, 'target-password-hash');
    assert.equal(snapshot.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 4);
  } finally { snapshot.close(); }
});

test('an incomplete source deletion ledger is rejected before target snapshots or writes', async t => {
  const h = await fixture(t), before = await digest(h.targetPath);
  const source = new DatabaseSync(h.sourcePath);
  source.prepare('UPDATE account_name_history SET released_at=NULL WHERE account_id=?').run('former-id');
  source.close();
  await assert.rejects(runAccountDeletionReplay([...h.args, '--apply']), /无效时间/);
  assert.equal(await digest(h.targetPath), before);
  assert.ok(!(await readdir(h.directory)).includes('backups'));
});

async function inheritedHiddenFixture(t, { legacyReferences = false } = {}) {
  const h = await fixture(t);
  const source = new DatabaseSync(h.sourcePath);
  const accounts = new AccountStore(source);
  source.prepare('UPDATE accounts SET hide_signature=0 WHERE id=?').run('former-id');
  seed(source, 'second-id', '注销时名字#5678');
  accounts.lifecycle.claim(accountRow(source, 'second-id'), '2026-11-01T01:00:00.000Z', { registration: true });
  const identities = new CommunityIdentityStore(source);
  const references = [['topic', 'discussion_topics'], ['comment', 'discussion_comments'], ['boost', 'discussion_boosts']];
  for (const [scope] of references) identities.bind(scope, `retained-${scope}`, 'author', '原名字#1234', { accountId: 'former-id', at: initialAt });
  assert.equal(identities.inheritSignature('注销时名字#5678', 'second-id'), 3);
  accounts.lifecycle.tombstone(accountRow(source, 'second-id'), true, '2026-11-01T02:00:00.000Z');
  seed(source, 'third-id', '注销时名字#5678', 'latest-active-secret-hash');
  accounts.lifecycle.claim(accountRow(source, 'third-id'), '2026-11-01T03:00:00.000Z', { registration: true });
  assert.equal(identities.inheritSignature('注销时名字#5678', 'third-id'), 3);
  source.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('third-id', 'source-only-asset', initialAt);
  const ledger = readAccountDeletionLedger(source);
  assert.equal(ledger.hiddenReferences.length, 3);
  assert.ok(ledger.hiddenReferences.every(mask => mask.deletedOriginAccountId === 'former-id'));
  assert.ok(!JSON.stringify(ledger).includes('third-id'));
  assert.ok(!JSON.stringify(ledger).includes('latest-active-secret-hash'));
  source.close();
  const target = new DatabaseSync(h.targetPath);
  const targetIdentities = legacyReferences ? null : new CommunityIdentityStore(target, { resolveAccountId: () => null });
  for (const [scope, table] of references) {
    target.exec(`CREATE TABLE ${table}(id TEXT PRIMARY KEY,author_name TEXT NOT NULL,created_at TEXT NOT NULL,author_token TEXT NOT NULL,body TEXT NOT NULL)`);
    target.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?)`).run(`retained-${scope}`, '原名字#1234', initialAt, 'original-edit-token', `保留的${scope}原文`);
    targetIdentities?.bind(scope, `retained-${scope}`, 'author', '原名字#1234', { accountId: 'former-id', at: initialAt });
  }
  const content = () => references.map(([, table]) => ({ table, ...target.prepare(`SELECT * FROM ${table}`).get() }));
  const originalContent = content();
  target.close();
  return { ...h, ledger, references, originalContent };
}

test('replay preserves later inherited hiding without copying the latest owners or changing restored edit ownership', async t => {
  const h = await inheritedHiddenFixture(t);
  const before = await Promise.all([digest(h.sourcePath), digest(h.targetPath)]);
  const preview = await runAccountDeletionReplay([...h.args, '--dry-run']);
  assert.equal(preview.hiddenSignatures, 3);
  assert.equal(preview.signatureReferencesToHide, 3);
  assert.deepEqual(await Promise.all([digest(h.sourcePath), digest(h.targetPath)]), before);
  const report = await runAccountDeletionReplay([...h.args, '--apply']);
  assert.equal(report.signatureReferencesHidden, 3);
  const db = new DatabaseSync(h.targetPath);
  try {
    const identities = new CommunityIdentityStore(db);
    assert.equal(accountRow(db, 'former-id').hide_signature, 0, 'privacy comes from the inherited content mask rather than changing the original account preference');
    assert.equal(accountRow(db, 'third-id'), undefined);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM account_achievements WHERE tier='source-only-asset'").get().n, 0);
    for (const [scope] of h.references) {
      assert.equal(identities.owner(scope, `retained-${scope}`), 'former-id');
      assert.equal(identities.project(scope, `retained-${scope}`, 'author', '原名字#1234').name, '已注销账号');
    }
    const applied = db.prepare('SELECT * FROM community_identity_references ORDER BY scope,source_id,slot').all();
    const repeated = applyAccountDeletionReplay(db, h.ledger);
    assert.equal(repeated.signatureReferencesToHide, 0);
    assert.equal(repeated.signatureReferencesHidden, 0);
    assert.deepEqual(db.prepare('SELECT * FROM community_identity_references ORDER BY scope,source_id,slot').all(), applied);
    assert.deepEqual(h.references.map(([, table]) => ({ table, ...db.prepare(`SELECT * FROM ${table}`).get() })), h.originalContent);
  } finally { db.close(); }
  assert.equal(await digest(h.sourcePath), before[0]);
});

test('an older backup without a community index rebuilds only deleted original identities for hidden content', async t => {
  const h = await inheritedHiddenFixture(t, { legacyReferences: true });
  const before = await digest(h.targetPath);
  assert.equal((await runAccountDeletionReplay(h.args)).signatureReferencesToHide, 3);
  assert.equal(await digest(h.targetPath), before);
  assert.equal((await runAccountDeletionReplay([...h.args, '--apply'])).signatureReferencesHidden, 3);
  const db = new DatabaseSync(h.targetPath);
  try {
    const identities = new CommunityIdentityStore(db);
    for (const [scope] of h.references) {
      assert.equal(identities.owner(scope, `retained-${scope}`), 'former-id');
      const person = identities.project(scope, `retained-${scope}`, 'author', '原名字#1234');
      assert.equal(person.name, '已注销账号');
      assert.equal(person.profileUrl, undefined);
    }
    assert.equal(accountRow(db, 'third-id'), undefined);
    assert.equal(applyAccountDeletionReplay(db, h.ledger).signatureReferencesHidden, 0);
    assert.deepEqual(h.references.map(([, table]) => ({ table, ...db.prepare(`SELECT * FROM ${table}`).get() })), h.originalContent);
  } finally { db.close(); }
});
