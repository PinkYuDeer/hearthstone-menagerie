#!/usr/bin/env node
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { applyTargetedDisbandedMatchRestore, planTargetedDisbandedMatchRestore } from '../lib/migrations/targeted-disbanded-match.mjs';

const usage = 'node scripts/restore-targeted-disbanded-match.mjs --db <SQLite> --room-id <id> [--port 4173] [--dry-run | --apply]';

async function portIsOpen(port) {
  return new Promise((resolvePort, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolvePort(true); });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolvePort(false) : reject(error));
    socket.setTimeout(1500, () => socket.destroy(new Error('无法确认赛事服务已关闭')));
  });
}

export async function runTargetedDisbandedMatchRestore(argv) {
  argv = migrationArguments(argv);
  let dbPath, roomId, apply = false, port = 4173;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply') apply = true;
    else if (flag === '--db' && argv[index + 1]) dbPath = resolve(argv[++index]);
    else if (flag === '--room-id' && argv[index + 1]) roomId = argv[++index];
    else if (flag === '--port' && argv[index + 1]) port = Number(argv[++index]);
    else throw new Error(usage);
  }
  if (!dbPath || !roomId || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(usage);
  if (!(await stat(dbPath)).isFile()) throw new Error('须指定已有数据库');
  if (apply && await portIsOpen(port)) throw new Error(`端口 ${port} 仍在运行，请先关闭赛事服务，避免内存旧数据覆盖恢复结果`);
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const plan = planTargetedDisbandedMatchRestore(db, roomId);
    if (!apply || plan.alreadyRestored) return { dryRun: !apply, ...plan };
    const backupDirectory = join(dirname(dbPath), 'backups', `targeted-disbanded-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    await backup(db, join(backupDirectory, basename(dbPath)));
    if (await portIsOpen(port)) throw new Error('赛事服务已重新启动，恢复已取消');
    const result = applyTargetedDisbandedMatchRestore(db, roomId);
    const report = { dryRun: false, ...plan, backupDirectory, applied: result.applied };
    await writeFile(join(backupDirectory, 'restore-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    return report;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runTargetedDisbandedMatchRestore(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
