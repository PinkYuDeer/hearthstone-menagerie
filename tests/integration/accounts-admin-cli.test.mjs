import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';

const execute = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scripts/accounts-admin.mjs', import.meta.url));
const PASSWORD = '原有密码-0123456789';
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-accounts-admin-'));
  const dbPath = join(directory, 'accounts.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  const accounts = new AccountStore(db);
  const invitation = accounts.bootstrapInvite();
  const user = await accounts.register({ name: '本机管理员#1234', password: PASSWORD, inviteCode: invitation.code });
  t.after(() => {
    db.close();
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}${sep}zoo-accounts-admin-`));
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, dbPath, db, accounts, user };
}
const cli = args => execute(process.execPath, [CLI, ...args], { windowsHide: true, maxBuffer: 32768 });

test('offline account listing contains only account name, ID and invitation tier', async t => {
  const f = await fixture(t);
  const { stdout } = await cli(['list', '--db', f.dbPath]);
  assert.deepEqual(JSON.parse(stdout), [{ id: f.user.account.id, name: f.user.account.name, tier: 'developer' }]);
  assert.equal(stdout.includes('hash'), false);
  assert.equal(stdout.includes(PASSWORD), false);
  assert.equal(stdout.includes(f.user.token), false);
});

test('offline reset writes a private new file without printing the password and invalidates the old login', async t => {
  const f = await fixture(t);
  const outPath = join(f.directory, 'local-private-password.json');
  const { stdout, stderr } = await cli(['reset', '--db', f.dbPath, '--name', f.user.account.name, '--out', outPath]);
  const output = JSON.parse(readFileSync(outPath, 'utf8'));
  assert.equal(output.name, f.user.account.name);
  assert.equal(output.accountId, f.user.account.id);
  assert.equal(Buffer.from(output.password, 'base64url').length, 32);
  assert.equal(stdout.includes(output.password), false);
  assert.equal(stderr.includes(output.password), false);
  assert.match(stdout, /新密码仅写入/);
  if (process.platform !== 'win32') assert.equal(statSync(outPath).mode & 0o777, 0o600);
  assert.equal(f.accounts.authenticate(f.user.token), null);
  await assert.rejects(f.accounts.login({ name: f.user.account.name, password: PASSWORD }), error => error.status === 401);
  const logged = await f.accounts.login({ name: f.user.account.name, password: output.password });
  assert.ok(f.accounts.authenticate(logged.token));
});

test('offline reset refuses to overwrite an existing output and keeps the password unchanged', async t => {
  const f = await fixture(t);
  const outPath = join(f.directory, 'existing-private-file.txt');
  writeFileSync(outPath, 'keep this file');
  await assert.rejects(cli(['reset', '--db', f.dbPath, '--name', f.user.account.name, '--out', outPath]));
  assert.equal(readFileSync(outPath, 'utf8'), 'keep this file');
  assert.ok(f.accounts.authenticate(f.user.token));
  assert.ok((await f.accounts.login({ name: f.user.account.name, password: PASSWORD })).token);
});

test('unavailable output paths fail before changing the password', async t => {
  const f = await fixture(t);
  const outPath = join(f.directory, 'nonexistent-parent', 'private.json');
  await assert.rejects(cli(['reset', '--db', f.dbPath, '--name', f.user.account.name, '--out', outPath]));
  assert.equal(existsSync(outPath), false);
  assert.ok(f.accounts.authenticate(f.user.token));
  assert.ok((await f.accounts.login({ name: f.user.account.name, password: PASSWORD })).token);
});

test('unknown target accounts never create credential files', async t => {
  const f = await fixture(t);
  const outPath = join(f.directory, 'unused-private.json');
  await assert.rejects(cli(['reset', '--db', f.dbPath, '--name', '不存在#999', '--out', outPath]), /未找到/);
  assert.equal(existsSync(outPath), false);
  assert.ok(f.accounts.authenticate(f.user.token));
});

test('CLI requires an existing initialized account database and never creates one from a mistyped path', async t => {
  const f = await fixture(t);
  const missing = join(f.directory, 'mistyped.sqlite');
  await assert.rejects(cli(['list', '--db', missing]));
  assert.equal(existsSync(missing), false);
  const other = join(f.directory, 'unrelated.sqlite');
  const unrelated = new DatabaseSync(other);
  unrelated.exec('CREATE TABLE unrelated (id TEXT)');
  unrelated.close();
  await assert.rejects(cli(['list', '--db', other]), /尚无账号表/);
  const recheck = new DatabaseSync(other);
  assert.equal(recheck.prepare("SELECT name FROM sqlite_schema WHERE name = 'accounts'").get(), undefined);
  recheck.close();
});
