import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { createHash, randomBytes, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { COMPANION_UPDATE_MANIFEST_PATH, COMPANION_UPDATE_BLOB_PREFIX, createCompanionUpdateHttp,
  loadOrCreateUpdateSigningKey, prepareCompanionUpdate, publishCompanionUpdate,
  validateCompanionUpdatePayload, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';
import { restorePackagedRuntime } from '../tools/zoo-platform/restore-packaged-runtime.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t, { runtime = false } = {}) {
  const parent = workPath('tmp', 'companion-update-compression');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'case-'));
  const packageDirectory = join(directory, 'package'), app = join(packageDirectory, 'app');
  const repositoryDirectory = join(directory, 'updates'), signingDirectory = join(directory, 'signing');
  await mkdir(app, { recursive: true });
  const contents = { 'Zoo.Desktop.exe': Buffer.from('desktop fixture'),
    'compressible.dat': Buffer.alloc(128 * 1024, 65), 'tiny.dat': Buffer.from('tiny'),
    'random.dat': randomBytes(8192) };
  if (runtime) {
    contents['runtime-layout.json'] = Buffer.from(JSON.stringify({ minimumVersion: '10.0.10', bundledVersion: '10.0.14' }));
    contents['Zoo.Desktop.runtimeconfig.json'] = contents['Zoo.Agent.runtimeconfig.json'] = Buffer.from(JSON.stringify({
      runtimeOptions: { framework: { name: 'Microsoft.NETCore.App', version: '10.0.10' }, rollForward: 'LatestPatch' },
    }));
    for (const name of ['.runtime/dotnet.exe', '.runtime/host/fxr/10.0.14/hostfxr.dll',
      ...['coreclr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll', 'Microsoft.NETCore.App.deps.json',
        'Microsoft.NETCore.App.runtimeconfig.json'].map(file => '.runtime/shared/Microsoft.NETCore.App/10.0.14/' + file)])
      contents[name] = Buffer.from('signed optional runtime fixture: ' + name);
  }
  for (const [name, bytes] of Object.entries(contents)) {
    await mkdir(resolve(app, name, '..'), { recursive: true });
    await writeFile(join(app, name), bytes);
  }
  let server;
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    assert.ok(resolve(directory).startsWith(resolve(parent) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  const parameters = { packageDirectory, repositoryDirectory, signingDirectory, serverUrl: 'http://127.0.0.1:4175' };
  const release = await prepareCompanionUpdate(parameters);
  async function serve() {
    await publishCompanionUpdate(parameters);
    const handler = createCompanionUpdateHttp({ repositoryDirectory,
      authorize: request => request.headers.authorization === 'Bearer fixture-scoped-download' });
    server = createServer(async (request, response) => {
      if (!await handler(request, response, new URL(request.url, 'http://localhost'))) {
        response.writeHead(404); response.end();
      }
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  }
  return { app, contents, directory, parameters, release, serve };
}

// node:http preserves the actual HTTP representation; fetch would decode gzip.
function request(origin, path, { method = 'GET', headers = {}, authorized = true } = {}) {
  return new Promise((resolveRequest, reject) => {
    const request = httpRequest(origin, { path, method, headers: {
      ...(authorized ? { authorization: 'Bearer fixture-scoped-download' } : {}), ...headers,
    } }, response => {
      const chunks = [];
      response.on('data', bytes => chunks.push(bytes)); response.on('error', reject);
      response.on('end', () => resolveRequest({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) }));
    });
    request.on('error', reject); request.end();
  });
}

async function publishBridge(f, { capable = true, selfContained = true } = {}) {
  const packageDirectory = join(f.directory, 'bridge-package'), app = join(packageDirectory, 'app');
  await mkdir(app, { recursive: true });
  for (const name of ['Zoo.Desktop.exe', 'Zoo.Agent.exe', 'Zoo.Update.exe',
    'coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll'])
    await writeFile(join(app, name), 'signed bridge fixture: ' + name);
  const framework = { name: 'Microsoft.NETCore.App', version: '10.0.10' };
  for (const name of ['Zoo.Desktop', 'Zoo.Agent']) await writeFile(join(app, name + '.runtimeconfig.json'),
    JSON.stringify({ runtimeOptions: selfContained ? { includedFrameworks: [framework] } : { framework } }));
  const parameters = { ...f.parameters, packageDirectory, version: '0.1.35' };
  const release = await prepareCompanionUpdate(parameters);
  if (!capable) {
    delete release.payload.capabilities;
    const key = await loadOrCreateUpdateSigningKey(parameters.signingDirectory);
    const payload = Buffer.from(JSON.stringify(release.payload));
    release.envelope = { schemaVersion: 1, payload: payload.toString('base64'),
      signature: sign('RSA-SHA256', payload, key.privateKey).toString('base64') };
    await writeFile(join(app, 'update-installed.json'), JSON.stringify(release.envelope));
  }
  await publishCompanionUpdate(parameters);
  return release;
}

test('old clients receive the signed self-contained bridge until a capable client requests the optional runtime release', async t => {
  const f = await fixture(t, { runtime: true }), bridge = await publishBridge(f);
  const stablePath = join(f.parameters.repositoryDirectory, 'stable.json');
  const bridgeBytes = Buffer.concat([await readFile(stablePath), Buffer.from('\n')]);
  await writeFile(stablePath, bridgeBytes);
  const modern = await prepareCompanionUpdate({ ...f.parameters, version: '0.1.36' });
  const origin = await f.serve(), capability = { 'X-Zoo-Update-Capabilities': 'optional-runtime-v1' };
  const oldResponse = await request(origin, COMPANION_UPDATE_MANIFEST_PATH);
  assert.deepEqual(oldResponse.bytes, bridgeBytes, 'bridge retains the original signed envelope bytes');
  assert.deepEqual(JSON.parse(oldResponse.bytes), bridge.envelope);
  assert.equal(oldResponse.headers.vary, 'Cookie, Authorization, X-Zoo-Update-Capabilities');
  for (const value of ['optional-runtime-v1', 'gzip-v1, optional-runtime-v1', ' optional-runtime-v1 ']) {
    const response = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, { headers: { 'X-Zoo-Update-Capabilities': value } });
    assert.deepEqual(JSON.parse(response.bytes), modern.envelope);
    assert.notEqual(response.headers.etag, oldResponse.headers.etag);
  }
  for (const value of ['optional-runtime-v10', 'optional-runtime-v1-suffix', 'gzip-v1']) {
    const response = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, { headers: { 'X-Zoo-Update-Capabilities': value } });
    assert.deepEqual(JSON.parse(response.bytes), bridge.envelope);
  }
  const conditional = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, {
    headers: { ...capability, 'If-None-Match': oldResponse.headers.etag } });
  assert.equal(conditional.status, 200, 'legacy ETag cannot hide the modern feed');
  const head = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, { method: 'HEAD', headers: capability });
  assert.equal(head.status, 200); assert.equal(head.bytes.length, 0);
  const next = await prepareCompanionUpdate({ ...f.parameters, version: '0.1.37' });
  await publishCompanionUpdate(f.parameters);
  assert.deepEqual(await readFile(join(f.parameters.repositoryDirectory, 'bridge.json')), bridgeBytes);
  const newer = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, { headers: capability });
  assert.deepEqual(JSON.parse(newer.bytes), next.envelope);
  const core = bridge.payload.files.find(file => file.path === 'coreclr.dll');
  const blob = await request(origin, COMPANION_UPDATE_BLOB_PREFIX + core.sha256);
  assert.equal(blob.status, 200); assert.equal(sha(blob.bytes), core.sha256, 'old bridge runtime blobs remain downloadable');
});

test('optional runtime publication refuses an incapable or framework-dependent bridge without replacing the old feed', async t => {
  for (const options of [{ capable: false }, { selfContained: false }]) {
    const f = await fixture(t, { runtime: true }); await publishBridge(f, options);
    const stablePath = join(f.parameters.repositoryDirectory, 'stable.json'), before = await readFile(stablePath);
    await prepareCompanionUpdate({ ...f.parameters, version: '0.1.36' });
    await assert.rejects(publishCompanionUpdate(f.parameters), /runtime bridge/);
    assert.deepEqual(await readFile(stablePath), before);
    await assert.rejects(readFile(join(f.parameters.repositoryDirectory, 'bridge.json')), { code: 'ENOENT' });
  }
});

test('a bridge cannot have the same version as the optional release or be modified after publication', async t => {
  const f = await fixture(t, { runtime: true }); await publishBridge(f);
  const stablePath = join(f.parameters.repositoryDirectory, 'stable.json'), before = await readFile(stablePath);
  await prepareCompanionUpdate({ ...f.parameters, version: '0.1.35' });
  await assert.rejects(publishCompanionUpdate(f.parameters), /runtime bridge must be a capable older/);
  assert.deepEqual(await readFile(stablePath), before);
  await prepareCompanionUpdate({ ...f.parameters, version: '0.1.36' }); await publishCompanionUpdate(f.parameters);
  const saved = await readFile(stablePath);
  await writeFile(join(f.parameters.repositoryDirectory, 'bridge.json'), saved);
  await prepareCompanionUpdate({ ...f.parameters, version: '0.1.37' });
  await assert.rejects(publishCompanionUpdate(f.parameters), /runtime bridge must be a capable older/);
  assert.deepEqual(await readFile(stablePath), saved);
});

test('gzip blob transport reduces actual network bytes and decodes to the signed content length and SHA256', async t => {
  const f = await fixture(t), origin = await f.serve();
  const file = f.release.payload.files.find(file => file.path === 'compressible.dat');
  const path = COMPANION_UPDATE_BLOB_PREFIX + file.sha256;
  const plain = await request(origin, path);
  const gzip = await request(origin, path, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(plain.status, 200); assert.equal(gzip.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(gzip.headers.vary, 'Cookie, Authorization, Accept-Encoding');
  assert.equal(gzip.headers['content-length'], String(gzip.bytes.length));
  assert.ok(gzip.bytes.length < file.bytes / 10, 'wire bytes must be compressed, rather than a gzip header on an original body');
  assert.notDeepEqual(gzip.bytes, plain.bytes);
  const decoded = gunzipSync(gzip.bytes);
  assert.equal(decoded.length, file.bytes); assert.equal(sha(decoded), file.sha256);
  assert.deepEqual(decoded, plain.bytes); assert.deepEqual(decoded, f.contents[file.path]);
  const manifest = await request(origin, COMPANION_UPDATE_MANIFEST_PATH, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(manifest.headers['content-encoding'], undefined);
  assert.deepEqual(verifyCompanionUpdateEnvelope(JSON.parse(manifest.bytes), f.release.updatePublicKey), f.release.payload);
});

test('downloads and newer manifests reuse existing gzip content without recompressing unchanged files', async t => {
  const f = await fixture(t), origin = await f.serve();
  const file = f.release.payload.files.find(file => file.path === 'compressible.dat');
  const cached = join(f.parameters.repositoryDirectory, 'compressed', file.sha256 + '.gz');
  const receipt = cached + '.json';
  const markedTime = new Date('2001-01-01T00:00:00Z');
  for (const path of [cached, receipt]) await utimes(path, markedTime, markedTime);
  const before = await readFile(cached);
  for (const method of ['GET', 'HEAD', 'GET']) {
    const response = await request(origin, COMPANION_UPDATE_BLOB_PREFIX + file.sha256,
      { method, headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(response.status, 200); assert.equal(response.headers['content-encoding'], 'gzip');
    if (method === 'GET') assert.deepEqual(response.bytes, before);
  }
  await prepareCompanionUpdate({ ...f.parameters, version: '0.1.2' });
  await publishCompanionUpdate(f.parameters);
  assert.deepEqual(await readFile(cached), before);
  for (const path of [cached, receipt])
    assert.equal((await stat(path)).mtimeMs, markedTime.getTime(), 'An unchanged cached representation must not be rewritten');
});

test('gzip negotiation honors explicit q=0, identity clients, and skips small or incompressible blobs', async t => {
  const f = await fixture(t), origin = await f.serve();
  const compressed = f.release.payload.files.find(file => file.path === 'compressible.dat');
  const path = COMPANION_UPDATE_BLOB_PREFIX + compressed.sha256;
  for (const encoding of [undefined, 'identity', 'br', 'gzip;q=0', '*;q=1, gzip;q=0', 'gzip;q=0, *;q=1', 'gzip;q=garbage']) {
    const response = await request(origin, path, { headers: encoding === undefined ? {} : { 'Accept-Encoding': encoding } });
    assert.equal(response.status, 200, encoding); assert.equal(response.headers['content-encoding'], undefined, encoding);
    assert.equal(response.bytes.length, compressed.bytes); assert.equal(sha(response.bytes), compressed.sha256);
  }
  for (const encoding of ['gzip;q=0.5', 'GZIP', '*;q=1']) {
    const response = await request(origin, path, { headers: { 'Accept-Encoding': encoding } });
    assert.equal(response.headers['content-encoding'], 'gzip', encoding);
    assert.equal(sha(gunzipSync(response.bytes)), compressed.sha256);
  }
  for (const name of ['tiny.dat', 'random.dat']) {
    const file = f.release.payload.files.find(file => file.path === name);
    const response = await request(origin, COMPANION_UPDATE_BLOB_PREFIX + file.sha256, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(response.status, 200); assert.equal(response.headers['content-encoding'], undefined);
    assert.equal(response.bytes.length, file.bytes); assert.equal(sha(response.bytes), file.sha256);
  }
});

test('gzip HEAD and conditional ETags describe the selected representation while anonymous requests remain unauthorized', async t => {
  const f = await fixture(t), origin = await f.serve();
  const file = f.release.payload.files.find(file => file.path === 'compressible.dat');
  const path = COMPANION_UPDATE_BLOB_PREFIX + file.sha256;
  const plain = await request(origin, path), gzip = await request(origin, path, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(plain.headers.etag, `"${file.sha256}"`); assert.equal(gzip.headers.etag, `"${file.sha256}-gzip"`);
  const head = await request(origin, path, { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(head.status, 200); assert.equal(head.bytes.length, 0);
  assert.equal(head.headers['content-length'], gzip.headers['content-length']);
  assert.equal(head.headers['content-encoding'], 'gzip'); assert.equal(head.headers.etag, gzip.headers.etag);
  const cached = await request(origin, path, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gzip.headers.etag } });
  assert.equal(cached.status, 304); assert.equal(cached.bytes.length, 0);
  assert.equal(cached.headers['content-length'], undefined); assert.equal(cached.headers.etag, gzip.headers.etag);
  assert.equal((await request(origin, path, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': plain.headers.etag } })).status, 200);
  assert.equal((await request(origin, path, { headers: { 'If-None-Match': gzip.headers.etag } })).status, 200);
  for (const method of ['GET', 'HEAD']) {
    const denied = await request(origin, path, { method, authorized: false,
      headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gzip.headers.etag } });
    assert.equal(denied.status, 401); assert.equal(denied.headers.etag, undefined);
    assert.equal(denied.headers['content-encoding'], undefined);
    if (method === 'HEAD') assert.equal(denied.bytes.length, 0);
  }
});

test('optional runtime metadata and its complete file set are covered by the signed envelope', async t => {
  const f = await fixture(t, { runtime: true });
  assert.deepEqual(f.release.payload.runtime, { minimumVersion: '10.0.10', bundledVersion: '10.0.14' });
  assert.deepEqual(verifyCompanionUpdateEnvelope(f.release.envelope, f.release.updatePublicKey), f.release.payload);
  assert.ok(f.release.payload.files.some(file => file.path === '.runtime/shared/Microsoft.NETCore.App/10.0.14/coreclr.dll'));
  assert.ok(f.release.payload.files.some(file => file.path === 'runtime-layout.json'));
  await publishCompanionUpdate(f.parameters);
  const changed = structuredClone(f.release.payload); changed.runtime.minimumVersion = '10.0.0';
  assert.throws(() => verifyCompanionUpdateEnvelope({ ...f.release.envelope,
    payload: Buffer.from(JSON.stringify(changed)).toString('base64') }, f.release.updatePublicKey), /signature/);
});

test('missing declarations, incomplete layouts and invalid runtime versions are rejected before signing or verification', async t => {
  const f = await fixture(t, { runtime: true });
  const key = await loadOrCreateUpdateSigningKey(f.parameters.signingDirectory);
  function envelope(payload) {
    const bytes = Buffer.from(JSON.stringify(payload));
    return { schemaVersion: 1, payload: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, key.privateKey).toString('base64') };
  }
  const missing = structuredClone(f.release.payload); delete missing.runtime;
  assert.throws(() => validateCompanionUpdatePayload(missing), /unsigned runtime declaration/);
  assert.throws(() => verifyCompanionUpdateEnvelope(envelope(missing), key.publicKey), /unsigned runtime declaration/);
  for (const file of f.release.payload.files.filter(file => file.path.startsWith('.runtime/') || /runtimeconfig\.json$|runtime-layout\.json$/.test(file.path))) {
    const incomplete = structuredClone(f.release.payload); incomplete.files = incomplete.files.filter(item => item.path !== file.path);
    assert.throws(() => verifyCompanionUpdateEnvelope(envelope(incomplete), key.publicKey), /incomplete runtime layout/, file.path);
  }
  for (const runtime of [null, {}, { minimumVersion: '10.0.10' }, { bundledVersion: '10.0.14' },
    { minimumVersion: '10.0.10', bundledVersion: '10.0.9' }, { minimumVersion: '10.0.10', bundledVersion: '11.0.14' },
    { minimumVersion: '10.1.10', bundledVersion: '10.0.14' }, { minimumVersion: '10.0.010', bundledVersion: '10.0.14' },
    { minimumVersion: '10.0.10-preview', bundledVersion: '10.0.14' }]) {
    const invalid = { ...f.release.payload, runtime };
    assert.throws(() => verifyCompanionUpdateEnvelope(envelope(invalid), key.publicKey), /runtime versions/);
  }
  await rm(join(f.app, 'runtime-layout.json'));
  await assert.rejects(prepareCompanionUpdate(f.parameters), /unsigned runtime declaration/);
  await writeFile(join(f.app, 'runtime-layout.json'), JSON.stringify({ minimumVersion: '10.0.10', bundledVersion: '10.0.14' }));
  await rm(join(f.app, '.runtime/host/fxr/10.0.14/hostfxr.dll'));
  await assert.rejects(prepareCompanionUpdate(f.parameters), /incomplete runtime layout/);
  const saved = JSON.parse(await readFile(join(f.app, 'update-installed.json'), 'utf8'));
  assert.deepEqual(saved, f.release.envelope, 'rejected package preparation must retain the previous signed manifest');
});

async function pruneFixtureRuntime(f) {
  const path = resolve(f.app, '.runtime');
  assert.ok(path.startsWith(resolve(f.directory) + sep));
  await rm(path, { recursive: true });
}

test('an initialized package restores only its optional runtime from verified blobs and reuses that restored build', async t => {
  const f = await fixture(t, { runtime: true }); await publishCompanionUpdate(f.parameters);
  const business = new Map();
  for (const file of f.release.payload.files.filter(file => !file.path.startsWith('.runtime/')))
    business.set(file.path, await readFile(join(f.app, file.path)));
  const metadata = await readFile(join(f.app, 'update-installed.json'));
  await pruneFixtureRuntime(f);
  const restored = await restorePackagedRuntime(f.parameters.packageDirectory, f.parameters.repositoryDirectory);
  const runtimeFiles = f.release.payload.files.filter(file => file.path.startsWith('.runtime/'));
  assert.equal(restored, runtimeFiles.length);
  for (const file of runtimeFiles) {
    const bytes = await readFile(join(f.app, file.path));
    assert.equal(bytes.length, file.bytes); assert.equal(sha(bytes), file.sha256);
  }
  assert.equal(await restorePackagedRuntime(f.parameters.packageDirectory, f.parameters.repositoryDirectory), 0);
  for (const [path, bytes] of business) assert.deepEqual(await readFile(join(f.app, path)), bytes, path);
  assert.deepEqual(await readFile(join(f.app, 'update-installed.json')), metadata);
  const reused = await publishCompanionUpdate(f.parameters);
  assert.equal(reused.addedFiles, 0); assert.equal(reused.reusedFiles, f.release.payload.files.length);
  assert.equal(reused.build, f.release.payload.build); assert.equal(reused.releaseId, f.release.payload.releaseId);
});

test('optional runtime restoration refuses a damaged repository blob or changed existing target', async t => {
  const f = await fixture(t, { runtime: true }); await publishCompanionUpdate(f.parameters);
  const file = f.release.payload.files.find(file => file.path === '.runtime/dotnet.exe');
  const target = join(f.app, file.path), source = join(f.parameters.repositoryDirectory, 'blobs', file.sha256);
  const original = await readFile(source), tampered = Buffer.from(original); tampered[0] ^= 1;
  await writeFile(target, tampered);
  await assert.rejects(restorePackagedRuntime(f.parameters.packageDirectory, f.parameters.repositoryDirectory), /Existing optional runtime differs/);
  assert.deepEqual(await readFile(target), tampered, 'an altered target must not be overwritten');
  await pruneFixtureRuntime(f); await writeFile(source, tampered);
  await assert.rejects(restorePackagedRuntime(f.parameters.packageDirectory, f.parameters.repositoryDirectory), /repository blob differs/);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
  assert.deepEqual(await readFile(join(f.app, 'Zoo.Desktop.exe')), f.contents['Zoo.Desktop.exe']);
});

test('optional runtime restoration rejects linked destination directories and repository blob paths', async t => {
  const f = await fixture(t, { runtime: true }); await publishCompanionUpdate(f.parameters);
  const outside = join(f.directory, 'outside-runtime'); await mkdir(outside);
  const sentinel = join(outside, 'preserve.txt'); await writeFile(sentinel, 'outside stays unchanged');
  await pruneFixtureRuntime(f);
  const runtime = join(f.app, '.runtime');
  await symlink(outside, runtime, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(restorePackagedRuntime(f.parameters.packageDirectory, f.parameters.repositoryDirectory), /contains a link/);
    assert.equal(await readFile(sentinel, 'utf8'), 'outside stays unchanged');
  } finally { await unlink(runtime); }
  const blobs = join(f.parameters.repositoryDirectory, 'blobs');
  const file = f.release.payload.files.find(file => file.path === '.runtime/dotnet.exe');
  const outsideBlobs = join(f.directory, 'outside-blobs'); await mkdir(outsideBlobs);
  await writeFile(join(outsideBlobs, file.sha256), f.contents[file.path]);
  const fakeRepository = join(f.directory, 'linked-repository'); await mkdir(fakeRepository);
  const linkedBlobs = join(fakeRepository, 'blobs');
  await symlink(outsideBlobs, linkedBlobs, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(restorePackagedRuntime(f.parameters.packageDirectory, fakeRepository), /contains a link/);
    assert.deepEqual(await readFile(join(outsideBlobs, file.sha256)), f.contents[file.path]);
    assert.deepEqual(await readFile(join(blobs, file.sha256)), f.contents[file.path]);
  } finally { await unlink(linkedBlobs); }
});
