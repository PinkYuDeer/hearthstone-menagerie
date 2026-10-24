#!/usr/bin/env node
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { recoverScoredDisbandedRoom, recoverScoredDisbandedMatches, SCORED_DISBANDED_RECOVERY } from '../lib/migrations/scored-disbanded-matches.mjs';

const usage = 'node scripts/recover-scored-disbanded-matches.mjs --db <SQLite> [--port 4173] [--dry-run | --apply]';
export async function runScoredMatchRecovery(argv) {
  argv = migrationArguments(argv);
  let dbPath, apply = false, port = 4173;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply') apply = true;
    else if (flag === '--db' && argv[index + 1]) dbPath = resolve(argv[++index]);
    else if (flag === '--port' && argv[index + 1]) port = Number(argv[++index]);
    else throw new Error(usage);
  }
  if (!dbPath || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(usage);
  if (!(await stat(dbPath)).isFile()) throw new Error('须指定已有数据库');
  if (apply) {
    const listening = await new Promise((resolve, reject) => {
      const socket = createConnection({ host: '127.0.0.1', port });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error));
      socket.setTimeout(1500, () => socket.destroy(new Error('无法确认赛事服务已关闭')));
    });
    if (listening) throw new Error(`端口 ${port} 仍在运行，请先关闭赛事服务，避免内存旧数据覆盖恢复结果`);
  }
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    const alreadyApplied = tables.has('room_history_migrations') && Boolean(db.prepare('SELECT 1 FROM room_history_migrations WHERE id=?').get(SCORED_DISBANDED_RECOVERY));
    const candidates = alreadyApplied || !tables.has('account_match_history') ? [] : db.prepare('SELECT room_id,state FROM account_match_history').all()
      .filter(row => !tables.has('rooms') || !db.prepare('SELECT 1 FROM rooms WHERE id=?').get(row.room_id))
      .flatMap(row => {
        const room = recoverScoredDisbandedRoom(JSON.parse(row.state));
        return room ? [{ id: room.id, joinCode: room.joinCode, confirmedRounds: room.rounds.length }] : [];
      });
    const report = { dryRun: !apply, alreadyApplied: Boolean(alreadyApplied), matches: candidates };
    if (!apply || alreadyApplied) return report;
    const backupDirectory = join(dirname(dbPath), 'backups', `scored-disbanded-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    await backup(db, join(backupDirectory, basename(dbPath)));
    const result = recoverScoredDisbandedMatches(db);
    report.restoredCount = result.restored.length;
    report.backupDirectory = backupDirectory;
    await writeFile(join(backupDirectory, 'recovery-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    return report;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runScoredMatchRecovery(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
