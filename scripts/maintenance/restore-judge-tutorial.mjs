#!/usr/bin/env node
// Trusted operator recovery for old tutorial passes that were only held in RAM.
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { migrationArguments } from "#server/http/migration-arguments.mjs";
import { AccountStore } from "#server/accounts/accounts.mjs";
import { accountPlayerRounds } from "#server/accounts/account-stats.mjs";

const USAGE = 'node scripts/restore-judge-tutorial.mjs --db <已有 SQLite 文件> --name <完整战网ID> --reason <核实依据> [--dry-run | --apply]';
function optionsOf(argv) {
  argv = migrationArguments(argv);
  const options = { apply: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply' && !options.apply) { options.apply = true; continue; }
    const key = { '--db': 'dbPath', '--name': 'name', '--reason': 'reason' }[flag];
    const value = argv[++index];
    if (!key || options[key] || !value?.trim() || value.startsWith('--')) throw new Error(USAGE);
    options[key] = value.trim();
  }
  if (!options.dbPath || !options.name || !options.reason) throw new Error(USAGE);
  options.dbPath = resolve(options.dbPath);
  return options;
}

export async function restoreJudgeTutorial(argv, { print = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n') } = {}) {
  const options = optionsOf(argv);
  if (!(await stat(options.dbPath)).isFile()) throw new Error('须指定已有数据库');
  const db = new DatabaseSync(options.dbPath, { readOnly: !options.apply });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const account = db.prepare('SELECT id,name,redeemed_invite_id FROM accounts WHERE name = ?').get(options.name);
    if (!account) throw new Error('未找到该完整战网 ID 的账户');
    if (!account.redeemed_invite_id) throw new Error('该账户尚未完成邀请认证');
    const rooms = {};
    for (const [table, key] of [['account_match_history', 'room_id'], ['rooms', 'id']]) {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) continue;
      for (const row of db.prepare(`SELECT ${key},state FROM ${table}`).all()) rooms[row[key]] = JSON.parse(row.state);
    }
    const completedPlayerRounds = accountPlayerRounds({ rooms }, account.name);
    const certified = Boolean(db.prepare("SELECT 1 FROM account_achievements WHERE account_id=? AND tier='judge_tutorial'").get(account.id));
    const report = { dryRun: !options.apply, accountId: account.id, name: account.name, reason: options.reason,
      completedPlayerRounds, requiredPlayerRounds: 3, canJudge: certified || completedPlayerRounds >= 3 };
    if (options.apply) {
      // Only account records change; room state and live sessions are untouched.
      const directory = join(dirname(options.dbPath), 'backups', `judge-tutorial-${randomUUID()}`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (process.platform === 'win32') execFileSync('icacls', [directory, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { windowsHide: true, stdio: 'pipe' });
      await backup(db, join(directory, 'before.sqlite'));
      const accounts = new AccountStore(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        accounts.recordTutorialCompletion(account.id, 'judge');
        accounts.reconcileJudgeCertification(account.id, completedPlayerRounds);
        report.canJudge = accounts.profile(account.id).canJudge;
        report.backupDirectory = directory;
        await writeFile(join(directory, 'recovery.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
    print(report);
    return report;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await restoreJudgeTutorial(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${error?.message || '恢复教程记录失败'}\n`); process.exitCode = 1; }
}
