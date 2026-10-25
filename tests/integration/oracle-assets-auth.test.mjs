import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { issueCompanionUpdateAccess } from '../../lib/companion-update-access.mjs';

test('asset authentication runs before static and update I/O, including HEAD/range and rule JSON', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'oracle-assets-auth-'));
  const repository = join(directory, 'updates'); await mkdir(join(repository, 'blobs'), { recursive: true });
  const blob = Buffer.from('isolated authenticated update fixture'), hash = createHash('sha256').update(blob).digest('hex');
  await writeFile(join(repository, 'blobs', hash), blob);
  await writeFile(join(repository, 'stable.json'), JSON.stringify({ fixture: true }));
  const packagePath = join(directory, 'fixture.zip'); await writeFile(packagePath, blob);
  const secret = 'isolated-update-access-signing-key-minimum-32';
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    companionUpdatesDirectory: repository, companionPackageFile: packagePath, platformInternalToken: secret });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(ok => server.close(ok)); await rm(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const registered = await server.accounts.register({ name: '资源验证#2026', password: 'Asset-Fixture!2026', inviteCode: invite.code });
  const cookie = `zoo_account=${registered.token}`;
  const assetPaths = ['/css/tournament.css', '/js/tournament.js', '/css/companion-authorize.css', '/js/companion-authorize.js',
    '/assets/secret.webp', '/vendor/cap/cap_wasm_bg.wasm', '/api/animals/27'];
  for (const path of assetPaths) for (const method of ['GET', 'HEAD']) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: { Range: 'bytes=0-10', 'If-None-Match': '*' } });
    assert.equal(response.status, 401, method + ' ' + path); await response.body?.cancel();
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  const css = await fetch(origin + '/css/tournament.css', { headers: { cookie } });
  assert.equal(css.status, 200); assert.equal(css.headers.get('cache-control'), 'private, no-cache'); await css.body.cancel();
  assert.equal(css.headers.get('cross-origin-resource-policy'), 'same-origin');
  const authorizationPage = await fetch(origin + '/companion-authorize.html?code=valid-public-request', { redirect: 'manual' });
  assert.equal(authorizationPage.status, 303);
  assert.equal(new URL(authorizationPage.headers.get('location'), origin).searchParams.get('returnTo'), '/companion-authorize.html?code=valid-public-request');
  await authorizationPage.body?.cancel();
  for (const path of ['/manual.pdf', '/manual%2epdf', '/assets/night-sky/nebula.webp', '/css/tournament.css', '/js/roles.js'])
    for (const method of ['GET', 'HEAD']) for (const source of [{ 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }]) {
      const denied = await fetch(origin + path, { method, headers: { cookie, ...source, Range: 'bytes=0-10', 'If-None-Match': '*' } });
      assert.equal(denied.status, 403, method + ' ' + path); assert.equal(denied.headers.get('etag'), null);
      assert.doesNotMatch(denied.headers.get('content-type') ?? '', /pdf|image/); await denied.body?.cancel();
    }
  for (const path of ['/', '/manual.html', '/profile']) {
    const linkedPage = await fetch(origin + path, { headers: { cookie, 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(linkedPage.status, 200, 'cross-site navigation may open HTML ' + path); await linkedPage.body.cancel();
  }
  const sameOriginPdf = await fetch(origin + '/manual.pdf', { method: 'HEAD', headers: { cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(sameOriginPdf.status, 200); assert.equal(sameOriginPdf.headers.get('cross-origin-resource-policy'), 'same-origin');
  const detail = await fetch(origin + '/api/animals/27', { headers: { cookie } });
  assert.equal(detail.status, 200); await detail.body.cancel();
  const anonymousPackage = await fetch(origin + '/companion/download', { redirect: 'manual' });
  assert.equal(anonymousPackage.status, 303); assert.match(anonymousPackage.headers.get('location'), /^\/auth\?/); await anonymousPackage.body.cancel();
  const fullPackage = await fetch(origin + '/companion/download', { headers: { cookie } });
  assert.equal(fullPackage.status, 200); assert.match(fullPackage.headers.get('cache-control'), /private, no-store/); await fullPackage.body.cancel();
  for (const method of ['GET', 'HEAD']) for (const source of [
    { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }, { Origin: 'null' },
  ]) {
    const denied = await fetch(origin + '/companion/download', { method, headers: { cookie, ...source, Range: 'bytes=0-10', 'If-None-Match': '*' } });
    assert.equal(denied.status, 403, method + ' full package ' + JSON.stringify(source)); assert.equal(denied.headers.get('etag'), null);
    assert.doesNotMatch(denied.headers.get('content-type') ?? '', /zip/); await denied.body?.cancel();
  }
  const sameSitePackage = await fetch(origin + '/companion/download', { method: 'HEAD', headers: { cookie, Origin: origin, 'Sec-Fetch-Site': 'same-site' } });
  assert.equal(sameSitePackage.status, 200); assert.equal(sameSitePackage.headers.get('cross-origin-resource-policy'), 'same-origin');
  const path = '/companion/v1/updates/blobs/' + hash;
  for (const method of ['GET', 'HEAD']) {
    const denied = await fetch(origin + path, { method, headers: { Range: 'bytes=0-10', 'If-None-Match': '*' } });
    assert.equal(denied.status, 401); await denied.body?.cancel();
  }
  for (const headers of [{ cookie }, { authorization: 'Bearer ' + issueCompanionUpdateAccess({ secret, accountId: registered.account.id }).token }]) {
    const allowed = await fetch(origin + path, { headers }); assert.equal(allowed.status, 200);
    assert.match(allowed.headers.get('cache-control'), /private, no-store/);
    assert.equal(allowed.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), blob);
  }
  const token = issueCompanionUpdateAccess({ secret, accountId: registered.account.id }).token;
  for (const method of ['GET', 'HEAD']) for (const source of [
    { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }, { Origin: 'null' },
  ]) {
    for (const auth of [{ cookie }, { authorization: 'Bearer ' + token }]) {
      const denied = await fetch(origin + path, { method, headers: { ...auth, ...source, Range: 'bytes=0-10', 'If-None-Match': '*' } });
      assert.equal(denied.status, 403, method + ' update blob ' + JSON.stringify(source)); assert.equal(denied.headers.get('etag'), null);
      if (method === 'GET') assert.equal((await denied.json()).code, 'UPDATE_SOURCE_REQUIRED'); else await denied.body?.cancel();
    }
  }
  const absentBlob = await fetch(origin + '/companion/v1/updates/blobs/' + '0'.repeat(64), {
    headers: { cookie, 'Sec-Fetch-Site': 'cross-site', 'If-None-Match': '*' },
  });
  assert.equal(absentBlob.status, 403, 'cross-site denial precedes even missing file lookup'); await absentBlob.body.cancel();
  const sameSiteBlob = await fetch(origin + path, { method: 'HEAD', headers: { cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(sameSiteBlob.status, 200);
  const manifest = await fetch(origin + '/companion/v1/updates/windows-x64/stable', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(manifest.status, 200, 'the small compatibility manifest remains available'); await manifest.body.cancel();
  const scoped = await fetch(origin + '/css/tournament.css', { headers: { authorization: 'Bearer ' + token } });
  assert.equal(scoped.status, 401); await scoped.body.cancel();
  const tampered = await fetch(origin + path, { headers: { authorization: 'Bearer ' + token + 'x' } });
  assert.equal(tampered.status, 401); await tampered.body.cancel();
});
