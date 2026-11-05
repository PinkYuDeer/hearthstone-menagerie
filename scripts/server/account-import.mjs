import * as layout from '#server/paths.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanBattleTag } from "#server/accounts/battletag.mjs";

const ROOT = layout.repositoryRoot;
const VERIFIER = /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/;
const ACCOUNT_COLUMNS = ['id', 'name', 'password_hash', 'management_password_hash', 'password_setup_required',
  'invite_tier', 'issued_count', 'redeemed_invite_id', 'is_legacy', 'created_at', 'updated_at',
  'privacy_hide_stats', 'privacy_hide_achievements', 'privacy_hide_god_bureau'];
const INVITE_COLUMNS = ['id', 'code', 'code_digest', 'tier', 'issuer_id', 'expires_at', 'created_at', 'redeemed_by', 'redeemed_at', 'revoked_at', 'grant_tier'];
const fail = code => { throw Object.assign(new Error(code), { code }); };

function existingDatabase(file) {
  if (typeof file !== 'string' || !file) fail('DATABASE_PATH_REQUIRED');
  const absolute = resolve(file);
  for (let current = absolute;; current = dirname(current)) {
    if (lstatSync(current).isSymbolicLink()) fail('DATABASE_LINK_NOT_ALLOWED');
    if (dirname(current) === current) break;
  }
  if (!statSync(absolute).isFile()) fail('DATABASE_FILE_REQUIRED');
  return realpathSync(absolute);
}

function schema(db, table, required) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (required.some(name => !columns.some(column => column.name === name))) fail('ACCOUNT_SCHEMA_UNSUPPORTED');
  if (columns.some(column => !required.includes(column.name) && column.notnull && column.dflt_value === null && !column.pk))
    fail('ACCOUNT_SCHEMA_UNSUPPORTED');
}

function normalizedName(value) {
  try { return cleanBattleTag(value).normalize('NFC'); } catch { return null; }
}

// Sensitive rows stay inside this module. Only aggregate counts leave the plan.
function plan(source, target, mode) {
  const rows = source.prepare('SELECT id,name,password_hash,password_setup_required,redeemed_invite_id FROM accounts').all();
  const existing = target.prepare('SELECT id,name,password_hash,password_setup_required,redeemed_invite_id FROM accounts').all();
  const byId = new Map(existing.map(row => [row.id, row]));
  const byName = new Map();
  for (const row of existing) {
    const name = normalizedName(row.name);
    if (name !== null) byName.set(name, [...(byName.get(name) ?? []), row]);
  }
  const report = { mode, sourceAccounts: rows.length, targetAccounts: existing.length, eligibleAccounts: 0,
    skipped: { passwordSetupRequired: 0, invitationUnbound: 0, unsupportedVerifier: 0, invalidIdentity: 0 },
    alreadyPresent: 0, plannedImports: 0, imported: 0,
    conflicts: { sourceIdentity: 0, accountId: 0, accountName: 0, passwordChanged: 0, accountState: 0 }, canApply: true, applied: false };
  const imports = [], sourceIds = new Set(), sourceNames = new Set();
  for (const row of rows) {
    if (row.password_setup_required !== 0) { report.skipped.passwordSetupRequired++; continue; }
    if (!row.redeemed_invite_id) { report.skipped.invitationUnbound++; continue; }
    if (!VERIFIER.test(row.password_hash)) { report.skipped.unsupportedVerifier++; continue; }
    const name = normalizedName(row.name);
    if (!name || name !== row.name || typeof row.id !== 'string' || !row.id || row.id.length > 128 || /[\p{Cc}\p{Cf}]/u.test(row.id)) {
      report.skipped.invalidIdentity++; continue;
    }
    report.eligibleAccounts++;
    if (sourceIds.has(row.id) || sourceNames.has(name)) { report.conflicts.sourceIdentity++; continue; }
    sourceIds.add(row.id); sourceNames.add(name);
    const sameId = byId.get(row.id), sameName = byName.get(name) ?? [];
    if (sameId && sameId.name !== name) { report.conflicts.accountId++; continue; }
    if (sameName.some(account => account.id !== row.id)) { report.conflicts.accountName++; continue; }
    if (sameId) {
      if (sameId.password_hash !== row.password_hash) report.conflicts.passwordChanged++;
      else if (sameId.password_setup_required !== 0 || !sameId.redeemed_invite_id) report.conflicts.accountState++;
      else report.alreadyPresent++;
      continue;
    }
    imports.push(row);
  }
  report.plannedImports = imports.length;
  report.canApply = Object.values(report.conflicts).every(value => value === 0)
    && report.skipped.invalidIdentity === 0 && report.skipped.unsupportedVerifier === 0;
  return { report, imports };
}

function managementVerifier() {
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(randomBytes(32), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${key.toString('hex')}`;
}

/** Imports login compatibility only; never constructs AccountStore on the source. */
export function importAccounts({ sourceFile, targetFile = layout.dataPath("formal-beta/rooms.json.sqlite"), apply = false,
  now = () => Date.now() } = {}) {
  if (typeof apply !== 'boolean') fail('APPLY_FLAG_INVALID');
  const sourcePath = existingDatabase(sourceFile), targetPath = existingDatabase(targetFile);
  const sourceStat = statSync(sourcePath), targetStat = statSync(targetPath);
  if (sourcePath.toLowerCase() === targetPath.toLowerCase()
      || sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino) fail('SOURCE_TARGET_MUST_DIFFER');
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let target;
  try {
    source.exec('PRAGMA query_only=ON; BEGIN');
    target = new DatabaseSync(targetPath, { readOnly: !apply });
    target.exec('PRAGMA busy_timeout=5000');
    schema(source, 'accounts', ACCOUNT_COLUMNS);
    schema(target, 'accounts', ACCOUNT_COLUMNS);
    schema(target, 'account_invites', INVITE_COLUMNS);
    if (!apply) return plan(source, target, 'dry-run').report;
    target.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    try {
      // Recheck under the target write lock; no dry-run plan can overwrite a
      // registration or password change that happened after the preview.
      const { report, imports } = plan(source, target, 'apply');
      if (!report.canApply) { target.exec('ROLLBACK'); return report; }
      const stamp = new Date(now()).toISOString();
      const insertAccount = target.prepare(`INSERT INTO accounts
        (id,name,password_hash,management_password_hash,password_setup_required,invite_tier,issued_count,
          redeemed_invite_id,is_legacy,privacy_hide_stats,privacy_hide_achievements,privacy_hide_god_bureau,created_at,updated_at)
        VALUES(?,?,?,?,0,'ordinary',0,?,0,1,1,1,?,?)`);
      const insertEnrollment = target.prepare(`INSERT INTO account_invites
        (id,code,code_digest,tier,issuer_id,expires_at,created_at,redeemed_by,redeemed_at,revoked_at,grant_tier)
        VALUES(?,?,?,'ordinary',NULL,?,?,?,?,?,NULL)`);
      for (const account of imports) {
        const invitationId = randomUUID(), code = randomBytes(32).toString('hex').toUpperCase();
        insertAccount.run(account.id, account.name, account.password_hash, managementVerifier(), invitationId, stamp, stamp);
        // AccountStore.login requires a redeemed invitation. This beta-only
        // closed enrollment preserves that invariant without copying a usable
        // main-site invitation, recovery code, issuer or permission grant.
        insertEnrollment.run(invitationId, code, createHash('sha256').update(code).digest('hex'), stamp, stamp, account.id, stamp, stamp);
      }
      target.exec('COMMIT');
      return { ...report, imported: imports.length, applied: true };
    } catch {
      try { target.exec('ROLLBACK'); } catch { /* Preserve the safe public failure. */ }
      fail('ACCOUNT_IMPORT_ROLLED_BACK');
    }
  } finally {
    target?.close();
    source.close();
  }
}

export function parseImportArguments(args) {
  const options = {}, flags = new Set();
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (['--apply', '--dry-run'].includes(key)) {
      if (flags.size) fail('IMPORT_ARGUMENT_INVALID');
      flags.add(key); options.apply = key === '--apply'; continue;
    }
    const field = { '--source': 'sourceFile', '--target': 'targetFile' }[key];
    if (!field || options[field] !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) fail('IMPORT_ARGUMENT_INVALID');
    options[field] = args[++index];
  }
  if (!options.sourceFile) fail('DATABASE_PATH_REQUIRED');
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = importAccounts(parseImportArguments(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
    if (!report.canApply) process.exitCode = 2;
  } catch (error) {
    console.error('FORMAL_ACCOUNT_IMPORT_FAILED ' + (['DATABASE_PATH_REQUIRED', 'DATABASE_LINK_NOT_ALLOWED', 'DATABASE_FILE_REQUIRED',
      'ACCOUNT_SCHEMA_UNSUPPORTED', 'SOURCE_TARGET_MUST_DIFFER', 'IMPORT_ARGUMENT_INVALID', 'APPLY_FLAG_INVALID',
      'ACCOUNT_IMPORT_ROLLED_BACK'].includes(error.code) ? error.code : 'DATABASE_UNAVAILABLE'));
    process.exitCode = 1;
  }
}
