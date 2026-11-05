import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { lstatSync, realpathSync, statSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanBattleTag } from "#server/accounts/battletag.mjs";
import { workPath } from "#scripts/maintenance/work-root.mjs";

const VERIFIER = /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/;
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const fail = code => { throw Object.assign(new Error(code), { code }); };
const hash = value => createHash('sha256').update(value).digest('hex');

function databasePath(file) {
  if (typeof file !== 'string' || !file) fail('DATABASE_PATH_REQUIRED');
  const absolute = resolve(file);
  for (let path = absolute;; path = dirname(path)) {
    if (lstatSync(path).isSymbolicLink()) fail('DATABASE_LINK_NOT_ALLOWED');
    if (dirname(path) === path) break;
  }
  if (!statSync(absolute).isFile()) fail('DATABASE_FILE_REQUIRED');
  return realpathSync(absolute);
}

function columns(db, table) { return db.prepare(`PRAGMA table_info(${quote(table)})`).all().map(row => row.name); }
function checkSchema(db) {
  for (const [table, required] of Object.entries({
    accounts: ['id', 'name', 'password_hash', 'management_password_hash', 'password_setup_required', 'redeemed_invite_id'],
    account_invites: ['id', 'code', 'code_digest', 'tier', 'redeemed_by', 'revoked_at'],
    account_achievements: ['account_id', 'tier', 'earned_at'],
    account_tutorial_completions: ['account_id', 'mode', 'completed_at', 'completed_version'],
  })) if (required.some(column => !columns(db, table).includes(column))) fail('ACCOUNT_SCHEMA_UNSUPPORTED');
}

export function databaseFingerprints(db) {
  const output = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()) {
    const rows = [];
    for (const row of db.prepare(`SELECT * FROM ${quote(name)}`).iterate()) {
      rows.push(hash(JSON.stringify(row, (_, value) => typeof value === 'bigint' ? String(value)
        : value instanceof Uint8Array ? { blob: Buffer.from(value).toString('hex') } : value)));
    }
    output[name] = { rows: rows.length, sha256: hash(rows.sort().join('\n')) };
  }
  output.$schema = hash(JSON.stringify(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all()));
  return output;
}

function checkDatabase(db) {
  if (db.prepare('PRAGMA quick_check').all().some(row => row.quick_check !== 'ok')
    || db.prepare('PRAGMA foreign_key_check').all().length) fail('DATABASE_INTEGRITY_FAILED');
}

function normalizedName(value) {
  try { const name = cleanBattleTag(value).normalize('NFC'); return name === value ? name : null; }
  catch { return null; }
}

function plan(source, target) {
  const rows = source.prepare('SELECT * FROM accounts').all(), existing = target.prepare('SELECT * FROM accounts').all();
  const byId = new Map(existing.map(row => [row.id, row])), byName = new Map();
  for (const row of existing) {
    const key = normalizedName(row.name);
    if (key) byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  const report = { sourceAccounts: rows.length, targetAccounts: existing.length, eligibleAccounts: 0,
    skipped: { deleted: 0, passwordSetupRequired: 0, invitationUnbound: 0 },
    alreadyPresent: 0, matchedByName: 0, plannedImports: 0, imported: 0,
    sourceJudgeAchievements: 0, plannedJudgeAchievements: 0, plannedJudgeCompletions: 0,
    judgeAchievements: 0, judgeCompletions: 0, conflicts: 0, canApply: true, applied: false };
  const imports = [], achievements = [], completions = [], names = new Set(), ids = new Set();
  for (const row of rows) {
    if (row.status && row.status !== 'active') { report.skipped.deleted++; continue; }
    if (row.password_setup_required !== 0) { report.skipped.passwordSetupRequired++; continue; }
    if (!row.redeemed_invite_id) { report.skipped.invitationUnbound++; continue; }
    const name = normalizedName(row.name);
    if (!name || !VERIFIER.test(row.password_hash) || typeof row.id !== 'string' || !row.id
      || row.id.length > 128 || /[\p{Cc}\p{Cf}]/u.test(row.id) || names.has(name) || ids.has(row.id)) {
      report.conflicts++; continue;
    }
    names.add(name); ids.add(row.id); report.eligibleAccounts++;
    const sameId = byId.get(row.id), sameName = byName.get(name) ?? [];
    if ((sameId && sameId.name !== name) || sameName.length > 1
      || (sameId && sameName.some(account => account.id !== sameId.id))) { report.conflicts++; continue; }
    const match = sameId ?? sameName[0];
    if (match && (match.status && match.status !== 'active' || match.password_setup_required !== 0
      || !match.redeemed_invite_id || !VERIFIER.test(match.password_hash))) { report.conflicts++; continue; }
    const accountId = match?.id ?? row.id;
    if (match) { report.alreadyPresent++; if (!sameId) report.matchedByName++; }
    else imports.push(row);
    const certification = source.prepare("SELECT earned_at FROM account_achievements WHERE account_id=? AND tier='judge_tutorial'").get(row.id);
    if (!certification) continue;
    report.sourceJudgeAchievements++;
    if (!Number.isFinite(Date.parse(certification.earned_at))) { report.conflicts++; continue; }
    if (!target.prepare("SELECT 1 FROM account_achievements WHERE account_id=? AND tier='judge_tutorial'").get(accountId))
      achievements.push({ accountId, earnedAt: certification.earned_at });
    const completion = source.prepare("SELECT completed_at,completed_version FROM account_tutorial_completions WHERE account_id=? AND mode='judge'").get(row.id)
      ?? { completed_at: certification.earned_at, completed_version: 1 };
    if (!Number.isSafeInteger(completion.completed_version) || completion.completed_version < 1
      || !Number.isFinite(Date.parse(completion.completed_at))) { report.conflicts++; continue; }
    const current = target.prepare("SELECT completed_version FROM account_tutorial_completions WHERE account_id=? AND mode='judge'").get(accountId);
    if (!current || completion.completed_version > current.completed_version) completions.push({ accountId, ...completion });
  }
  report.plannedImports = imports.length;
  report.plannedJudgeAchievements = achievements.length;
  report.plannedJudgeCompletions = completions.length;
  report.canApply = report.conflicts === 0;
  return { report, imports, achievements, completions };
}

function closedEnrollment(target, account, stamp) {
  const invitationId = randomUUID(), code = randomBytes(32).toString('hex').toUpperCase();
  const salt = randomBytes(16).toString('hex');
  const management = `scrypt$${salt}$${scryptSync(randomBytes(32), salt, 32).toString('hex')}`;
  target.prepare(`INSERT INTO accounts
    (id,name,password_hash,management_password_hash,password_setup_required,invite_tier,issued_count,
    redeemed_invite_id,is_legacy,privacy_hide_stats,privacy_hide_achievements,privacy_hide_god_bureau,created_at,updated_at)
    VALUES(?,?,?,?,0,'ordinary',0,?,0,1,1,1,?,?)`)
    .run(account.id, account.name, account.password_hash, management, invitationId, stamp, stamp);
  target.prepare(`INSERT INTO account_invites
    (id,code,code_digest,tier,issuer_id,expires_at,created_at,redeemed_by,redeemed_at,revoked_at,grant_tier)
    VALUES(?,?,?,'ordinary',NULL,?,?,?,?,?,NULL)`)
    .run(invitationId, code, hash(code), stamp, stamp, account.id, stamp, stamp);
  if (columns(target, 'account_name_history').length) target.prepare(`INSERT INTO account_name_history(account_id,name,claimed_at) VALUES(?,?,?)`)
    .run(account.id, account.name, stamp);
}

/** Add missing registered users and original judge certificates; existing beta credentials stay authoritative. */
export function syncMainAccounts({ sourceFile, targetFile, apply = false,
  backupRoot = workPath('backups', 'main-to-beta-accounts'), now = () => Date.now() } = {}) {
  if (typeof apply !== 'boolean') fail('APPLY_FLAG_INVALID');
  const sourcePath = databasePath(sourceFile), targetPath = databasePath(targetFile);
  const a = statSync(sourcePath), b = statSync(targetPath);
  if (sourcePath.toLowerCase() === targetPath.toLowerCase() || a.dev === b.dev && a.ino === b.ino) fail('SOURCE_TARGET_MUST_DIFFER');
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let target, backupFile;
  try {
    source.exec('PRAGMA query_only=ON; BEGIN');
    target = new DatabaseSync(targetPath, { readOnly: !apply });
    target.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
    checkSchema(source); checkSchema(target); checkDatabase(source); checkDatabase(target);
    const preview = plan(source, target).report;
    if (!apply || !preview.canApply) return { ...preview, mode: apply ? 'apply' : 'dry-run' };
    if (!preview.plannedImports && !preview.plannedJudgeAchievements && !preview.plannedJudgeCompletions)
      return { ...preview, mode: 'apply', applied: true };
    const directory = join(resolve(backupRoot), randomUUID());
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'win32') execFileSync('icacls', [directory, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { stdio: 'pipe', windowsHide: true });
    backupFile = join(directory, 'before.sqlite');
    target.prepare('VACUUM INTO ?').run(backupFile);
    const snapshot = new DatabaseSync(backupFile, { readOnly: true });
    let before;
    try { checkDatabase(snapshot); before = databaseFingerprints(snapshot); } finally { snapshot.close(); }
    target.exec('BEGIN IMMEDIATE');
    try {
      if (JSON.stringify(databaseFingerprints(target)) !== JSON.stringify(before)) fail('TARGET_CHANGED_AFTER_BACKUP');
      const { report, imports, achievements, completions } = plan(source, target);
      if (!report.canApply) fail('ACCOUNT_SYNC_CONFLICT');
      const stamp = new Date(now()).toISOString();
      for (const account of imports) closedEnrollment(target, account, stamp);
      for (const item of achievements) target.prepare("INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,'judge_tutorial',?)")
        .run(item.accountId, item.earnedAt);
      for (const item of completions) target.prepare(`INSERT INTO account_tutorial_completions(account_id,mode,completed_at,completed_version)
        VALUES(?,'judge',?,?) ON CONFLICT(account_id,mode) DO UPDATE SET completed_at=excluded.completed_at,
        completed_version=excluded.completed_version WHERE excluded.completed_version>account_tutorial_completions.completed_version`)
        .run(item.accountId, item.completed_at, item.completed_version);
      checkDatabase(target);
      target.exec('COMMIT');
      return { ...report, mode: 'apply', imported: imports.length, judgeAchievements: achievements.length,
        judgeCompletions: completions.length, applied: true, backupFile };
    } catch (error) {
      target.exec('ROLLBACK');
      if (['TARGET_CHANGED_AFTER_BACKUP', 'ACCOUNT_SYNC_CONFLICT'].includes(error.code)) throw error;
      fail('ACCOUNT_SYNC_ROLLED_BACK');
    }
  } finally { target?.close(); source.close(); }
}

export function parseSyncArguments(args) {
  const options = {}, seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (seen.has(key)) fail('IMPORT_ARGUMENT_INVALID');
    seen.add(key);
    if (['--apply', '--dry-run'].includes(key)) {
      if (Object.hasOwn(options, 'apply')) fail('IMPORT_ARGUMENT_INVALID');
      options.apply = key === '--apply'; continue;
    }
    const field = { '--source': 'sourceFile', '--target': 'targetFile', '--backup-root': 'backupRoot' }[key];
    if (!field || !args[i + 1] || args[i + 1].startsWith('--')) fail('IMPORT_ARGUMENT_INVALID');
    options[field] = args[++i];
  }
  if (!options.sourceFile || !options.targetFile) fail('DATABASE_PATH_REQUIRED');
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = syncMainAccounts(parseSyncArguments(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
    if (!report.canApply) process.exitCode = 2;
  } catch (error) {
    const safe = ['DATABASE_PATH_REQUIRED', 'DATABASE_LINK_NOT_ALLOWED', 'DATABASE_FILE_REQUIRED', 'ACCOUNT_SCHEMA_UNSUPPORTED',
      'SOURCE_TARGET_MUST_DIFFER', 'APPLY_FLAG_INVALID', 'DATABASE_INTEGRITY_FAILED', 'TARGET_CHANGED_AFTER_BACKUP',
      'ACCOUNT_SYNC_CONFLICT', 'ACCOUNT_SYNC_ROLLED_BACK', 'IMPORT_ARGUMENT_INVALID'];
    console.error('ACCOUNT_SYNC_FAILED ' + (safe.includes(error.code) ? error.code : 'DATABASE_UNAVAILABLE'));
    process.exitCode = 1;
  }
}
