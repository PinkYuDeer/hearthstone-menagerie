import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';

test('native downloads work without cookies while test-room authority remains protected', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-download-'));
  const downloadPath = join(directory, 'companion.zip');
  const archive = Buffer.concat([Buffer.from('PK\x03\x04isolated download transport fixture'), Buffer.alloc(4 * 1024 * 1024)]);
  await writeFile(downloadPath, archive);
  // The retired workspace launcher script is no longer in the repository; a
  // fixed fixture still proves the per-room substitution and download headers.
  const launcherPath = join(directory, 'Start-Live-Test.cmd');
  await writeFile(launcherPath, '@echo off\r\nrem fixture launcher LiveTest01\r\n');
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    extension: context => createLiveTestHttp(context, { downloadPath, launcherPath,
      internalToken: 'download-test-internal-secret', platformOrigin: 'http://127.0.0.1:1' }) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  await t.test('ZIP GET and HEAD need no claim, cookie, or issued credentials', async () => {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(origin + '/api/live-test/download', { method });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/zip');
      assert.equal(response.headers.get('content-length'), String(archive.length));
      assert.match(response.headers.get('content-disposition'), /attachment; filename="ZooCompanion-0.1.0-win-x64.zip"/);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('set-cookie'), null);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), method === 'GET' ? archive : Buffer.alloc(0));
    }
    const response = await fetch(origin + '/api/live-test/launcher');
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /准备测试房/);
    assert.equal(Object.values(server.tournamentEngine.rooms).filter(room => room.liveTest).length, 0);
  });

  let cookie, roomId;
  await t.test('room launcher GET and HEAD need no cookie and contain no credentials', async () => {
    const claimed = await fetch(origin + '/api/live-test/claim', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '下载测试员' }) });
    assert.equal(claimed.status, 200);
    cookie = claimed.headers.getSetCookie()[0].split(';')[0];
    roomId = (await claimed.json()).roomId;
    const expected = (await readFile(launcherPath, 'utf8')).replaceAll('LiveTest01', 'LiveTest01-' + roomId);
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(origin + '/api/live-test/launcher', { method });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-length'), String(Buffer.byteLength(expected)));
      assert.match(response.headers.get('content-disposition'), /attachment; filename="Start-Live-Test.cmd"/);
      assert.equal(response.headers.get('set-cookie'), null);
      const body = await response.text();
      assert.equal(body, method === 'GET' ? expected : '');
      assert.ok(!body.includes(cookie.split('=')[1]));
      assert.ok(!body.includes('download-test-internal-secret'));
      assert.doesNotMatch(body, /--start-authorized|--ipc/);
    }
  });

  await t.test('public artifacts grant no room reads, mutations, or internal access', async () => {
    for (const headers of [{}, { cookie: cookie.replace('zoo_live_test=', 'zoo_account=') }]) {
      for (const [path, method] of [['current', 'GET'], ['reset', 'POST'], ['pair', 'POST'], ['review', 'POST']]) {
        const response = await fetch(origin + '/api/live-test/' + path, { method,
          headers: { ...headers, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
          body: method === 'POST' ? '{}' : undefined });
        assert.equal(response.status, 401, path);
        await response.arrayBuffer();
      }
    }
    const crossOrigin = await fetch(origin + '/api/live-test/reset', { method: 'POST',
      headers: { cookie, 'content-type': 'application/json', origin: 'https://elsewhere.example' }, body: '{}' });
    assert.equal(crossOrigin.status, 403); await crossOrigin.arrayBuffer();
    const response = await fetch(origin + '/internal/platform/v1/live-test-facts', { method: 'POST' });
    assert.equal(response.status, 401); await response.arrayBuffer();
    const mine = await fetch(origin + '/api/live-test/current', { headers: { cookie } });
    assert.equal(mine.status, 200);
    assert.equal((await mine.json()).roomId, roomId);
  });

  await t.test('cancelling a download leaves the server usable', async () => {
    const response = await fetch(origin + '/api/live-test/download');
    assert.equal(response.status, 200);
    await response.body.cancel();
    const next = await fetch(origin + '/api/live-test/download', { method: 'HEAD' });
    assert.equal(next.status, 200);
    assert.equal(next.headers.get('content-length'), String(archive.length));
    assert.equal((await fetch(origin + '/api/live-test/current')).status, 401);
  });
});
