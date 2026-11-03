import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve, sep } from 'node:path';
import { workPath } from '../tools/maintenance/work-root.mjs';
import { createCompanionUpdateHttp, prepareCompanionUpdate, publishCompanionUpdate,
  COMPANION_UPDATE_BLOB_PREFIX, COMPANION_UPDATE_MANIFEST_PATH } from '../lib/companion-updates.mjs';
import { issueCompanionUpdateAccess, verifyCompanionUpdateAccess } from '../lib/companion-update-access.mjs';

const execute = promisify(execFile);
const root = workPath('tmp', 'companion-update-stall');
let directory, driver;
const options = { skip: process.platform !== 'win32', timeout: 30000 };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

before(async () => {
  if (process.platform !== 'win32') return;
  await mkdir(root, { recursive: true });
  directory = await mkdtemp(join(root, 'transport-'));
  if (process.env.ZOO_UPDATE_TEST_DRIVER) { driver = resolve(process.env.ZOO_UPDATE_TEST_DRIVER); return; }
  const output = join(directory, 'driver');
  await execute('dotnet', ['build', resolve('tools/zoo-platform/tests/Zoo.Update.Transport.Tests/Zoo.Update.Transport.Tests.csproj'),
    '--nologo', '-v:q', '-o', output, `-p:BaseIntermediateOutputPath=${join(directory, 'obj')}${sep}`],
  { windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
  driver = join(output, 'Zoo.Update.Transport.Tests.dll');
}, { timeout: 65000 });

after(async () => {
  if (!directory) return;
  assert.ok(resolve(directory).startsWith(resolve(root) + sep));
  await rm(directory, { recursive: true, force: true });
});

async function fixture(name, run, { optionalRuntime = false } = {}) {
  const base = join(directory, name), installed = join(base, 'installed'), candidate = join(base, 'candidate');
  const repositoryDirectory = join(base, 'repository'), signingDirectory = join(base, 'signing');
  const secret = 'transport-fixture-update-secret-1234567890';
  const access = issueCompanionUpdateAccess({ secret, accountId: 'transport-fixture' });
  const staleAccess = issueCompanionUpdateAccess({ secret, accountId: 'transport-fixture' });
  const renewedAccess = issueCompanionUpdateAccess({ secret, accountId: 'transport-fixture' });
  const requests = [];
  let anonymousRequested = false;
  const fault = { path: '', mode: '' };
  const authorize = request => Boolean(verifyCompanionUpdateAccess(
    request.headers.authorization?.replace(/^Bearer /, ''), { secret }));
  const handler = createCompanionUpdateHttp({ repositoryDirectory, authorize });
  let release;
  const server = createServer(async (request, response) => {
    try {
      const suppliedAccess = request.headers.authorization?.replace(/^Bearer /, '');
      const observed = { path: request.url, authorized: authorize(request), bodyBytes: 0, acceptEncoding: request.headers['accept-encoding'],
        capabilities: request.headers['x-zoo-update-capabilities'],
        accessKind: suppliedAccess === staleAccess.token ? 'stale' : suppliedAccess === renewedAccess.token ? 'renewed'
          : suppliedAccess === access.token ? 'initial' : 'anonymous' };
      requests.push(observed);
      // Keep the existing identity fault cases stable. Compression cases below
      // explicitly encode the same signed endpoint bytes and inspect negotiation.
      request.headers['accept-encoding'] = 'identity';
      const write = response.write, end = response.end;
      response.write = function (chunk, ...args) { observed.bodyBytes += Buffer.byteLength(chunk); return write.call(this, chunk, ...args); };
      response.end = function (chunk, ...args) {
        if (chunk && typeof chunk !== 'function') observed.bodyBytes += Buffer.byteLength(chunk);
        return end.call(this, chunk, ...args);
      };
      if (request.url === fault.path && fault.mode && fault.remaining !== 0) {
        if (fault.remaining !== undefined) fault.remaining--;
        if (!authorize(request)) { response.writeHead(401); response.end(); return; }
        if (fault.mode === 'unauthorized' || fault.mode === 'forbidden') { response.writeHead(fault.mode === 'forbidden' ? 403 : 401); response.end(); return; }
        if (fault.mode === 'access-rotation') {
          if (suppliedAccess === staleAccess.token) { response.writeHead(fault.status); response.end(); return; }
          if (!await handler(request, response, new URL(request.url, 'http://localhost'))) { response.writeHead(404); response.end(); }
          return;
        }
        if (fault.mode === 'redirect') { response.writeHead(302, { Location: '/must-not-follow' }); response.end(); return; }
        const content = request.url === COMPANION_UPDATE_MANIFEST_PATH
          ? await readFile(join(repositoryDirectory, 'stable.json'))
          : await readFile(join(repositoryDirectory, 'blobs', request.url.slice(COMPANION_UPDATE_BLOB_PREFIX.length)));
        if (fault.mode.startsWith('gzip') || fault.mode.startsWith('encoding')) {
          const expanded = Buffer.from(content);
          if (fault.mode === 'gzip-hash') expanded[0] ^= 1;
          let body = gzipSync(fault.mode === 'gzip-bomb' ? Buffer.alloc(content.length + 1, 0x42)
            : fault.mode === 'gzip-manifest-bomb' ? Buffer.alloc(4 * 1024 * 1024 + 1, 0x42) : expanded,
            fault.mode === 'gzip-slow' ? { level: 0 } : {});
          if (fault.mode === 'gzip-format') body = Buffer.from('invalid gzip body');
          if (fault.mode === 'gzip-crc') body[body.length - 8] ^= 1;
          if (fault.mode === 'gzip-trailer') body = body.subarray(0, body.length - 3);
          const encoding = fault.mode === 'encoding-unknown' ? 'br' : fault.mode === 'encoding-multiple' ? 'gzip, identity' : 'gzip';
          response.writeHead(200, { 'Content-Encoding': encoding, ...(fault.mode === 'gzip-chunked' ? {} : { 'Content-Length': body.length }) });
          if (fault.mode === 'gzip-stall' || fault.mode === 'gzip-truncate') {
            response.write(body.subarray(0, Math.max(1, Math.floor(body.length / 2))));
            if (fault.mode === 'gzip-truncate') setTimeout(() => response.destroy(), 25);
          } else if (fault.mode === 'gzip-slow') {
            let offset = 0, timer;
            const send = () => {
              const chunk = body.subarray(offset, offset + 4096); offset += chunk.length; response.write(chunk);
              if (offset === body.length) response.end(); else timer = setTimeout(send, 80);
            };
            response.once('close', () => clearTimeout(timer)); send();
          } else response.end(body);
          return;
        }
        response.writeHead(200, { 'Content-Length': content.length + (fault.mode === 'length' ? 1 : 0) });
        if (fault.mode === 'hash') { const changed = Buffer.from(content); changed[0] ^= 1; response.end(changed); }
        else if (fault.mode === 'length') response.end(content);
        else if (fault.mode === 'slow') {
          let offset = 0, timer;
          const send = () => {
            const chunk = content.subarray(offset, offset + 4096); offset += chunk.length;
            response.write(chunk);
            if (offset === content.length) response.end();
            else timer = setTimeout(send, 80);
          };
          response.once('close', () => clearTimeout(timer)); send();
        }
        else {
          response.write(content.subarray(0, Math.max(1, Math.floor(content.length / 2))));
          if (fault.mode === 'truncate') setTimeout(() => response.destroy(), 25);
          // stall deliberately keeps a valid, partially received body open.
        }
        return;
      }
      if (!await handler(request, response, new URL(request.url, 'http://localhost'))) {
        response.writeHead(404); response.end();
      }
    } catch { response.destroy(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const shared = Buffer.from('unchanged content reused locally');
    const files = { 'Zoo.Desktop.exe': Buffer.from('new signed desktop fixture'),
      'a-completed.dat': Buffer.alloc(8192, 0x41), 'z-pending.dat': Buffer.alloc(32768, 0x5a), 'shared.dat': shared };
    if (optionalRuntime) {
      const runtime = { minimumVersion: '10.0.0', bundledVersion: '10.0.10' };
      const config = Buffer.from(JSON.stringify({ runtimeOptions: { tfm: 'net10.0', rollForward: 'LatestPatch',
        framework: { name: 'Microsoft.NETCore.App', version: runtime.minimumVersion } } }));
      files['Zoo.Desktop.runtimeconfig.json'] = config;
      files['Zoo.Agent.runtimeconfig.json'] = config;
      files['runtime-layout.json'] = Buffer.from(JSON.stringify(runtime));
      const framework = `.runtime/shared/Microsoft.NETCore.App/${runtime.bundledVersion}/`;
      for (const path of ['.runtime/dotnet.exe', `.runtime/host/fxr/${runtime.bundledVersion}/hostfxr.dll`,
        ...['coreclr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll', 'Microsoft.NETCore.App.deps.json',
          'Microsoft.NETCore.App.runtimeconfig.json'].map(name => framework + name)])
        files[path] = Buffer.from('signed optional fixture asset: ' + path);
    }
    await mkdir(join(installed, 'app'), { recursive: true });
    await mkdir(join(candidate, 'app'), { recursive: true });
    await writeFile(join(installed, 'app', 'Zoo.Desktop.exe'), 'old signed desktop fixture');
    await writeFile(join(installed, 'app', 'shared.dat'), shared);
    const parameters = { repositoryDirectory, signingDirectory, serverUrl: `http://127.0.0.1:${server.address().port}` };
    await prepareCompanionUpdate({ ...parameters, packageDirectory: installed, now: 1000 });
    for (const [path, bytes] of Object.entries(files)) {
      await mkdir(dirname(join(candidate, 'app', path)), { recursive: true });
      await writeFile(join(candidate, 'app', path), bytes);
    }
    release = await prepareCompanionUpdate({ ...parameters, packageDirectory: candidate, installedDirectory: installed, now: 1001 });
    await publishCompanionUpdate({ ...parameters, packageDirectory: candidate });
    const runDriver = async (operation = 'prepare', idle = 200, request = 200, { accessSequence, anonymous = false } = {}) => {
      anonymousRequested ||= anonymous;
      const result = await execute('dotnet', [driver, installed, operation, String(idle), String(request)], {
        windowsHide: true, timeout: 6000, env: { ...process.env, ZOO_TEST_UPDATE_ACCESS: access.token,
          ZOO_TEST_UPDATE_ACCESS_SEQUENCE: JSON.stringify(accessSequence ?? null),
          ZOO_TEST_UPDATE_ANONYMOUS: String(anonymous) }, maxBuffer: 1024 * 1024 });
      return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    };
    const ready = join(installed, '.update', 'ready');
    const assertNotReady = async () => {
      await assert.rejects(readFile(join(ready, 'update.json')), { code: 'ENOENT' });
      await assert.rejects(readFile(join(ready, 'download.part')), { code: 'ENOENT' });
    };
    await run({ fault, files, requests, runDriver, ready, assertNotReady, release, installed,
      access: access.token, staleAccess: staleAccess.token, renewedAccess: renewedAccess.token,
      pathFor: name => COMPANION_UPDATE_BLOB_PREFIX + sha(files[name]) });
    assert.ok(requests.every(request => request.accessKind === 'anonymous' ? anonymousRequested && !request.authorized : request.authorized),
      'Every supplied fixture capability is scoped and signature-valid; explicitly anonymous requests remain unauthorized');
    assert.ok(requests.every(request => request.capabilities === 'optional-runtime-v1'),
      'The actual NET transport must identify clients that can safely install the optional runtime layout');
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
}

test('NET update cancels promptly after a blob sends partial body then stalls', options, async () => {
  await fixture('cancel', async ({ fault, runDriver, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'stall';
    const result = await runDriver('cancel', 30000, 30000);
    assert.equal(result.status, 'cancelled', JSON.stringify(result));
    assert.ok(result.cancelScheduled && result.elapsedMs < 2000, JSON.stringify(result));
    await assertNotReady();
  });
});

test('NET update bounds stalled manifest bodies and blob bodies without caller cancellation', options, async () => {
  for (const phase of ['manifest', 'blob']) await fixture('deadline-' + phase, async ({ fault, runDriver, pathFor, assertNotReady }) => {
    fault.path = phase === 'manifest' ? COMPANION_UPDATE_MANIFEST_PATH : pathFor('z-pending.dat'); fault.mode = 'stall';
    const result = await runDriver(phase === 'manifest' ? 'check' : 'prepare');
    assert.equal(result.status, 'error', JSON.stringify(result));
    assert.ok(result.deadlineOverridesAvailable && result.elapsedMs < 3000, JSON.stringify(result));
    assert.match(result.message, /超时|中断|重试/);
    await assertNotReady();
  });
});

test('NET signed update downloads changes, verifies every file and reuses completed content on retry', options, async () => {
  await fixture('complete', async ({ files, requests, runDriver, ready, pathFor }) => {
    const first = await runDriver();
    assert.equal(first.status, 'ready', JSON.stringify(first));
    const downloaded = Object.entries(files).filter(([name]) => name !== 'shared.dat').reduce((total, [, value]) => total + value.length, 0);
    assert.equal(first.downloaded, downloaded);
    assert.equal(requests.filter(request => request.path === pathFor('shared.dat')).length, 0);
    for (const [name, bytes] of Object.entries(files)) assert.deepEqual(await readFile(join(ready, 'app', name)), bytes);
    const before = requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).length;
    const retry = await runDriver();
    assert.equal(retry.status, 'ready'); assert.equal(retry.downloaded, 0);
    assert.equal(requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).length, before);
  });
});

test('NET signed update omits the entire optional runtime when compatible system .NET is available', options, async () => {
  await fixture('system-runtime', async ({ files, requests, runDriver, ready, pathFor, release }) => {
    assert.deepEqual(release.payload.runtime, { minimumVersion: '10.0.0', bundledVersion: '10.0.10' });
    const runtimeFiles = Object.keys(files).filter(path => path.startsWith('.runtime/'));
    assert.equal(runtimeFiles.length, 7, 'The signed feed still contains every mandatory optional runtime blob');
    const expectedDownload = Object.entries(files).filter(([path]) => !path.startsWith('.runtime/') && path !== 'shared.dat')
      .filter(([, bytes], index, entries) => entries.findIndex(([, other]) => sha(other) === sha(bytes)) === index)
      .reduce((sum, [, bytes]) => sum + bytes.length, 0);
    const checked = await runDriver('check');
    assert.equal(checked.status, 'ready', JSON.stringify(checked));
    assert.equal(checked.useGlobal, true, 'This real system-runtime path requires a compatible registered Windows x64 .NET 10 installation');
    assert.equal(checked.checkDownloadBytes, expectedDownload, 'Check excludes runtime and duplicate content from the network estimate');
    const result = await runDriver();
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.equal(result.useGlobal, true); assert.equal(result.checkDownloadBytes, expectedDownload);
    assert.equal(result.downloaded, expectedDownload);
    assert.equal(result.progressEvents.at(-1).totalBytes, expectedDownload);
    assert.equal(result.progressEvents.at(-1).preparedBytes, Object.entries(files).filter(([path]) => !path.startsWith('.runtime/'))
      .reduce((sum, [, bytes]) => sum + bytes.length, 0));
    assert.ok(result.progressEvents.every(event => !event.fileName.startsWith('.runtime/')), 'No runtime appears in preparation/download progress');
    for (const path of runtimeFiles) {
      assert.equal(requests.filter(request => request.path === pathFor(path)).length, 0, 'Optional runtime blob was not requested: ' + path);
      await assert.rejects(readFile(join(ready, 'app', path)), { code: 'ENOENT' });
    }
    for (const [path, bytes] of Object.entries(files).filter(([path]) => !path.startsWith('.runtime/')))
      assert.deepEqual(await readFile(join(ready, 'app', path)), bytes, 'Business file retained its signed bytes: ' + path);
    assert.ok(await readFile(join(ready, 'update.json')), 'The complete selected deployment is ready');
  }, { optionalRuntime: true });
});

test('NET update keeps verified files after a disconnected blob and completes the retry', options, async () => {
  await fixture('retry', async ({ fault, files, requests, runDriver, ready, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'truncate';
    const failed = await runDriver();
    assert.equal(failed.status, 'error', JSON.stringify(failed));
    assert.equal(requests.filter(request => request.path === fault.path).length, 3, 'Disconnected transfers have a bounded three-attempt retry');
    assert.equal(failed.downloaded, requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).reduce((sum, request) => sum + request.bodyBytes, 0));
    assert.equal(failed.progressEvents.filter(event => event.phase === 'retrying').length, 2);
    await assertNotReady();
    assert.deepEqual(await readFile(join(ready, 'app', 'a-completed.dat')), files['a-completed.dat']);
    const completedRequests = requests.filter(request => request.path === pathFor('a-completed.dat')).length;
    fault.mode = '';
    const retry = await runDriver();
    assert.equal(retry.status, 'ready', JSON.stringify(retry));
    assert.equal(retry.downloaded, files['z-pending.dat'].length);
    assert.equal(requests.filter(request => request.path === pathFor('a-completed.dat')).length, completedRequests);
    assert.deepEqual(await readFile(join(ready, 'app', 'z-pending.dat')), files['z-pending.dat']);
  });
});

test('NET update automatically retries a transient disconnected blob and verifies the replacement', options, async () => {
  await fixture('automatic-retry', async ({ fault, files, requests, runDriver, ready, pathFor }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'truncate'; fault.remaining = 1;
    const result = await runDriver();
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.equal(requests.filter(request => request.path === fault.path).length, 2);
    assert.equal(requests.filter(request => request.path === pathFor('a-completed.dat')).length, 1);
    const actualBytes = requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).reduce((sum, request) => sum + request.bodyBytes, 0);
    assert.equal(result.downloaded, actualBytes, 'Network progress includes bytes actually received from both attempts');
    assert.equal(result.progressEvents.at(-1).totalBytes, actualBytes, 'Retry totals include the discarded partial body');
    assert.equal(result.progressEvents.filter(event => event.phase === 'retrying').length, 1);
    assert.ok(result.progressEvents.every((event, index, events) => event.completedBytes <= event.totalBytes &&
      (!index || event.completedBytes >= events[index - 1].completedBytes)), 'Actual network progress never rolls back or exceeds its adjusted total');
    for (const [name, bytes] of Object.entries(files)) assert.deepEqual(await readFile(join(ready, 'app', name)), bytes);
  });
});

test('NET update rejects redirects without retrying or following them', options, async () => {
  await fixture('reject-redirect', async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'redirect';
    const result = await runDriver();
    assert.equal(result.status, 'error', JSON.stringify(result));
    assert.match(result.message, /无效响应/);
    assert.equal(requests.filter(request => request.path === fault.path).length, 1);
    assert.equal(requests.filter(request => request.path === '/must-not-follow').length, 0);
    await assertNotReady();
  });
});

test('NET update refreshes rejected manifest access from the existing login without interactive authentication', options, async () => {
  for (const status of [401, 403]) await fixture('refresh-manifest-' + status,
    async ({ fault, requests, runDriver, staleAccess, renewedAccess, release }) => {
      fault.path = COMPANION_UPDATE_MANIFEST_PATH; fault.mode = 'access-rotation'; fault.status = status;
      const result = await runDriver('check', 200, 200, { accessSequence: [staleAccess, renewedAccess] });
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.build, release.payload.build);
      assert.equal(result.accessRequests, 2, 'The existing login provider is reused exactly once');
      assert.deepEqual(requests.map(request => ({ path: request.path, accessKind: request.accessKind })), [
        { path: fault.path, accessKind: 'stale' }, { path: fault.path, accessKind: 'renewed' },
      ]);
    });
});

test('NET update refreshes rejected blob access from the existing login and completes the signed update', options, async () => {
  for (const status of [401, 403]) await fixture('refresh-blob-' + status,
    async ({ fault, requests, runDriver, files, ready, pathFor, access, staleAccess, renewedAccess }) => {
      fault.path = pathFor('Zoo.Desktop.exe'); fault.mode = 'access-rotation'; fault.status = status;
      const result = await runDriver('prepare', 200, 200, { accessSequence: [access, staleAccess, renewedAccess] });
      assert.equal(result.status, 'ready', JSON.stringify(result));
      const rejectedFile = requests.filter(request => request.path === fault.path);
      assert.deepEqual(rejectedFile.map(request => request.accessKind), ['stale', 'renewed']);
      assert.equal(result.accessRequests, 5, 'One manifest, three missing files and one silent refresh use the existing provider');
      assert.equal(result.downloaded, Object.entries(files).filter(([name]) => name !== 'shared.dat')
        .reduce((sum, [, bytes]) => sum + bytes.length, 0), 'Denied responses do not count as signed file data');
      for (const [name, bytes] of Object.entries(files)) assert.deepEqual(await readFile(join(ready, 'app', name)), bytes);
      assert.equal(requests.filter(request => request.path === pathFor('shared.dat')).length, 0);
    });
});

test('NET update stops after one access refresh when the authenticated service keeps rejecting the capability', options, async () => {
  for (const phase of ['manifest', 'blob']) for (const status of [401, 403])
    await fixture('permanent-access-' + phase + '-' + status, async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
      fault.path = phase === 'manifest' ? COMPANION_UPDATE_MANIFEST_PATH : pathFor('Zoo.Desktop.exe');
      fault.mode = status === 401 ? 'unauthorized' : 'forbidden';
      const result = await runDriver(phase === 'manifest' ? 'check' : 'prepare');
      assert.equal(result.status, 'error', JSON.stringify(result));
      assert.equal(requests.filter(request => request.path === fault.path).length, 2,
        'A rejected refreshed ticket cannot produce an unbounded login loop');
      assert.equal(result.accessRequests, phase === 'manifest' ? 2 : 3);
      assert.ok(result.elapsedMs < 2000, JSON.stringify(result));
      await assertNotReady();
    });
});

test('NET anonymous update downloads remain denied without retrying or inventing login authority', options, async () => {
  await fixture('anonymous-access', async ({ requests, runDriver, pathFor, assertNotReady }) => {
    const result = await runDriver('prepare', 200, 200, { anonymous: true });
    assert.equal(result.status, 'error', JSON.stringify(result));
    assert.equal(result.accessRequests, 0);
    assert.equal(requests.filter(request => request.path === pathFor('Zoo.Desktop.exe')).length, 1);
    assert.ok(requests.every(request => request.accessKind === 'anonymous' && !request.authorized));
    await assertNotReady();
  });
});

test('NET update permits a slow blob that continues making progress beyond the header timeout', options, async () => {
  await fixture('slow', async ({ fault, files, runDriver, ready, pathFor, requests }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'slow';
    const result = await runDriver('prepare', 200, 200);
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.ok(result.elapsedMs > 500, 'The transfer outlives the 200ms header timeout');
    assert.equal(requests.filter(request => request.path === fault.path).length, 1, 'Continued body progress prevents idle timeout or retry');
    assert.deepEqual(await readFile(join(ready, 'app', 'z-pending.dat')), files['z-pending.dat']);
  });
});

test('NET update rejects mismatched signed lengths and hashes without producing ready metadata', options, async () => {
  for (const mode of ['length', 'hash']) await fixture('reject-' + mode, async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = mode;
    const result = await runDriver();
    assert.equal(result.status, 'error', JSON.stringify(result));
    assert.match(result.message, mode === 'hash' ? /SHA256|校验/ : /长度/);
    assert.equal(requests.filter(request => request.path === fault.path).length, 1, 'Invalid signed content fails without network retry');
    await assertNotReady();
  });
});

test('NET update explicitly negotiates gzip for signed manifests and blobs and counts wire bytes', options, async () => {
  for (const phase of ['manifest', 'blob']) await fixture('gzip-' + phase, async ({ fault, files, requests, runDriver, ready, pathFor, release }) => {
    fault.path = phase === 'manifest' ? COMPANION_UPDATE_MANIFEST_PATH : pathFor('z-pending.dat'); fault.mode = 'gzip';
    const result = await runDriver(phase === 'manifest' ? 'check' : 'prepare');
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.equal(result.build, release.payload.build);
    assert.ok(requests.every(request => request.acceptEncoding === 'gzip'), 'Both manifest and blob requests advertise explicit gzip support');
    if (phase === 'blob') {
      const wire = requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).reduce((sum, request) => sum + request.bodyBytes, 0);
      const expanded = Object.entries(files).filter(([name]) => name !== 'shared.dat').reduce((sum, [, bytes]) => sum + bytes.length, 0);
      assert.equal(result.downloaded, wire, 'Progress counts compressed headers and trailer bytes instead of expanded output');
      assert.ok(wire < expanded / 2, `Expected wire savings: ${wire} versus ${expanded}`);
      assert.equal(result.progressEvents.at(-1).totalBytes, wire);
      assert.equal(result.progressEvents.at(-1).preparedBytes, Object.values(files).reduce((sum, bytes) => sum + bytes.length, 0));
      for (const [name, bytes] of Object.entries(files)) assert.deepEqual(await readFile(join(ready, 'app', name)), bytes);
    }
  });
});

test('NET update accepts chunked gzip while accounting for the entire network body', options, async () => {
  await fixture('gzip-chunked', async ({ fault, files, requests, runDriver, ready, pathFor }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'gzip-chunked';
    const result = await runDriver();
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.equal(result.downloaded, requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).reduce((sum, request) => sum + request.bodyBytes, 0));
    assert.deepEqual(await readFile(join(ready, 'app', 'z-pending.dat')), files['z-pending.dat']);
  });
});

test('NET update rejects gzip corruption, truncated trailers, expansion overflow and wrong signed hashes without retry', options, async () => {
  for (const mode of ['gzip-format', 'gzip-crc', 'gzip-trailer', 'gzip-bomb', 'gzip-hash']) await fixture('reject-' + mode,
    async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
      fault.path = pathFor('z-pending.dat'); fault.mode = mode;
      const result = await runDriver();
      assert.equal(result.status, 'error', JSON.stringify(result));
      assert.equal(result.errorType, 'InvalidDataException', JSON.stringify(result));
      assert.equal(requests.filter(request => request.path === fault.path).length, 1, 'Malformed compressed/signed data cannot enter network retries');
      await assertNotReady();
    });
});

test('NET update rejects unknown and multiple content encodings for both manifests and blobs', options, async () => {
  for (const phase of ['manifest', 'blob']) for (const mode of ['encoding-unknown', 'encoding-multiple']) await fixture('reject-' + phase + '-' + mode,
    async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
      fault.path = phase === 'manifest' ? COMPANION_UPDATE_MANIFEST_PATH : pathFor('z-pending.dat'); fault.mode = mode;
      const result = await runDriver(phase === 'manifest' ? 'check' : 'prepare');
      assert.equal(result.status, 'error', JSON.stringify(result));
      assert.equal(result.errorType, 'InvalidDataException'); assert.match(result.message, /压缩编码/);
      assert.equal(requests.filter(request => request.path === fault.path).length, 1);
      await assertNotReady();
    });
});

test('NET compressed manifest expansion is bounded independently of its small wire length', options, async () => {
  await fixture('gzip-manifest-limit', async ({ fault, requests, runDriver, assertNotReady }) => {
    fault.path = COMPANION_UPDATE_MANIFEST_PATH; fault.mode = 'gzip-manifest-bomb';
    const result = await runDriver('check');
    assert.equal(result.status, 'error', JSON.stringify(result)); assert.equal(result.errorType, 'InvalidDataException');
    assert.match(result.message, /长度/); assert.equal(requests.length, 1);
    await assertNotReady();
  });
});

test('NET gzip reads keep cancellation, idle deadlines and continuous-progress behavior', options, async () => {
  await fixture('gzip-cancel', async ({ fault, runDriver, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'gzip-stall';
    const result = await runDriver('cancel', 30000, 30000);
    assert.equal(result.status, 'cancelled', JSON.stringify(result)); assert.ok(result.cancelScheduled && result.elapsedMs < 2000, JSON.stringify(result));
    await assertNotReady();
  });
  for (const phase of ['manifest', 'blob']) await fixture('gzip-stall-' + phase, async ({ fault, runDriver, pathFor, assertNotReady }) => {
    fault.path = phase === 'manifest' ? COMPANION_UPDATE_MANIFEST_PATH : pathFor('z-pending.dat'); fault.mode = 'gzip-stall';
    const result = await runDriver(phase === 'manifest' ? 'check' : 'prepare');
    assert.equal(result.status, 'error', JSON.stringify(result)); assert.ok(result.elapsedMs < 3000, JSON.stringify(result));
    await assertNotReady();
  });
  await fixture('gzip-slow', async ({ fault, files, requests, runDriver, ready, pathFor }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'gzip-slow';
    const result = await runDriver();
    assert.equal(result.status, 'ready', JSON.stringify(result)); assert.ok(result.elapsedMs > 500);
    assert.equal(requests.filter(request => request.path === fault.path).length, 1);
    assert.deepEqual(await readFile(join(ready, 'app', 'z-pending.dat')), files['z-pending.dat']);
  });
});

test('NET gzip disconnection retries once and can finish with an identity response without losing wire accounting', options, async () => {
  await fixture('gzip-retry', async ({ fault, files, requests, runDriver, ready, pathFor }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = 'gzip-truncate'; fault.remaining = 1;
    const result = await runDriver();
    assert.equal(result.status, 'ready', JSON.stringify(result));
    assert.equal(requests.filter(request => request.path === fault.path).length, 2);
    const wire = requests.filter(request => request.path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)).reduce((sum, request) => sum + request.bodyBytes, 0);
    assert.equal(result.downloaded, wire); assert.equal(result.progressEvents.at(-1).totalBytes, wire);
    assert.ok(result.progressEvents.every((event, index, events) => event.completedBytes <= event.totalBytes &&
      (!index || event.completedBytes >= events[index - 1].completedBytes)), 'Wire totals remain monotonic across encoding changes');
    assert.deepEqual(await readFile(join(ready, 'app', 'z-pending.dat')), files['z-pending.dat']);
  });
});
