import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { createCompanionHttp } from '#server/http/routes/companion.mjs';
import { issueCompanionUpdateAccess } from '#server/engine/companion-update-access.mjs';
import { COMPANION_UPDATE_MANIFEST_PATH, COMPANION_UPDATE_BLOB_PREFIX,
  COMPANION_OPTIONAL_RUNTIME_CAPABILITY } from '#server/engine/companion-updates.mjs';

async function fixture(t, options = {}) {
  const root = join(temporaryRoot, 'tmp', 'companion-route-http');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const repository = join(directory, 'updates');
  await mkdir(join(repository, 'blobs'), { recursive: true });
  // The transport serves opaque existing bytes; signing and publication are not under test.
  const manifest = Buffer.from('{"fixture":"stable-update-response"}\n');
  await writeFile(join(repository, 'stable.json'), manifest);
  const blob = Buffer.from('an existing update blob');
  const hash = createHash('sha256').update(blob).digest('hex');
  await writeFile(join(repository, 'blobs', hash), blob);
  const packageBytes = Buffer.from([80, 75, 3, 4, 1, 2, 3, 4]);
  const packageFile = join(directory, 'companion-package.zip');
  await writeFile(packageFile, packageBytes);
  const secret = 'isolated-update-capability-secret-0123456789';
  const overrides = options.configure?.({ directory, repository, packageFile }) ?? {};
  let clientIpCalls = 0;
  const handlers = createCompanionHttp({ updatesDirectory: repository, packageFile, authEnabled: options.authEnabled ?? true,
    clientIp() { clientIpCalls++; return '127.0.0.1'; }, updateAccessSecret: secret, ...overrides });
  const errors = [];
  const server = createServer(async (request, response) => {
    // This module-level harness supplies the upstream authentication result,
    // then preserves the two dispatcher positions around a visible account gate.
    if (request.headers['x-fixture-account'] === 'signed-in') request.account = { id: 'fixture-account' };
    try {
      const url = new URL(request.url, 'http://localhost');
      if (await handlers.updates(request, response, url)) return;
      if (options.authEnabled !== false && !request.account) {
        response.writeHead(401, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ code: 'ACCOUNT_REQUIRED' }));
        return;
      }
      if (await handlers.download(request, response, url)) return;
      response.writeHead(404);
      response.end();
    } catch (error) {
      errors.push(error);
      response.writeHead(error.status ?? 500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ failed: true }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', signedIn = false, token, headers = {} } = {}) {
    const response = await fetch(origin + path, { method,
      headers: { ...(signedIn ? { 'x-fixture-account': 'signed-in' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes,
      data: response.headers.get('content-type')?.startsWith('application/json') && bytes.length
        ? JSON.parse(bytes.toString('utf8')) : null };
  }
  return { request, origin, directory, repository, packageFile, packageBytes, manifest, blob, hash, errors,
    capability: () => issueCompanionUpdateAccess({ secret, accountId: 'fixture-account' }).token,
    foreignCapability: () => issueCompanionUpdateAccess({ secret: 'another-process-capability-secret-0123456789',
      accountId: 'fixture-account' }).token,
    clientIpCalls: () => clientIpCalls };
}

const capable = { 'x-zoo-update-capabilities': COMPANION_OPTIONAL_RUNTIME_CAPABILITY };

test('更新HTTP：manifest位于账号门禁前，现有更新handler按原始路径与方法拒绝无效请求', async t => {
  const h = await fixture(t);
  const result = await h.request(COMPANION_UPDATE_MANIFEST_PATH, { headers: capable });
  assert.equal(result.status, 200);
  assert.deepEqual(result.bytes, h.manifest);
  assert.equal(h.clientIpCalls(), 1, 'the existing manifest handler uses the injected trusted client IP');
  const head = await h.request(COMPANION_UPDATE_MANIFEST_PATH, { method: 'HEAD', headers: capable });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(Number(head.headers.get('content-length')), h.manifest.length);
  const wrongMethod = await h.request(COMPANION_UPDATE_MANIFEST_PATH, { method: 'POST' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.data.code, 'method_not_allowed');
  assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
  for (const path of [COMPANION_UPDATE_MANIFEST_PATH + '?unexpected=1', '/companion/v1/updates/unknown']) {
    const invalid = await h.request(path);
    assert.equal(invalid.status, 404);
    assert.equal(invalid.data.code, 'update_not_found');
  }
  const nextDomain = await h.request('/next-domain', { signedIn: true });
  assert.equal(nextDomain.status, 404);
  assert.equal(nextDomain.bytes.length, 0, 'unmatched updates/download handlers return to the caller');
});

test('更新blob：账号或独立下载能力可授权，跨站仍拒绝且能力不会越过完整包账号门禁', async t => {
  const h = await fixture(t);
  const path = COMPANION_UPDATE_BLOB_PREFIX + h.hash;
  const anonymous = await h.request(path);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.code, 'UPDATE_ACCOUNT_REQUIRED');
  assert.equal((await h.request(path, { token: 'invalid-capability' })).status, 401);
  const signedIn = await h.request(path, { signedIn: true });
  assert.equal(signedIn.status, 200);
  assert.deepEqual(signedIn.bytes, h.blob);
  const capability = h.capability();
  const authorized = await h.request(path, { token: capability });
  assert.equal(authorized.status, 200);
  assert.deepEqual(authorized.bytes, h.blob);
  const crossSite = await h.request(path, { token: capability, headers: { Origin: 'https://other.example' } });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.data.code, 'UPDATE_SOURCE_REQUIRED');
  const packageDenied = await h.request('/companion/download', { token: capability });
  assert.equal(packageDenied.status, 401);
  assert.equal(packageDenied.data.code, 'ACCOUNT_REQUIRED');
  assert.equal((await h.request(path, { token: h.foreignCapability() })).status, 401,
    'a capability signed by another process is not accepted');
});

test('完整包HTTP：同源已登录GET/HEAD保留字节和响应头，匹配只认精确pathname且不放宽方法或来源', async t => {
  const h = await fixture(t);
  const get = await h.request('/companion/download?download=1', { signedIn: true });
  assert.equal(get.status, 200);
  assert.deepEqual(get.bytes, h.packageBytes);
  const head = await h.request('/companion/download', { method: 'HEAD', signedIn: true });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  for (const name of ['content-type', 'content-length', 'content-disposition', 'cache-control',
    'cross-origin-resource-policy', 'x-content-type-options']) assert.equal(head.headers.get(name), get.headers.get(name));
  assert.equal(get.headers.get('content-type'), 'application/zip');
  assert.equal(Number(get.headers.get('content-length')), h.packageBytes.length);
  assert.equal(get.headers.get('content-disposition'), 'attachment; filename="Zoo-Companion.zip"');
  assert.equal(get.headers.get('cache-control'), 'private, no-store');
  assert.equal(get.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await h.request('/companion/download', { method: 'POST', signedIn: true })).status, 405);
  assert.equal((await h.request('/companion/download', { signedIn: true,
    headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await h.request('/companion/download', { signedIn: true,
    headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await h.request('/companion/download', { signedIn: true, headers: { Origin: h.origin } })).status, 200);
  assert.equal((await h.request('/companion/download/unknown', { signedIn: true })).status, 404);
});

test('完整包错误：未配置或非文件为原404，磁盘ENOENT仍交外层处理；auth关闭不自动授权更新blob', async t => {
  const unconfigured = await fixture(t, { configure: () => ({ packageFile: null }) });
  assert.equal((await unconfigured.request('/companion/download', { signedIn: true })).status, 404);
  const directory = await fixture(t, { configure: ({ directory }) => ({ packageFile: directory }) });
  assert.equal((await directory.request('/companion/download', { signedIn: true })).status, 404);
  const missing = await fixture(t, { configure: ({ directory }) => ({ packageFile: join(directory, 'missing.zip') }) });
  assert.equal((await missing.request('/companion/download', { signedIn: true })).status, 500);
  assert.equal(missing.errors.at(-1).code, 'ENOENT');
  const disabled = await fixture(t, { authEnabled: false });
  assert.equal((await disabled.request('/companion/download')).status, 200);
  const blobDenied = await disabled.request(COMPANION_UPDATE_BLOB_PREFIX + disabled.hash);
  assert.equal(blobDenied.status, 401);
  assert.equal(blobDenied.data.code, 'UPDATE_ACCOUNT_REQUIRED');
});
