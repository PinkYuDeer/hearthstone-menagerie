import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { createHash, sign } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { COMPANION_UPDATE_MANIFEST_PATH, COMPANION_UPDATE_BLOB_PREFIX, createCompanionUpdateHttp,
  loadOrCreateUpdateSigningKey, prepareCompanionUpdate, publishCompanionUpdate,
  validateCompanionUpdatePayload, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';

const execute = promisify(execFile);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-companion-updates-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const packageDirectory = join(directory, 'installed'), app = join(packageDirectory, 'app');
  const signingDirectory = join(directory, 'private-signing'), repositoryDirectory = join(directory, 'public-updates');
  await mkdir(app, { recursive: true });
  await writeFile(join(app, 'Zoo.Desktop.exe'), 'desktop-v1');
  await writeFile(join(app, 'runtime.dll'), Buffer.alloc(8192, 42));
  const parameters = { packageDirectory, repositoryDirectory, signingDirectory, serverUrl: 'http://127.0.0.1:4175' };
  return { directory, app, ...parameters, parameters };
}
async function serve(t, options) {
  const handler = createCompanionUpdateHttp({ authorize: () => true, ...options });
  const server = createServer(async (request, response) => {
    if (!await handler(request, response, new URL(request.url, 'http://localhost'))) { response.writeHead(418); response.end('other route'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}`;
}
async function holdOperationLock(path) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    const database = new DatabaseSync(process.argv[1]);
    database.exec('BEGIN EXCLUSIVE');
    process.stdout.write('locked\\n');
    setInterval(() => {}, 1000);
  `, path], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  try {
    const [bytes] = await Promise.race([once(child.stdout, 'data'), exited.then(() => { throw new Error('Lock worker exited before acquiring its lock.'); })]);
    assert.equal(bytes.toString(), 'locked\n');
  } catch (error) { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; throw error; }
  return async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  };
}
function rawRequest(origin, path, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(origin, { path, method, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) }));
    });
    request.on('error', reject); request.end();
  });
}

test('package preparation signs a complete managed app, excludes private/configured files, and never publishes', async t => {
  const f = await fixture(t);
  for (const directory of ['plugins', 'legacy']) { await mkdir(join(f.app, directory)); await writeFile(join(f.app, directory, 'secret.txt'), 'not-public'); }
  await writeFile(join(f.packageDirectory, 'Zoo.config.json'), '{"privateCredential":"fixture-only"}');
  await writeFile(join(f.app, 'release-manifest.json'), '{"old":true}');
  const release = await prepareCompanionUpdate({ ...f.parameters, now: 1900000000000 });
  const { payload } = release;
  assert.equal(payload.version, '0.1.1'); assert.equal(payload.build, 1900000000000);
  assert.match(payload.releaseId, /^[a-f0-9]{32}$/);
  assert.deepEqual(payload.files.map(file => file.path), ['Zoo.Desktop.exe', 'runtime.dll']);
  const deployment = JSON.parse(await readFile(join(f.app, 'deployment.json'), 'utf8'));
  assert.equal(deployment.serverUrl, 'http://127.0.0.1:4175');
  assert.ok(Buffer.from(deployment.updatePublicKey.modulus, 'base64').length >= 256);
  assert.deepEqual(verifyCompanionUpdateEnvelope(release.envelope, deployment.updatePublicKey), payload);
  assert.deepEqual(JSON.parse(await readFile(join(f.app, 'update-installed.json'), 'utf8')), release.envelope);
  assert.equal(await readFile(join(f.packageDirectory, 'Zoo.config.json'), 'utf8'), '{"privateCredential":"fixture-only"}');
  await assert.rejects(stat(f.repositoryDirectory), { code: 'ENOENT' });
  const privateKey = await readFile(join(f.signingDirectory, 'private-key.pem'));
  await prepareCompanionUpdate({ ...f.parameters, installedDirectory: f.packageDirectory, now: 1 });
  assert.deepEqual(await readFile(join(f.signingDirectory, 'private-key.pem')), privateKey);
  const later = JSON.parse(Buffer.from(JSON.parse(await readFile(join(f.app, 'update-installed.json'), 'utf8')).payload, 'base64'));
  assert.equal(later.build, payload.build + 1); assert.notEqual(later.releaseId, payload.releaseId);
  for (const name of await readdir(f.app)) assert.doesNotMatch(name, /private|signing|\.pem/);
});

test('managed app subdirectory files are signed and updated while user plugin files stay preserved', async t => {
  const f = await fixture(t);
  await mkdir(join(f.app, 'plugins')); await mkdir(join(f.app, 'managed-data'));
  await writeFile(join(f.app, 'plugins/user-extension.dll'), 'preserved-user-plugin');
  await writeFile(join(f.app, 'managed-data/table.bin'), 'official-managed-data');
  const first = await prepareCompanionUpdate({ ...f.parameters, version: '0.1.9' });
  const managed = first.payload.files.find(file => file.path === 'managed-data/table.bin');
  assert.equal(managed.bytes, Buffer.byteLength('official-managed-data'));
  assert.ok(first.payload.files.every(file => !file.path.startsWith('plugins/')));
  await publishCompanionUpdate(f.parameters);
  assert.equal(await readFile(join(f.repositoryDirectory, 'blobs', managed.sha256), 'utf8'), 'official-managed-data');
  await writeFile(join(f.app, 'managed-data/table.bin'), 'official-managed-data-v2');
  const next = await prepareCompanionUpdate({ ...f.parameters, version: '0.1.9' });
  assert.ok(next.payload.build > first.payload.build);
  assert.notEqual(next.payload.files.find(file => file.path === managed.path).sha256, managed.sha256);
  assert.equal(await readFile(join(f.app, 'plugins/user-extension.dll'), 'utf8'), 'preserved-user-plugin');
});

test('signature, payload, hashes, canonical Windows paths and file collisions are validated before publication', async t => {
  const f = await fixture(t), release = await prepareCompanionUpdate(f.parameters);
  const key = await loadOrCreateUpdateSigningKey(f.signingDirectory);
  const signPayload = payload => {
    const bytes = Buffer.from(JSON.stringify(payload));
    return { schemaVersion: 1, payload: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, key.privateKey).toString('base64') };
  };
  const altered = { ...release.envelope, payload: Buffer.from(JSON.stringify({ ...release.payload, build: release.payload.build + 10 })).toString('base64') };
  assert.throws(() => verifyCompanionUpdateEnvelope(altered, key.publicKey), /signature/);
  const wrongSignature = Buffer.from(release.envelope.signature, 'base64'); wrongSignature[0] ^= 1;
  assert.throws(() => verifyCompanionUpdateEnvelope({ ...release.envelope, signature: wrongSignature.toString('base64') }, key.publicKey), /signature/);
  const unsafe = ['../private-key.pem', '/absolute.dll', 'C:/private-key.pem', 'dir\\file.dll', 'dir//file.dll', 'dir/./file.dll',
    'dir/../file.dll', 'file.dll:secret', 'CON.dll', 'a/LPT1.log', 'NUL', 'COM¹.dll', 'CONOUT$', 'file. ', 'file.', 'x\0y',
    'deployment.json', 'update-installed.json', 'release-manifest.json', 'plugins/plugin.dll', 'LEGACY/private.json'];
  for (const path of unsafe) {
    const payload = structuredClone(release.payload); payload.files[1].path = path;
    assert.throws(() => verifyCompanionUpdateEnvelope(signPayload(payload), key.publicKey), /Invalid companion update/, path);
  }
  for (const files of [
    [...release.payload.files, { ...release.payload.files[0], path: 'zoo.desktop.EXE' }],
    [...release.payload.files, { ...release.payload.files[0], path: 'runtime.dll/child' }],
    [{ ...release.payload.files[0], bytes: -1 }],
    [{ ...release.payload.files[0], sha256: 'A'.repeat(64) }],
    [{ ...release.payload.files[0], bytes: 512 * 1024 * 1024 + 1 }],
  ]) assert.throws(() => validateCompanionUpdatePayload({ ...release.payload, files }), /Invalid companion update/);
  await writeFile(join(f.app, 'runtime.dll'), 'changed after signing');
  await assert.rejects(publishCompanionUpdate(f.parameters), /files differ/);
  await assert.rejects(stat(join(f.repositoryDirectory, 'stable.json')), { code: 'ENOENT' });
});

test('publication reuses content-addressed files and leaves the published release intact on errors', async t => {
  const f = await fixture(t), first = await prepareCompanionUpdate(f.parameters);
  const result = await publishCompanionUpdate(f.parameters);
  assert.equal(result.addedFiles, 2); assert.equal(result.reusedFiles, 0);
  assert.deepEqual(JSON.parse(await readFile(join(f.repositoryDirectory, 'stable.json'), 'utf8')), first.envelope);
  const unchanged = first.payload.files.find(file => file.path === 'runtime.dll');
  const unchangedPath = join(f.repositoryDirectory, 'blobs', unchanged.sha256), before = await stat(unchangedPath);
  await writeFile(join(f.app, 'Zoo.Desktop.exe'), 'desktop-v2');
  const second = await prepareCompanionUpdate({ ...f.parameters, installedDirectory: f.packageDirectory, now: 1 });
  assert.ok(second.payload.build > first.payload.build);
  assert.deepEqual(JSON.parse(await readFile(join(f.repositoryDirectory, 'stable.json'), 'utf8')), first.envelope);
  const next = await publishCompanionUpdate(f.parameters);
  assert.equal(next.addedFiles, 1); assert.equal(next.reusedFiles, 1);
  assert.equal((await stat(unchangedPath)).mtimeMs, before.mtimeMs);
  assert.equal((await readdir(join(f.repositoryDirectory, 'blobs'))).length, 3);
  for (const file of second.payload.files) {
    const blob = await readFile(join(f.repositoryDirectory, 'blobs', file.sha256));
    assert.equal(blob.length, file.bytes); assert.equal(sha(blob), file.sha256);
  }
  const currentManifest = await readFile(join(f.repositoryDirectory, 'stable.json'));
  await writeFile(join(f.app, 'update-installed.json'), JSON.stringify(first.envelope));
  await writeFile(join(f.app, 'Zoo.Desktop.exe'), 'desktop-v1');
  await assert.rejects(publishCompanionUpdate(f.parameters), /build must increase/);
  assert.deepEqual(await readFile(join(f.repositoryDirectory, 'stable.json')), currentManifest);
  await writeFile(join(f.app, 'update-installed.json'), JSON.stringify(second.envelope));
  await writeFile(join(f.app, 'Zoo.Desktop.exe'), 'desktop-v2');
  await writeFile(unchangedPath, Buffer.alloc(unchanged.bytes, 7));
  await assert.rejects(publishCompanionUpdate(f.parameters), /corrupt repository blob/);
  assert.deepEqual(await readFile(join(f.repositoryDirectory, 'stable.json')), currentManifest);
});

test('publication refuses an active process lock and retries after that process is forcibly terminated', async t => {
  const f = await fixture(t);
  await prepareCompanionUpdate(f.parameters); await publishCompanionUpdate(f.parameters);
  const stablePath = join(f.repositoryDirectory, 'stable.json'), before = await readFile(stablePath);
  await writeFile(join(f.app, 'Zoo.Desktop.exe'), 'desktop-after-interrupted-publication');
  const candidate = await prepareCompanionUpdate({ ...f.parameters, installedDirectory: f.packageDirectory, now: 1 });
  const lockPath = join(f.repositoryDirectory, '.publish.lock');
  const terminate = await holdOperationLock(lockPath);
  const lockIdentity = (await stat(lockPath)).ino;
  try {
    await assert.rejects(publishCompanionUpdate(f.parameters), /another update operation holds the lock/);
    assert.deepEqual(await readFile(stablePath), before);
  } finally { await terminate(); }
  assert.ok((await stat(lockPath)).isFile(), 'the terminated worker must leave the lock path in place');
  const result = await publishCompanionUpdate(f.parameters);
  assert.equal(result.releaseId, candidate.payload.releaseId);
  assert.equal((await stat(lockPath)).ino, lockIdentity, 'retries must lock the same file without unlinking it');
  assert.deepEqual(JSON.parse(await readFile(stablePath, 'utf8')), candidate.envelope);
});

test('first signing-key creation refuses an active lock and recovers an empty lock left by a terminated process', async t => {
  const f = await fixture(t);
  await mkdir(f.signingDirectory);
  const lockPath = join(f.signingDirectory, '.key-generation.lock');
  await writeFile(lockPath, '');
  const terminate = await holdOperationLock(lockPath);
  try {
    await assert.rejects(loadOrCreateUpdateSigningKey(f.signingDirectory), /another update operation holds the lock/);
    await assert.rejects(stat(join(f.signingDirectory, 'private-key.pem')), { code: 'ENOENT' });
  } finally { await terminate(); }
  assert.ok((await stat(lockPath)).isFile());
  const created = await loadOrCreateUpdateSigningKey(f.signingDirectory);
  assert.ok(Buffer.from(created.updatePublicKey.modulus, 'base64').length >= 256);
  const original = await readFile(join(f.signingDirectory, 'private-key.pem'));
  await loadOrCreateUpdateSigningKey(f.signingDirectory);
  assert.deepEqual(await readFile(join(f.signingDirectory, 'private-key.pem')), original);
});

test('HTTP delivers public signed metadata and authorized streaming blobs with exact routes, HEAD and ETags', async t => {
  const f = await fixture(t), release = await prepareCompanionUpdate(f.parameters);
  await publishCompanionUpdate(f.parameters);
  const origin = await serve(t, { repositoryDirectory: f.repositoryDirectory });
  for (const path of [COMPANION_UPDATE_MANIFEST_PATH, ...release.payload.files.map(file => COMPANION_UPDATE_BLOB_PREFIX + file.sha256)]) {
    const get = await rawRequest(origin, path), head = await rawRequest(origin, path, 'HEAD');
    assert.equal(get.status, 200); assert.equal(head.status, 200);
    assert.equal(get.headers['cache-control'], 'private, no-store');
    assert.equal(get.headers.vary, 'Cookie, Authorization' + (path.startsWith(COMPANION_UPDATE_BLOB_PREFIX) ? ', Accept-Encoding' : ', X-Zoo-Update-Capabilities'));
    assert.equal(get.headers['content-length'], String(get.bytes.length));
    assert.equal(head.headers['content-length'], get.headers['content-length']); assert.equal(head.bytes.length, 0);
    assert.equal(get.headers['set-cookie'], undefined); assert.equal(get.headers['x-content-type-options'], 'nosniff');
    assert.match(get.headers['content-type'], path === COMPANION_UPDATE_MANIFEST_PATH ? /application\/json/ : /application\/octet-stream/);
    assert.equal(get.headers.etag, `"${sha(get.bytes)}"`);
    const cached = await rawRequest(origin, path, 'GET', { 'if-none-match': get.headers.etag });
    assert.equal(cached.status, 304); assert.equal(cached.bytes.length, 0);
  }
  const manifest = JSON.parse((await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH)).bytes);
  assert.deepEqual(verifyCompanionUpdateEnvelope(manifest, release.updatePublicKey), release.payload);
  for (const file of release.payload.files) {
    const response = await rawRequest(origin, COMPANION_UPDATE_BLOB_PREFIX + file.sha256);
    assert.equal(response.bytes.length, file.bytes); assert.equal(sha(response.bytes), file.sha256);
  }
  const blocked = [COMPANION_UPDATE_MANIFEST_PATH + '/', COMPANION_UPDATE_MANIFEST_PATH + '?file=private-key.pem',
    '/companion/v1/updates/stable.json', '/companion/v1/updates/private-key.pem', '/companion/v1/updates/../private-key.pem',
    '/companion/v1/updates/.publish.lock', '/companion/v1/updates/.publish.lock-journal', '/companion/v1/updates/.key-generation.lock',
    '/companion/v1/updates/%2e%2e/private-key.pem', COMPANION_UPDATE_BLOB_PREFIX + '../private-key.pem',
    COMPANION_UPDATE_BLOB_PREFIX + release.payload.files[0].sha256.toUpperCase(),
    COMPANION_UPDATE_BLOB_PREFIX + '0'.repeat(64), COMPANION_UPDATE_BLOB_PREFIX + release.payload.files[0].sha256 + '/extra'];
  for (const path of blocked) {
    const response = await rawRequest(origin, path);
    assert.equal(response.status, 404, path); assert.doesNotMatch(response.bytes.toString(), /PRIVATE KEY|fixture-only/);
  }
  const wrongMethod = await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH, 'POST');
  assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.allow, 'GET, HEAD');
  assert.equal((await rawRequest(origin, '/unrelated')).status, 418);
  const response = await fetch(origin + COMPANION_UPDATE_BLOB_PREFIX + release.payload.files[1].sha256);
  await response.body.cancel();
  assert.equal((await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH, 'HEAD')).status, 200);
});

test('blob authorization happens before file access, HEAD, conditional responses and Range requests', async t => {
  const f = await fixture(t), release = await prepareCompanionUpdate(f.parameters);
  await publishCompanionUpdate(f.parameters);
  let checks = 0;
  const origin = await serve(t, { repositoryDirectory: f.repositoryDirectory, authorize: request => {
    checks++; return request.headers.authorization === 'Bearer fixture-access';
  } });
  const path = COMPANION_UPDATE_BLOB_PREFIX + release.payload.files[0].sha256;
  for (const [method, headers] of [ ['GET', {}], ['HEAD', {}],
    ['GET', { Range: 'bytes=0-1' }], ['GET', { 'If-None-Match': '*' }],
    ['GET', { Cookie: 'zoo_account=expired', Authorization: 'Bearer invalid' }] ]) {
    const denied = await rawRequest(origin, path, method, headers);
    assert.equal(denied.status, 401); assert.equal(denied.headers['cache-control'], 'no-store');
    assert.equal(denied.headers.etag, undefined);
    if (method === 'HEAD') assert.equal(denied.bytes.length, 0);
    else assert.equal(JSON.parse(denied.bytes).code, 'UPDATE_ACCOUNT_REQUIRED');
  }
  assert.equal(checks, 5);
  const authorized = await rawRequest(origin, path, 'GET', { Authorization: 'Bearer fixture-access' });
  assert.equal(authorized.status, 200); assert.equal(sha(authorized.bytes), release.payload.files[0].sha256);
  assert.equal((await rawRequest(origin, path, 'GET', { Authorization: 'Bearer fixture-access', 'If-None-Match': authorized.headers.etag })).status, 304);
  const closedByDefault = await serve(t, { repositoryDirectory: f.repositoryDirectory, authorize: undefined });
  assert.equal((await rawRequest(closedByDefault, path)).status, 401);
  assert.equal((await rawRequest(closedByDefault, COMPANION_UPDATE_MANIFEST_PATH)).status, 200);
});

test('anonymous signed metadata is rate limited and recovers when its window expires', async t => {
  const f = await fixture(t); await prepareCompanionUpdate(f.parameters); await publishCompanionUpdate(f.parameters);
  let now = 1000000;
  const origin = await serve(t, { repositoryDirectory: f.repositoryDirectory, now: () => now });
  for (let count = 0; count < 60; count++) assert.equal((await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH, 'HEAD')).status, 200);
  const denied = await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH);
  assert.equal(denied.status, 429); assert.equal(denied.headers['retry-after'], '60');
  now += 60000;
  assert.equal((await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH, 'HEAD')).status, 200);
});

test('an unconfigured update source returns an identifiable 404 without an account or cookie', async t => {
  const origin = await serve(t, {}), response = await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH);
  assert.equal(response.status, 404); assert.equal(JSON.parse(response.bytes).code, 'update_unavailable');
  assert.equal(response.headers['set-cookie'], undefined);
});

test('junctions cannot expose arbitrary files through app manifests or the blob route', async t => {
  const f = await fixture(t), release = await prepareCompanionUpdate(f.parameters);
  await publishCompanionUpdate(f.parameters);
  const secrets = join(f.directory, 'secret-files'); await mkdir(secrets);
  const secret = Buffer.from('not allowed outside public update repository'), secretHash = sha(secret);
  await writeFile(join(secrets, secretHash), secret);
  await symlink(secrets, join(f.app, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(prepareCompanionUpdate(f.parameters), /linked/);
  await rm(join(f.app, 'linked'));
  await rename(join(f.repositoryDirectory, 'blobs'), join(f.repositoryDirectory, 'saved-blobs'));
  await symlink(secrets, join(f.repositoryDirectory, 'blobs'), process.platform === 'win32' ? 'junction' : 'dir');
  const origin = await serve(t, { repositoryDirectory: f.repositoryDirectory });
  const response = await rawRequest(origin, COMPANION_UPDATE_BLOB_PREFIX + secretHash);
  assert.equal(response.status, 503); assert.ok(!response.bytes.includes(secret));
  assert.equal((await rawRequest(origin, COMPANION_UPDATE_MANIFEST_PATH)).status, 200);
  assert.equal(release.payload.files.length, 2);
});

test('the standalone publisher can prepare a staged package and publish that exact release only on request', async t => {
  const f = await fixture(t);
  const cli = new URL('../tools/zoo-platform/publish-update.mjs', import.meta.url);
  const { fileURLToPath } = await import('node:url');
  const args = ['--package', f.packageDirectory, '--repository', f.repositoryDirectory, '--signing', f.signingDirectory];
  const prepared = await execute(process.execPath, [fileURLToPath(cli), 'prepare', ...args], { windowsHide: true });
  assert.equal(JSON.parse(prepared.stdout).prepared, true); assert.equal(prepared.stderr, '');
  await assert.rejects(stat(f.repositoryDirectory), { code: 'ENOENT' });
  const published = await execute(process.execPath, [fileURLToPath(cli), 'publish', ...args], { windowsHide: true });
  assert.equal(JSON.parse(published.stdout).published, true); assert.equal(published.stderr, '');
  assert.equal(JSON.parse(prepared.stdout).releaseId, JSON.parse(published.stdout).releaseId);
  assert.doesNotMatch(prepared.stdout + published.stdout, /PRIVATE KEY|privateCredential|modulus|signature/);
});
