import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../server.mjs';
import { createManagementLoginFile, readManagementPasswordHash } from '../../lib/management-login.mjs';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scripts/management-login.mjs', import.meta.url));
const PASSWORD = 'Original-Test-Password!2026';

async function directory(t, cleanup = true) {
  const path = await mkdtemp(join(tmpdir(), 'zoo-management-login-'));
  if (cleanup) t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('local management CLI generates a private 256-bit credential and reuses it without printing secrets', async t => {
  const folder = await directory(t), path = join(folder, 'private-management-login.json');
  assert.equal(await readManagementPasswordHash(path), null);
  const generated = await run(process.execPath, [CLI, '--out', path], { windowsHide: true });
  const contents = await readFile(path, 'utf8'), credential = JSON.parse(contents);
  assert.equal(Buffer.from(credential.password, 'base64url').length, 32);
  assert.match(credential.passwordHash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
  assert.equal(await readManagementPasswordHash(path), credential.passwordHash);
  for (const secret of [credential.password, credential.passwordHash]) {
    assert.equal(generated.stdout.includes(secret), false);
    assert.equal(generated.stderr.includes(secret), false);
  }
  const reused = await run(process.execPath, [CLI, '--out', path], { windowsHide: true });
  assert.match(reused.stdout, /沿用已有/);
  assert.equal(await readFile(path, 'utf8'), contents);
  assert.equal(reused.stdout.includes(credential.password), false);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('invalid private files fail closed, hide their content and are never overwritten', async t => {
  const folder = await directory(t), path = join(folder, 'invalid.json');
  const content = '{"password":"Secret-Text-Should-Not-Appear"}';
  await writeFile(path, content);
  await assert.rejects(readManagementPasswordHash(path), /通用管理密码文件无效或无法读取/);
  await assert.rejects(createManagementLoginFile(path), /通用管理密码文件无效或无法读取/);
  assert.equal(await readFile(path, 'utf8'), content);
  assert.equal(await readManagementPasswordHash(null), null);
});

test('HTTP login reads owner credentials at runtime, preserves user passwords and stops accepting removed credentials', {timeout: 10000}, async t => {
  const folder = await directory(t, false), path = join(folder, 'private-management-login.json');
  const server = await createServer({ dataFile: join(folder, 'rooms.json'), mengConfig: null });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  const invite = server.accounts.pendingBootstrapInvite();
  const developer = await server.accounts.register({ name: '开发者#1000', password: PASSWORD, inviteCode: invite.code });
  const child = server.accounts.createInvite(developer.account.id);
  const player = await server.accounts.register({ name: '普通选手#1001', password: PASSWORD, inviteCode: child.code });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function login(name, password) {
    return fetch(origin + '/api/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) });
  }
  await createManagementLoginFile(path);
  const credential = JSON.parse(await readFile(path, 'utf8'));
  for (const name of [developer.account.name, player.account.name]) {
    const response = await login(name, credential.password);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.equal(JSON.parse(body).account.name, name);
    assert.equal(body.includes(credential.password), false);
    assert.equal(body.includes(credential.passwordHash), false);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const hidden = await fetch(origin + '/data/private-management-login.json', { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(hidden.status, 404);
    assert.equal((await hidden.text()).includes(credential.password), false);
  }
  assert.ok(server.accounts.authenticate(player.token));
  assert.ok(server.accounts.authenticate(developer.token));
  await unlink(path);
  assert.equal((await login(player.account.name, credential.password)).status, 401);
  assert.equal((await login(player.account.name, PASSWORD)).status, 200);
});
