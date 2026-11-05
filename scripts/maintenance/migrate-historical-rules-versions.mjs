#!/usr/bin/env node
import { readFile, writeFile, mkdir, rename, unlink, copyFile, stat } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { DatabaseSync, backup } from 'node:sqlite';
import { migrationArguments } from "#server/http/migration-arguments.mjs";
import { classifyHistoricalState, migrateHistoricalRulesVersions, HISTORICAL_RULES_TIMELINE } from "#server/migrations/historical-rules-versions.mjs";

const USAGE = 'node scripts/migrate-historical-rules-versions.mjs --db <SQLite> [--legacy <rooms.json>] [--port 4173] [--dry-run | --apply]';
function optionsOf(argv) {
  argv = migrationArguments(argv);
  const options = { apply: false, port: 4173 };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply') { options.apply = true; continue; }
    const key = { '--db': 'dbPath', '--legacy': 'legacyPath', '--port': 'port' }[flag];
    if (!key || !argv[index + 1]) throw new Error(USAGE);
    const value = argv[++index];
    options[key] = key === 'port' ? Number(value) : resolve(value);
  }
  if (!options.dbPath || !Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error(USAGE);
  return options;
}
async function assertOffline(port) {
  const listening = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error));
    socket.setTimeout(1500, () => socket.destroy(new Error('无法确认赛事服务已关闭')));
  });
  if (listening) throw new Error(`端口 ${port} 仍在运行，须先关闭服务以避免内存旧数据覆盖迁移`);
}
async function replaceFile(path, text) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally { await unlink(temporary).catch(() => {}); }
}
export async function runHistoricalRulesMigration(argv, { print = value => process.stdout.write(value + '\n') } = {}) {
  const options = optionsOf(argv);
  if (!(await stat(options.dbPath)).isFile()) throw new Error('须指定已有数据库');
  const legacyRaw = options.legacyPath ? await readFile(options.legacyPath, 'utf8') : null;
  const legacy = legacyRaw === null ? null : classifyHistoricalState(JSON.parse(legacyRaw));
  if (options.apply) await assertOffline(options.port);
  const db = new DatabaseSync(options.dbPath, { readOnly: !options.apply });
  let backupDirectory;
  try {
    db.exec('PRAGMA busy_timeout=5000');
    // Read-only preview must not create a journal or write to the live DB.
    const preview = options.apply ? migrateHistoricalRulesVersions(db, { dryRun: true }) : {
      dryRun: true, changedRows: 0, rooms: ['rooms', 'account_match_history'].flatMap(table => {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return [];
        const key = table === 'rooms' ? 'id' : 'room_id';
        return db.prepare(`SELECT ${key},state FROM ${table}`).all().map(row => {
          const result = classifyHistoricalState({ rooms: { [row[key]]: JSON.parse(row.state) } }).rooms[0];
          return { table, ...result };
        });
      }),
    };
    preview.changedRows = preview.rooms.filter(room => room.changed).length;
    if (!options.apply || (!preview.changedRows && !legacy?.changed)) {
      const report = { ...preview, dryRun: !options.apply, legacyChanged: Boolean(legacy?.changed), timeline: HISTORICAL_RULES_TIMELINE };
      print(JSON.stringify(report, null, 2)); return report;
    }
    backupDirectory = join(dirname(options.dbPath), 'backups', `rule-versions-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    if (process.platform === 'win32') execFileSync('icacls', [backupDirectory, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { windowsHide: true, stdio: 'pipe' });
    await backup(db, join(backupDirectory, basename(options.dbPath)));
    if (options.legacyPath) await copyFile(options.legacyPath, join(backupDirectory, 'legacy-rooms.json'));
    if (legacy?.changed) await replaceFile(options.legacyPath, JSON.stringify(legacy.state, null, 2));
    let result;
    try { result = migrateHistoricalRulesVersions(db); }
    catch (error) {
      if (legacy?.changed) await replaceFile(options.legacyPath, legacyRaw);
      throw error;
    }
    const report = { ...result, legacyChanged: Boolean(legacy?.changed), backupDirectory, timeline: HISTORICAL_RULES_TIMELINE };
    await writeFile(join(backupDirectory, 'migration-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    print(JSON.stringify(report, null, 2)); return report;
  } finally { db.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await runHistoricalRulesMigration(process.argv.slice(2)); }
  catch (error) { process.stderr.write((error?.message || '迁移失败') + '\n'); process.exitCode = 1; }
}
