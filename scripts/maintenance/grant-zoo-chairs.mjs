#!/usr/bin/env node
import { mkdir, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { NotificationStore } from '#server/community/notifications.mjs';
import { migrationArguments } from '#server/http/migration-arguments.mjs';
import { ZOO_CHAIR_ACHIEVEMENTS, ZOO_CHAIR_RECIPIENTS, grantZooChairAchievements, zooChairRecipientAccountId } from '#server/achievements/zoo-chair-achievements.mjs';

const USAGE = 'node scripts/maintenance/grant-zoo-chairs.mjs --db <已有 SQLite 文件> [--dry-run | --apply]';
function optionsOf(argv) {
  argv = migrationArguments(argv);
  const options = { apply: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply' && !options.apply) { options.apply = true; continue; }
    const value = argv[++index];
    if (flag !== '--db' || options.dbPath || !value?.trim() || value.startsWith('--')) throw new Error(USAGE);
    options.dbPath = resolve(value.trim());
  }
  if (!options.dbPath) throw new Error(USAGE);
  return options;
}

function preview(db) {
  const accountById = db.prepare(`SELECT id,redeemed_invite_id,
    (SELECT earned_at FROM account_achievements WHERE account_id = accounts.id AND tier = 'zoo_chair') AS earned_at
    FROM accounts WHERE id=?`);
  const hasNotifications = Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'account_notifications'").get());
  const notification = hasNotifications ? db.prepare("SELECT 1 FROM account_notifications WHERE account_id = ? AND event_key = 'achievement:zoo_chair:history'") : null;
  return ZOO_CHAIR_RECIPIENTS.map(name => {
    const accountId = zooChairRecipientAccountId(db, name);
    const account = accountId ? accountById.get(accountId) : null;
    return { name, accountId: account?.id ?? null, registered: Boolean(account?.redeemed_invite_id),
      earnedAt: account?.earned_at ?? null, willGrant: Boolean(account && !account.earned_at),
      willNotify: Boolean(account?.redeemed_invite_id && !notification?.get(account.id)) };
  });
}

export async function runZooChairGrants(argv, { print = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n') } = {}) {
  const options = optionsOf(argv);
  if (!(await stat(options.dbPath)).isFile()) throw new Error('须指定已有数据库');
  // Preview and backup use a read-only connection; AccountStore construction
  // would run unrelated account migrations and must never be used by this tool.
  let db = new DatabaseSync(options.dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const recipients = preview(db);
    const report = { dryRun: !options.apply, achievement: ZOO_CHAIR_ACHIEVEMENTS.zoo_chair,
      plannedAwards: recipients.filter(item => item.willGrant).length,
      plannedNotifications: recipients.filter(item => item.willNotify).length, recipients };
    if (options.apply) {
      // NotificationStore's constructor can only find existing schema here;
      // applying this honor never creates tables, indexes or account records.
      for (const [type, name] of [['table', 'account_notifications'], ['index', 'account_notifications_account_idx'], ['index', 'account_notifications_unread_idx']]) {
        if (!db.prepare('SELECT 1 FROM sqlite_schema WHERE type = ? AND name = ?').get(type, name)) {
          throw new Error('数据库尚未完成标准通知初始化，请先启动网站再发放议长荣誉');
        }
      }
      const directory = join(dirname(options.dbPath), 'backups', `zoo-chairs-${randomUUID()}`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (process.platform === 'win32') execFileSync('icacls', [directory, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { windowsHide: true, stdio: 'pipe' });
      await backup(db, join(directory, 'before.sqlite'));
      report.backupDirectory = directory;
      db.close();
      db = null;
      db = new DatabaseSync(options.dbPath);
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
      const notifications = new NotificationStore(db);
      let notificationsCreated = 0;
      const added = grantZooChairAchievements(db, { onAchievement: ({ accountId, name, achievement, eventKey, dedupePrefix }) => {
        if (notifications.create({ recipientAccountId: accountId, recipientName: name, kind: 'system', title: `获得成就 · ${achievement.title}`,
          body: achievement.description, url: '/profile#achievements', eventKey, dedupePrefix })) notificationsCreated++;
      } });
      report.awardsAdded = added.length;
      report.notificationsCreated = notificationsCreated;
    }
    print(report);
    return report;
  } finally { db?.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await runZooChairGrants(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${error?.message || '发放议长荣誉失败'}\n`); process.exitCode = 1; }
}
