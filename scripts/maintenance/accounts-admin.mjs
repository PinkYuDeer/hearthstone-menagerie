#!/usr/bin/env node
import { closeSync, fsyncSync, ftruncateSync, openSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from "#server/accounts/accounts.mjs";

const USAGE = '用法：node scripts/accounts-admin.mjs list --db <已有 SQLite 文件>\n      node scripts/accounts-admin.mjs reset --db <已有 SQLite 文件> --name <战网 ID> --out <新建私密文件>';

function argumentsOf(argv) {
  const [command, ...args] = argv;
  if (!['list', 'reset'].includes(command)) throw new Error(USAGE);
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!['--db', '--name', '--out'].includes(flag) || typeof value !== 'string' || !value || value.startsWith('--') || values[flag]) throw new Error(USAGE);
    values[flag] = value;
  }
  if (!values['--db'] || (command === 'reset' && (!values['--name'] || !values['--out']))
    || (command === 'list' && (values['--name'] || values['--out']))) throw new Error(USAGE);
  return { command, dbPath: resolve(values['--db']), name: values['--name'], outPath: values['--out'] ? resolve(values['--out']) : null };
}

function privateOutput(path) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    // POSIX enforces mode 0600. Windows uses an owner-only ACL instead of
    // Unix mode bits; never pass a password through subprocess arguments.
    if (process.platform === 'win32') execFileSync('icacls', [path, '/inheritance:r', '/grant:r', `${userInfo().username}:(F)`], { stdio: 'pipe', windowsHide: true });
    writeFileSync(fd, '等待生成管理密码。\n', 'utf8');
    fsyncSync(fd);
    return fd;
  } catch (error) {
    closeSync(fd);
    try { unlinkSync(path); } catch { /* preserve the original permission/write error */ }
    throw error;
  }
}

export async function runAccountAdmin(argv, { print = value => process.stdout.write(`${value}\n`) } = {}) {
  const { command, dbPath, name, outPath } = argumentsOf(argv);
  if (!statSync(dbPath).isFile()) throw new Error('数据库路径必须是已有 SQLite 文件');
  const db = new DatabaseSync(dbPath);
  let output = null;
  let complete = false;
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (!db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'accounts'").get()) throw new Error('此数据库尚无账号表，请先启动网站完成账号初始化');
    const accounts = new AccountStore(db);
    if (command === 'list') {
      const rows = db.prepare('SELECT id,name,invite_tier FROM accounts ORDER BY created_at,id').all();
      print(JSON.stringify(rows.map(row => ({ id: row.id, name: row.name, tier: row.invite_tier })), null, 2));
      return;
    }
    const account = accounts.findByName(name);
    if (!account) throw new Error('未找到该战网 ID 的账户');
    output = privateOutput(outPath);
    await accounts.resetManagedPassword(account.id, { persistPassword: result => {
      const payload = { accountId: result.account.id, name: result.account.name, password: result.password, resetAt: result.resetAt };
      const bytes = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`);
      let written = 0;
      while (written < bytes.length) {
        const count = writeSync(output, bytes, written, bytes.length - written, written);
        if (!count) throw new Error('管理密码文件写入失败');
        written += count;
      }
      ftruncateSync(output, bytes.length);
      fsyncSync(output);
    } });
    complete = true;
    print(`已重置 ${account.name} 的登录密码，旧登录已撤销。新密码仅写入：${outPath}`);
  } finally {
    if (output !== null) {
      closeSync(output);
      if (!complete) try { unlinkSync(outPath); } catch { /* preserve the original failure */ }
    }
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await runAccountAdmin(process.argv.slice(2)); }
  catch (error) {
    // Do not serialize arbitrary error objects: they may capture credentials.
    process.stderr.write(`${error instanceof Error ? error.message : '本地账号管理失败'}\n`);
    process.exitCode = 1;
  }
}
