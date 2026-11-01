#!/usr/bin/env node
import { DatabaseSync } from 'node:sqlite';
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { AccountStore } from '../lib/accounts.mjs';
import { CommunityIdentityStore } from '../lib/community-identities.mjs';
import { cleanBattleTag } from '../lib/battletag.mjs';
import { migrationArguments } from '../lib/migration-arguments.mjs';

const USAGE = 'node scripts/replay-account-deletions.mjs --source <最新SQLite> --db <离线恢复副本> [--dry-run | --apply]';
const COMMUNITY_SOURCES = { topic: 'discussion_topics', comment: 'discussion_comments', boost: 'discussion_boosts' };
const tableExists = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
const columns = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
const instant = value => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('注销账本含无效时间');
  return new Date(value).toISOString();
};

/** Only tombstones, their complete name leases and durable signature masks are
 * read from the latest database. Credentials and source content are excluded. */
export function readAccountDeletionLedger(db) {
  if (!columns(db, 'accounts').has('status') || !tableExists(db, 'account_name_history')) throw new Error('来源数据库缺少注销账本');
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec('BEGIN');
  try {
    const accounts = db.prepare(`SELECT id,public_name,deleted_at,hide_signature,created_at,identity_revision
      FROM accounts WHERE status='deleted' ORDER BY id`).all().map(row => ({
      id: row.id, publicName: cleanBattleTag(row.public_name).normalize('NFC'),
      deletedAt: instant(row.deleted_at), createdAt: instant(row.created_at),
      hideSignature: Boolean(row.hide_signature), identityRevision: Math.max(1, Number(row.identity_revision) || 1),
    }));
    const leases = db.prepare(`SELECT h.account_id,h.name,h.claimed_at,h.released_at,h.release_reason
      FROM account_name_history h JOIN accounts a ON a.id=h.account_id WHERE a.status='deleted'
      ORDER BY h.account_id,h.name,h.claimed_at`).all().map(row => ({
      accountId: row.account_id, name: cleanBattleTag(row.name).normalize('NFC'),
      claimedAt: instant(row.claimed_at), releasedAt: instant(row.released_at), reason: row.release_reason,
    }));
    if (leases.some(lease => lease.claimedAt > lease.releasedAt)) throw new Error('注销账本租约时间顺序无效');
    const leasedAccounts = new Set(leases.map(lease => lease.accountId));
    if (accounts.some(account => !leasedAccounts.has(account.id))) throw new Error('注销账本缺少完整姓名租约');
    const deletedIds = new Set(accounts.map(account => account.id));
    const hiddenReferences = tableExists(db, 'community_identity_references') ? db.prepare(`SELECT r.scope,r.source_id,r.slot,r.origin_account_id
      FROM community_identity_references r WHERE r.scope IN ('topic','comment','boost') AND r.slot='author'
      AND (${columns(db, 'community_identity_references').has('hidden') ? 'r.hidden=1 OR' : ''} EXISTS (
        SELECT 1 FROM accounts a WHERE a.status='deleted' AND a.hide_signature=1 AND a.id IN (r.origin_account_id,r.owner_account_id)))
      ORDER BY r.scope,r.source_id,r.slot`).all().map(row => ({
      scope: row.scope, sourceId: row.source_id, slot: row.slot,
      deletedOriginAccountId: deletedIds.has(row.origin_account_id) ? row.origin_account_id : null,
    })) : [];
    if (ownsTransaction) db.exec('COMMIT');
    return { accounts, leases, hiddenReferences };
  } catch (error) {
    if (ownsTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function signatureReferencesToHide(db, ledger) {
  const referenceColumns = columns(db, 'community_identity_references');
  const lookup = referenceColumns.size ? db.prepare(`SELECT ${referenceColumns.has('hidden') ? 'hidden' : '0 AS hidden'}
    FROM community_identity_references WHERE scope=? AND source_id=? AND slot=?`) : null;
  let count = 0;
  for (const mask of ledger.hiddenReferences ?? []) {
    const reference = lookup?.get(mask.scope, mask.sourceId, mask.slot);
    if (reference?.hidden) continue;
    const sourceTable = COMMUNITY_SOURCES[mask.scope];
    if (reference || sourceTable && tableExists(db, sourceTable) && db.prepare(`SELECT 1 FROM ${sourceTable} WHERE id=?`).get(mask.sourceId)) count++;
  }
  return count;
}

function replaySignatureMasks(db, ledger, lifecycle) {
  if (!ledger.hiddenReferences?.length) return 0;
  const identities = new CommunityIdentityStore(db, {
    resolveAccountId: (name, options) => lifecycle.resolve(name, options),
    publicIdentity: (id, options) => lifecycle.publicIdentity(id, options),
  });
  const lookup = db.prepare('SELECT owner_account_id,hidden FROM community_identity_references WHERE scope=? AND source_id=? AND slot=?');
  const hide = db.prepare('UPDATE community_identity_references SET hidden=1 WHERE scope=? AND source_id=? AND slot=? AND hidden=0');
  const bindDeletedOrigin = db.prepare(`UPDATE community_identity_references SET hidden=1,
    origin_account_id=COALESCE(origin_account_id,?),owner_account_id=COALESCE(owner_account_id,?)
    WHERE scope=? AND source_id=? AND slot=? AND owner_account_id IS NULL`);
  let changed = 0;
  for (const mask of ledger.hiddenReferences) {
    const reference = lookup.get(mask.scope, mask.sourceId, mask.slot);
    if (reference?.hidden) continue;
    if (reference?.owner_account_id) {
      changed += Number(hide.run(mask.scope, mask.sourceId, mask.slot).changes);
      continue;
    }
    const sourceTable = COMMUNITY_SOURCES[mask.scope];
    if (!sourceTable || !tableExists(db, sourceTable)) continue;
    const source = db.prepare(`SELECT author_name,created_at FROM ${sourceTable} WHERE id=?`).get(mask.sourceId);
    if (!source) continue;
    // Older backups may predate the authorship index. Rebuild only its deleted
    // original identity; the latest owner's editing rights are never copied.
    const origin = mask.deletedOriginAccountId;
    if (!origin || !db.prepare("SELECT 1 FROM accounts WHERE id=? AND status='deleted'").get(origin)) throw new Error('无法为隐藏署名重建已注销原身份');
    if (!reference) identities.bind(mask.scope, mask.sourceId, mask.slot, source.author_name, { accountId: origin, at: source.created_at });
    if (reference) changed += Number(bindDeletedOrigin.run(origin, origin, mask.scope, mask.sourceId, mask.slot).changes);
    else changed += Number(hide.run(mask.scope, mask.sourceId, mask.slot).changes);
  }
  return changed;
}

function sessionsToRevoke(db, ledger) {
  if (!tableExists(db, 'sessions')) return [];
  const ids = new Set(ledger.accounts.map(account => account.id));
  const names = new Set([...ledger.accounts.map(account => account.publicName), ...ledger.leases.map(lease => lease.name)]);
  const tokens = [];
  for (const row of db.prepare('SELECT token,state FROM sessions').all()) {
    let actor;
    try { actor = JSON.parse(row.state); } catch { throw new Error('恢复副本含损坏的房间会话'); }
    if (ids.has(actor?.accountId) || (!actor?.accountId && typeof actor?.name === 'string' && names.has(actor.name.normalize('NFC')))) tokens.push(row.token);
  }
  return tokens;
}

export function planAccountDeletionReplay(db, ledger) {
  const accountColumns = columns(db, 'accounts');
  const lookup = accountColumns.has('id') ? db.prepare(`SELECT id,${accountColumns.has('status') ? 'status' : "'active' AS status"} FROM accounts WHERE id=?`) : null;
  let newTombstones = 0, accountsToDisable = 0;
  for (const account of ledger.accounts) {
    const previous = lookup?.get(account.id);
    if (!previous) newTombstones++;
    else if (previous.status !== 'deleted') accountsToDisable++;
  }
  return {
    deletedAccounts: ledger.accounts.length, nameLeases: ledger.leases.length,
    hiddenSignatures: ledger.hiddenReferences?.length ?? 0, signatureReferencesToHide: signatureReferencesToHide(db, ledger),
    newTombstones, accountsToDisable, roomSessionsToRevoke: sessionsToRevoke(db, ledger).length,
    schemaMigrationRequired: !['status', 'public_name', 'deleted_at', 'hide_signature', 'identity_revision'].every(name => accountColumns.has(name))
      || !tableExists(db, 'account_name_history') || !tableExists(db, 'account_deletion_jobs')
      || Boolean(ledger.hiddenReferences?.length && !columns(db, 'community_identity_references').has('hidden')),
  };
}

/** The CLI snapshots before calling this mutator. Normal AccountStore startup
 * upgrades old account schemas; room and discussion source records are kept. */
export function applyAccountDeletionReplay(db, ledger) {
  const plan = planAccountDeletionReplay(db, ledger);
  const accounts = new AccountStore(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const tokens = sessionsToRevoke(db, ledger);
    const removeSession = tokens.length ? db.prepare('DELETE FROM sessions WHERE token=?') : null;
    for (const token of tokens) removeSession.run(token);
    const lookup = db.prepare('SELECT * FROM accounts WHERE id=?');
    const insert = db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,created_at,updated_at,status)
      VALUES(?,?,'deleted','deleted',?,?,'deleted')`);
    const restorePublic = db.prepare(`UPDATE accounts SET public_name=?,hide_signature=?,deleted_at=?,updated_at=?,identity_revision=? WHERE id=?`);
    const replaceLeases = db.prepare('DELETE FROM account_name_history WHERE account_id=?');
    const leaseInsert = db.prepare(`INSERT INTO account_name_history(account_id,name,claimed_at,released_at,release_reason) VALUES(?,?,?,?,?)`);
    const queue = db.prepare(`INSERT INTO account_deletion_jobs(account_id,created_at) VALUES(?,?)
      ON CONFLICT(account_id) DO UPDATE SET completed_at=NULL,last_error=NULL`);
    for (const account of ledger.accounts) {
      let previous = lookup.get(account.id);
      if (!previous) {
        insert.run(account.id, '!deleted:' + account.id, account.createdAt, account.deletedAt);
        previous = lookup.get(account.id);
      }
      accounts.lifecycle.tombstone(previous, account.hideSignature || Boolean(previous.hide_signature), account.deletedAt);
      restorePublic.run(account.publicName, Number(account.hideSignature || Boolean(previous.hide_signature)), account.deletedAt,
        account.deletedAt, Math.max(previous.identity_revision, account.identityRevision), account.id);
      replaceLeases.run(account.id);
      queue.run(account.id, account.deletedAt);
    }
    for (const lease of ledger.leases) leaseInsert.run(lease.accountId, lease.name, lease.claimedAt, lease.releasedAt, lease.reason);
    const signatureReferencesHidden = replaySignatureMasks(db, ledger, accounts.lifecycle);
    db.exec('COMMIT');
    return { ...plan, purgeJobsQueued: ledger.accounts.length, signatureReferencesHidden };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function optionsOf(argv) {
  const args = migrationArguments(argv), options = { apply: false };
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--apply') { options.apply = true; continue; }
    const key = { '--source': 'source', '--db': 'db' }[flag];
    if (!key || options[key] || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error(USAGE);
    options[key] = resolve(args[++index]);
  }
  if (!options.source || !options.db) throw new Error(USAGE);
  return options;
}

export async function runAccountDeletionReplay(argv) {
  const options = optionsOf(argv);
  const [sourcePath, targetPath, sourceStat, targetStat] = await Promise.all([
    realpath(options.source), realpath(options.db), stat(options.source), stat(options.db),
  ]);
  if (!sourceStat.isFile() || !targetStat.isFile()) throw new Error('来源与恢复副本须为已有 SQLite 文件');
  const samePath = process.platform === 'win32' ? sourcePath.toLowerCase() === targetPath.toLowerCase() : sourcePath === targetPath;
  if (samePath || sourceStat.ino && sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino) throw new Error('来源与恢复副本不得是同一个文件');
  let ledger;
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try { ledger = readAccountDeletionLedger(source); } finally { source.close(); }
  const preview = new DatabaseSync(targetPath, { readOnly: true });
  let plan;
  try {
    plan = planAccountDeletionReplay(preview, ledger);
  } finally { preview.close(); }
  if (!options.apply) return { dryRun: true, ...plan };
  const backupDirectory = join(dirname(targetPath), 'backups', `account-deletions-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') execFileSync('icacls', [backupDirectory, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { windowsHide: true, stdio: 'pipe' });
  const snapshot = new DatabaseSync(targetPath, { readOnly: true });
  // Same snapshot strategy as backup-core: a consistent copy includes committed
  // WAL, creates a new file and never checkpoints or writes the restore input.
  try { snapshot.prepare('VACUUM INTO ?').run(join(backupDirectory, basename(targetPath))); } finally { snapshot.close(); }
  const target = new DatabaseSync(targetPath);
  try {
    target.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const result = applyAccountDeletionReplay(target, ledger);
    const report = { dryRun: false, ...result, backupDirectory };
    await writeFile(join(backupDirectory, 'replay-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    return report;
  } finally { target.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runAccountDeletionReplay(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
