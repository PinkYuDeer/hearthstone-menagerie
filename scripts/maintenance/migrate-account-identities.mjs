#!/usr/bin/env node
import { readFile, writeFile, mkdir, rename, unlink, copyFile, open, stat } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { migrationArguments } from "#server/http/migration-arguments.mjs";
import { cleanBattleTag } from "#server/accounts/battletag.mjs";
import { migrateAccountIdentities, migrateIdentityState } from "#server/migrations/account-identities.mjs";

const USAGE = 'node scripts/migrate-account-identities.mjs --db <SQLite> --mapping <CSV> [--legacy <rooms.json>] [--port 4173] [--dry-run | --apply]';

export function parseIdentityMapping(text) {
  const records = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else if (!quoted && field) throw new Error('CSV 引号位置无效');
      else quoted = !quoted;
    } else if (!quoted && char === ',') { row.push(field); field = ''; }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(field); if (row.some(value => value.trim())) records.push(row);
      row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('CSV 引号未闭合');
  row.push(field); if (row.some(value => value.trim())) records.push(row);
  const header = records.shift() || [], oldColumn = header.indexOf('旧名字'), targetColumn = header.indexOf('对应战网ID');
  if (oldColumn < 0 || targetColumn < 0) throw new Error('CSV 须包含旧名字、对应战网ID两列');
  const mapping = new Map();
  for (const row of records) {
    const oldName = row[oldColumn]?.trim().normalize('NFC'), target = row[targetColumn]?.trim();
    if (!oldName || !target) continue;
    const battleTag = cleanBattleTag(target).normalize('NFC');
    if (mapping.has(oldName) && mapping.get(oldName) !== battleTag) throw new Error(`旧名字存在冲突映射：${oldName}`);
    mapping.set(oldName, battleTag);
  }
  if (!mapping.size) throw new Error('没有有效姓名映射');
  for (const [name, target] of mapping) if (mapping.has(target) && mapping.get(target) !== target) throw new Error(`不支持链式映射：${name}`);
  return mapping;
}

function optionsOf(argv) {
  argv = migrationArguments(argv);
  const options = { apply: false, port: 4173 };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply') { options.apply = true; continue; }
    const keys = { '--db': 'dbPath', '--mapping': 'mapPath', '--legacy': 'legacyPath', '--port': 'port' };
    if (!keys[flag] || !argv[index + 1]) throw new Error(USAGE);
    const value = argv[++index];
    options[keys[flag]] = flag === '--port' ? Number(value) : resolve(value);
  }
  if (!options.dbPath || !options.mapPath || !Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error(USAGE);
  return options;
}

async function assertOffline(port) {
  const listening = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => {
      if (error.code === 'ECONNREFUSED') resolve(false); else reject(error);
    });
    socket.setTimeout(1500, () => socket.destroy(new Error('无法确认服务已关闭')));
  });
  if (listening) throw new Error(`端口 ${port} 仍在运行，请关闭服务后迁移，避免内存中的旧数据覆盖数据库`);
}

async function privateDirectory(path) {
  await mkdir(path, { mode: 0o700 });
  if (process.platform === 'win32') execFileSync('icacls', [path, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)(F)`], { windowsHide: true, stdio: 'pipe' });
}

async function stageFile(path, content) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try { await file.writeFile(content); await file.sync(); }
    finally { await file.close(); }
  } catch (error) { await unlink(temp).catch(() => {}); throw error; }
  return temp;
}

export async function runIdentityMigration(argv, { print = value => process.stdout.write(value + '\n') } = {}) {
  const options = optionsOf(argv);
  if (!(await stat(options.dbPath)).isFile()) throw new Error('须指定已有数据库');
  const mapping = parseIdentityMapping(await readFile(options.mapPath, 'utf8'));
  const legacyRaw = options.legacyPath ? await readFile(options.legacyPath, 'utf8') : null;
  const legacy = legacyRaw === null ? null : migrateIdentityState(JSON.parse(legacyRaw), mapping);
  // Even dry-run takes a short write transaction, but never commits changes.
  await assertOffline(options.port);
  const db = new DatabaseSync(options.dbPath);
  let staged = null, legacyReplaced = false, backupDirectory;
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000');
    const preview = migrateAccountIdentities(db, mapping, { dryRun: true });
    const jsonChanged = legacyRaw !== null && JSON.stringify(JSON.parse(legacyRaw)) !== JSON.stringify(legacy);
    if (!options.apply) { print(JSON.stringify({ ...preview, legacyChanged: jsonChanged, mappingEntries: mapping.size }, null, 2)); return preview; }
    if (!preview.changedRows && !jsonChanged) {
      const report = { ...preview, dryRun: false, alreadyMigrated: true };
      print(JSON.stringify(report, null, 2)); return report;
    }
    backupDirectory = join(dirname(options.dbPath), 'backups', `identities-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0,8)}`);
    await mkdir(dirname(backupDirectory), { recursive: true });
    await privateDirectory(backupDirectory);
    await backup(db, join(backupDirectory, basename(options.dbPath)));
    await copyFile(options.mapPath, join(backupDirectory, 'mapping.csv'));
    if (options.legacyPath) await copyFile(options.legacyPath, join(backupDirectory, 'legacy-rooms.json'));
    if (jsonChanged) {
      staged = await stageFile(options.legacyPath, JSON.stringify(legacy, null, 2));
      await rename(staged, options.legacyPath); staged = null; legacyReplaced = true;
    }
    let result;
    try { result = migrateAccountIdentities(db, mapping); }
    catch (error) {
      if (legacyReplaced) {
        const restored = await stageFile(options.legacyPath, legacyRaw);
        await rename(restored, options.legacyPath); legacyReplaced = false;
      }
      throw error;
    }
    const report = { ...result, legacyChanged: jsonChanged, mappingEntries: mapping.size, backupDirectory };
    try { await writeFile(join(backupDirectory, 'migration-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 }); }
    catch (error) { throw new Error(`迁移已完成，但报告保存失败。备份位于 ${backupDirectory}`, { cause: error }); }
    print(JSON.stringify(report, null, 2));
    return report;
  } finally { if (staged) await unlink(staged).catch(() => {}); db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await runIdentityMigration(process.argv.slice(2)); }
  catch (error) { process.stderr.write((error?.message || '迁移失败') + '\n'); process.exitCode = 1; }
}
