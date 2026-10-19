import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';

test('website origin forwards native collector traffic without borrowing website authority', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-gateway-'));
  const received = [];
  const upstream = httpServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    received.push({ path: request.url, headers: request.headers, body: Buffer.concat(chunks) });
    const frame = request.url.endsWith('/frames');
    const status = frame && request.headers.authorization !== 'Bearer zdev_fixture' ? 401 : request.url.endsWith('/token') ? 202 : 201;
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: status === 401 ? 'error' : status === 202 ? 'pending' : 'accepted' }));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    platformApiOrigin: `http://127.0.0.1:${upstream.address().port}`, platformInternalToken: 'gateway-fixture-internal-token-32bytes' });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    for (const instance of [server, upstream]) { instance.closeAllConnections(); await new Promise(resolve => instance.close(resolve)); }
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (path, body, headers = {}) => fetch(origin + path, { method: 'POST', headers, body });

  await t.test('anonymous code generation and pending polling reach the platform', async () => {
    const body = JSON.stringify({ deviceName: 'Gateway fixture', clientVersion: '0.1.0' });
    const response = await send('/collector/v1/pairings', body, { 'content-type': 'application/json', cookie: 'zoo_account=must-not-reach-collector' });
    assert.equal(response.status, 201); await response.arrayBuffer();
    assert.equal(received.at(-1).path, '/collector/v1/pairings');
    assert.equal(received.at(-1).body.toString(), body);
    assert.equal(received.at(-1).headers.cookie, undefined);
    const poll = JSON.stringify({ pollToken: 'fixture-poll' });
    const pending = await send('/collector/v1/pairings/fixture/token', poll, { 'content-type': 'application/json' });
    assert.equal(pending.status, 202); assert.equal((await pending.json()).status, 'pending');
    assert.equal(received.at(-1).body.toString(), poll);
  });

  await t.test('multipart frame bytes, boundaries, device token and recovery epoch survive the gateway', async () => {
    const boundary = 'zoo-raw-frame-boundary';
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"; filename="frame.gz"\r\nContent-Type: application/gzip\r\n\r\n`), Buffer.alloc(128 * 1024, 170), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const response = await send('/collector/v1/captures/fixture/frames', payload,
      { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: 'Bearer zdev_fixture', 'x-server-recovery-epoch': 'fixture-epoch' });
    assert.equal(response.status, 201); await response.arrayBuffer();
    const actual = received.at(-1);
    assert.deepEqual(actual.body, payload);
    assert.equal(actual.headers['content-type'], `multipart/form-data; boundary=${boundary}`);
    assert.equal(actual.headers.authorization, 'Bearer zdev_fixture');
    assert.equal(actual.headers['x-server-recovery-epoch'], 'fixture-epoch');
    const denied = await send('/collector/v1/captures/fixture/frames', payload, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    assert.equal(denied.status, 401); await denied.arrayBuffer();
  });

  await t.test('cross-site calls, near-match routes and internal paths never reach the upstream', async () => {
    const count = received.length;
    for (const headers of [{ origin: 'https://elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }]) {
      const response = await send('/collector/v1/pairings', '{}', { 'content-type': 'application/json', ...headers });
      assert.equal(response.status, 403); await response.arrayBuffer();
    }
    for (const path of ['/collector/v1evil/pairings', '/internal/platform/v1/principal']) {
      const response = await send(path, '{}', { 'content-type': 'application/json' });
      assert.equal(response.status, 401); await response.arrayBuffer();
    }
    assert.equal(received.length, count);
  });

  await t.test('collector and JSON API limits remain bounded separately', async () => {
    const count = received.length;
    for (const [path, size] of [['/collector/v1/pairings', 2 * 1048576 + 1], ['/api/v1/rooms/fixture/commands', 65537]]) {
      const response = await send(path, Buffer.alloc(size), { 'content-type': 'application/octet-stream' });
      assert.equal(response.status, 413); await response.arrayBuffer();
    }
    assert.equal(received.length, count);
  });
});
