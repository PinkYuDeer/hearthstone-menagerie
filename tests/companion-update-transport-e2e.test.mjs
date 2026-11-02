import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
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

async function fixture(name, run) {
  const base = join(directory, name), installed = join(base, 'installed'), candidate = join(base, 'candidate');
  const repositoryDirectory = join(base, 'repository'), signingDirectory = join(base, 'signing');
  const secret = 'transport-fixture-update-secret-1234567890';
  const access = issueCompanionUpdateAccess({ secret, accountId: 'transport-fixture' });
  const requests = [];
  const fault = { path: '', mode: '' };
  const authorize = request => Boolean(verifyCompanionUpdateAccess(
    request.headers.authorization?.replace(/^Bearer /, ''), { secret }));
  const handler = createCompanionUpdateHttp({ repositoryDirectory, authorize });
  let release;
  const server = createServer(async (request, response) => {
    try {
      const observed = { path: request.url, authorized: authorize(request), bodyBytes: 0 };
      requests.push(observed);
      const write = response.write, end = response.end;
      response.write = function (chunk, ...args) { observed.bodyBytes += Buffer.byteLength(chunk); return write.call(this, chunk, ...args); };
      response.end = function (chunk, ...args) {
        if (chunk && typeof chunk !== 'function') observed.bodyBytes += Buffer.byteLength(chunk);
        return end.call(this, chunk, ...args);
      };
      if (request.url === fault.path && fault.mode && fault.remaining !== 0) {
        if (fault.remaining !== undefined) fault.remaining--;
        if (!authorize(request)) { response.writeHead(401); response.end(); return; }
        if (fault.mode === 'unauthorized') { response.writeHead(401); response.end(); return; }
        if (fault.mode === 'redirect') { response.writeHead(302, { Location: '/must-not-follow' }); response.end(); return; }
        const content = request.url === COMPANION_UPDATE_MANIFEST_PATH
          ? await readFile(join(repositoryDirectory, 'stable.json'))
          : await readFile(join(repositoryDirectory, 'blobs', request.url.slice(COMPANION_UPDATE_BLOB_PREFIX.length)));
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
    await mkdir(join(installed, 'app'), { recursive: true });
    await mkdir(join(candidate, 'app'), { recursive: true });
    await writeFile(join(installed, 'app', 'Zoo.Desktop.exe'), 'old signed desktop fixture');
    await writeFile(join(installed, 'app', 'shared.dat'), shared);
    const parameters = { repositoryDirectory, signingDirectory, serverUrl: `http://127.0.0.1:${server.address().port}` };
    await prepareCompanionUpdate({ ...parameters, packageDirectory: installed, now: 1000 });
    for (const [path, bytes] of Object.entries(files)) await writeFile(join(candidate, 'app', path), bytes);
    release = await prepareCompanionUpdate({ ...parameters, packageDirectory: candidate, installedDirectory: installed, now: 1001 });
    await publishCompanionUpdate({ ...parameters, packageDirectory: candidate });
    const runDriver = async (operation = 'prepare', idle = 200, request = 200) => {
      const result = await execute('dotnet', [driver, installed, operation, String(idle), String(request)], {
        windowsHide: true, timeout: 6000, env: { ...process.env, ZOO_TEST_UPDATE_ACCESS: access.token }, maxBuffer: 1024 * 1024 });
      return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    };
    const ready = join(installed, '.update', 'ready');
    const assertNotReady = async () => {
      await assert.rejects(readFile(join(ready, 'update.json')), { code: 'ENOENT' });
      await assert.rejects(readFile(join(ready, 'download.part')), { code: 'ENOENT' });
    };
    await run({ fault, files, requests, runDriver, ready, assertNotReady, release, installed,
      pathFor: name => COMPANION_UPDATE_BLOB_PREFIX + sha(files[name]) });
    assert.ok(requests.every(request => request.authorized), 'Every manifest/blob request carries scoped fixture access');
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

test('NET update rejects authentication failure and redirects without retrying or following them', options, async () => {
  for (const mode of ['unauthorized', 'redirect']) await fixture('reject-' + mode, async ({ fault, requests, runDriver, pathFor, assertNotReady }) => {
    fault.path = pathFor('z-pending.dat'); fault.mode = mode;
    const result = await runDriver();
    assert.equal(result.status, 'error', JSON.stringify(result));
    assert.match(result.message, mode === 'unauthorized' ? /登录/ : /无效响应/);
    assert.equal(requests.filter(request => request.path === fault.path).length, 1);
    assert.equal(requests.filter(request => request.path === '/must-not-follow').length, 0);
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
