import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isWithin, liveRoot, startupBackupsRoot } from '#server/paths.mjs';

// Call immediately after opening SQLite, before constructors can migrate data.
// VACUUM INTO includes committed WAL rows and never copies an inconsistent file.
export function snapshotBeforeStartup(db, sqliteFile) {
  const directory = isWithin(liveRoot, sqliteFile) ? startupBackupsRoot : join(dirname(sqliteFile), 'backups');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const path = join(directory, `pre-start-${stamp}-${randomUUID()}.sqlite`);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare('VACUUM INTO ?').run(path);
  } catch (error) {
    try { unlinkSync(path); } catch { /* An incomplete snapshot is never retained. */ }
    throw new Error(`启动前数据库快照失败，已停止迁移：${error.message}`, { cause: error });
  }
  const snapshots = readdirSync(directory)
    .filter(name => /^pre-start-\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f\d-]+\.sqlite$/.test(name))
    .sort().reverse();
  // Prune only after a complete new snapshot exists; leave manual backups alone.
  for (const name of snapshots.slice(10)) unlinkSync(join(directory, name));
  return path;
}
