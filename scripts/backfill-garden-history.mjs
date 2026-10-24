#!/usr/bin/env node
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gardenRoomSnapshots } from '../lib/garden-analytics.mjs';
import { reconcileGardenHistory } from '../lib/garden-history.mjs';
import { migrationArguments } from '../lib/migration-arguments.mjs';

export async function backfillGardenHistory(argv) {
  argv = migrationArguments(argv);
  let dbPath, apply = false;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--apply') apply = true;
    else if (argv[index] === '--db' && argv[index + 1]) dbPath = resolve(argv[++index]);
    else throw new Error('用法：node scripts/backfill-garden-history.mjs --db <SQLite> [--dry-run | --apply]');
  }
  if (!dbPath || !(await stat(dbPath)).isFile()) throw new Error('请指定现有 SQLite 数据库');
  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    let backupDirectory = null;
    if (apply) {
      backupDirectory = join(dirname(dbPath), 'backups', 'garden-history-' + new Date().toISOString().replace(/[:.]/g, '-'));
      await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
      await backup(db, join(backupDirectory, basename(dbPath)));
    }
    // These tables are independent of live room caches. Append-only inserts
    // may run online; SQLite backup includes committed WAL contents.
    const report = reconcileGardenHistory(db, { rooms: gardenRoomSnapshots(db).rooms, dryRun: !apply });
    if (backupDirectory) await writeFile(join(backupDirectory, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    return { ...report, ...(backupDirectory ? { backupDirectory } : {}) };
  } finally { db.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await backfillGardenHistory(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
