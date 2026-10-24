#!/usr/bin/env node
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { createConnection } from 'node:net';
import { planXhfDp6FlamingoRepair, applyXhfDp6FlamingoRepair, XHFDP6_FLAMINGO_REPAIR } from '../lib/migrations/xhfdp6-flamingo.mjs';

const usage = 'node scripts/repair-xhfdp6-flamingo.mjs --db <SQLite> [--port 4173] [--dry-run | --apply]';
async function portIsOpen(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error));
    socket.setTimeout(1500, () => socket.destroy(new Error('无法确认赛事服务已关闭')));
  });
}

export async function runFlamingoRepair(argv) {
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
  if (apply && await portIsOpen(port)) throw new Error(`端口 ${port} 仍在运行，请先关闭赛事服务，避免内存旧数据覆盖修复结果`);
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const hasRepairs = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='room_data_repairs'").get();
    const previous = hasRepairs && db.prepare('SELECT report FROM room_data_repairs WHERE id=?').get(XHFDP6_FLAMINGO_REPAIR);
    if (previous) return { dryRun: !apply, applied: false, ...JSON.parse(previous.report) };
    const row = db.prepare("SELECT state FROM rooms WHERE json_extract(state,'$.joinCode')=?").get('XHFDP6');
    if (!row) throw new Error('未找到 XHFDP6');
    const { report } = planXhfDp6FlamingoRepair(JSON.parse(row.state));
    if (!apply) return { dryRun: true, ...report };
    const backupDirectory = join(dirname(dbPath), 'backups', `xhfdp6-flamingo-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    await backup(db, join(backupDirectory, basename(dbPath)));
    // Recheck after the backup, which yields while SQLite copies the database.
    if (await portIsOpen(port)) throw new Error('赛事服务已重新启动，修复已取消');
    const result = { dryRun: false, backupDirectory, ...applyXhfDp6FlamingoRepair(db) };
    await writeFile(join(backupDirectory, 'repair-report.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
    return result;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runFlamingoRepair(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
