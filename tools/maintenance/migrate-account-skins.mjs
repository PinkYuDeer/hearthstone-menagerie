import { parseArgs } from 'node:util';
import { resolve, dirname, join, relative, isAbsolute } from 'node:path';
import { existsSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { AccountSkinStore, skinMigrationPlan } from '../../lib/account-skins.mjs';
import { initializeSkinCodesSchema } from '../../lib/skin-codes.mjs';
import { repositoryRoot } from './work-root.mjs';

const { values } = parseArgs({ options: { db: { type: 'string' }, 'dry-run': { type: 'boolean' }, apply: { type: 'boolean' } } });
if (!values.db || values.apply && values['dry-run']) throw new Error('用法：--db <数据库> [--dry-run | --apply]，默认只读');
if (!existsSync(resolve(values.db))) throw new Error('数据库不存在');
const file = realpathSync(resolve(values.db));
async function listening(port) {
  return new Promise(done => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const end = value => { socket.destroy(); done(value); };
    socket.setTimeout(1500, () => end(true));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}
// Production application is offline maintenance; copies outside the data folder can be rehearsed while the site runs.
const dataPath = join(repositoryRoot, 'data');
const dataDirectory = existsSync(dataPath) ? realpathSync(dataPath) : dataPath;
const fromData = relative(dataDirectory, file);
if (values.apply && !isAbsolute(fromData) && fromData !== '..' && !fromData.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))
  && (await Promise.all([4173, 4174].map(listening))).some(Boolean)) throw new Error('主站仍在运行；须人工授权停服后迁移，先用隔离副本验证');
const db = new DatabaseSync(file, { readOnly: !values.apply });
try {
  const plan = skinMigrationPlan(db);
  const grantSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='account_skin_grants'").get()?.sql;
  plan.codes = { expandGrantSources: Boolean(grantSchema && !grantSchema.includes("'redemption-code'")),
    createTables: ['account_skin_codes','account_skin_redemptions'].filter(name => !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) };
  if (!values.apply) process.stdout.write(JSON.stringify({ dryRun: true, file, plan }, null, 2) + '\n');
  else {
    const directory = join(dirname(file), 'backups');
    mkdirSync(directory, { recursive: true });
    const snapshot = join(directory, `skin-migration-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.sqlite`);
    db.exec('PRAGMA busy_timeout=5000');
    try { db.prepare('VACUUM INTO ?').run(snapshot); }
    catch (error) { if (existsSync(snapshot)) unlinkSync(snapshot); throw error; }
    new AccountSkinStore(db);
    initializeSkinCodesSchema(db);
    const integrity = db.prepare('PRAGMA quick_check').all();
    if (integrity.some(row => row.quick_check !== 'ok') || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('迁移后完整性检查失败，保留快照供离线恢复');
    process.stdout.write(JSON.stringify({ dryRun: false, file, snapshot, plan, integrity,
      rollback: '停服后保留当前库和WAL/SHM，使用snapshot恢复整库；启动旧版服务。详见project/docs/operations/runbook.md。' }, null, 2) + '\n');
  }
} finally { db.close(); }
