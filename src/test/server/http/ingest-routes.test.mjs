import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createIngestHttp } from '#server/http/routes/ingest.mjs';
import { MAX_INGEST_RESOLVE_BYTES } from '#server/ingest/integration/ingest-body-limits.mjs';

async function listen(t, listener) {
  const server = createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, { ingestOrigin, resolveCapture = async body => ({ received: body }) } = {}) {
  let secret = 'synthetic-ingest-http-token';
  const reads = [];
  const json = (response, status, value) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };
  const handlers = createIngestHttp({ ingestOrigin, internalToken: () => secret, json, resolveCapture,
    sameSecret: (actual, expected) => {
      const left = Buffer.from(String(actual ?? '')), right = Buffer.from(String(expected ?? ''));
      return left.length === right.length && timingSafeEqual(left, right);
    },
    readBodyJson: async (request, maximum) => {
      reads.push(maximum);
      const buffer = Buffer.concat(await Array.fromAsync(request));
      if (buffer.length > maximum) throw Object.assign(new Error('body too large'), { status: 413 });
      try { return JSON.parse(buffer.toString('utf8')); }
      catch { throw Object.assign(new Error('invalid JSON'), { status: 400 }); }
    } });
  const origin = await listen(t, async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (await handlers.internal(request, response, url)) return;
      if (await handlers.proxy(request, response, url)) return;
      // The actual server inserts account authentication and pairing here. These
      // handlers themselves must not acquire a new website-account requirement.
      if (await handlers.website(request, response, url)) return;
      json(response, 404, { unmatched: true });
    } catch (error) { json(response, error.status ?? 500, { error: error.message }); }
  });
  async function request(path, { method, body, headers = {} } = {}) {
    const response = await fetch(origin + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }) });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, buffer,
      data: response.headers.get('content-type')?.startsWith('application/json') && buffer.length
        ? JSON.parse(buffer.toString('utf8')) : null };
  }
  return { request, reads, secret, setSecret: value => { secret = value; } };
}

test('采集内部HTTP：方法/secret在解析前检查，原body限额传递给reader，解析结果交显式resolve回调', async t => {
  const calls = [];
  const h = await fixture(t, { resolveCapture: async body => {
    calls.push(body);
    return body.deviceAccount === 'missing' ? null : { webState: { state: 'idle' }, captureId: body.captureId };
  } });
  const path = '/internal/ingest/v2/resolve-capture';
  assert.equal((await h.request(path)).status, 405);
  assert.equal((await h.request(path, { body: '{' })).status, 401);
  assert.equal(h.reads.length, 0);
  const headers = { Authorization: `Bearer ${h.secret}` };
  const payload = { deviceAccount: 'synthetic-account', captureId: 'capture-http', party: { members: [] } };
  const resolved = await h.request(path, { headers, body: payload });
  assert.equal(resolved.status, 200);
  assert.deepEqual(resolved.data, { webState: { state: 'idle' }, captureId: payload.captureId });
  assert.deepEqual(calls, [payload]);
  assert.deepEqual(h.reads, [MAX_INGEST_RESOLVE_BYTES]);
  const missing = await h.request(path, { headers, body: { deviceAccount: 'missing' } });
  assert.equal(missing.status, 403);
  assert.equal(missing.data.error, 'account_not_found');
  assert.equal((await h.request(path, { headers, body: '{' })).status, 400);
  h.setSecret('replacement-synthetic-token');
  assert.equal((await h.request(path, { headers, body: payload })).status, 401);
  assert.equal((await h.request(path, {
    headers: { Authorization: 'Bearer replacement-synthetic-token' }, body: payload,
  })).status, 200);
  h.setSecret(undefined);
  assert.equal((await h.request(path, { body: payload })).status, 401);
  assert.deepEqual((await h.request(`${path}/unknown`)).data, { unmatched: true });
});

test('采集代理HTTP：流式body和query原样转发，仅保留原双向header白名单，HEAD不带body', async t => {
  const calls = [];
  const bytes = Buffer.from('synthetic-upstream-body');
  const upstream = await listen(t, async (request, response) => {
    calls.push({ method: request.method, url: request.url, headers: request.headers,
      body: Buffer.concat(await Array.fromAsync(request)) });
    response.writeHead(202, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length,
      'Cache-Control': 'private, no-store', 'Retry-After': '2', 'x-ingest-epoch': 'response-epoch',
      'x-ingest-chunk': 'response-chunk', 'x-private-upstream': 'must-not-forward' });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  });
  const h = await fixture(t, { ingestOrigin: upstream });
  const path = '/ingest/v2/captures/test/frames?order=original';
  const headers = { Authorization: 'Bearer device-token', 'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'identity', 'x-ingest-codec': 'test-codec', 'x-ingest-epoch': 'request-epoch',
    'x-ingest-chunk': 'request-chunk', 'x-ingest-reset': 'true', 'x-private-client': 'must-not-forward',
    Cookie: 'not-forwarded=1' };
  const sent = Buffer.from('synthetic-frame-body');
  const result = await h.request(path, { body: sent, headers });
  assert.equal(result.status, 202);
  assert.deepEqual(result.buffer, bytes);
  assert.equal(calls[0].url, path);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, sent);
  for (const name of ['authorization', 'content-type', 'content-encoding', 'x-ingest-codec', 'x-ingest-epoch',
    'x-ingest-chunk', 'x-ingest-reset']) {
    assert.equal(calls[0].headers[name], Object.entries(headers).find(([key]) => key.toLowerCase() === name)[1]);
  }
  assert.equal(Number(calls[0].headers['content-length']), sent.length);
  assert.equal(calls[0].headers.cookie, undefined);
  assert.equal(calls[0].headers['x-private-client'], undefined);
  for (const [name, value] of [['content-type', 'application/octet-stream'], ['content-length', String(bytes.length)],
    ['cache-control', 'private, no-store'], ['retry-after', '2'], ['x-ingest-epoch', 'response-epoch'],
    ['x-ingest-chunk', 'response-chunk']]) assert.equal(result.headers.get(name), value);
  assert.equal(result.headers.get('x-private-upstream'), null);
  const head = await h.request(path, { method: 'HEAD' });
  assert.equal(head.status, 202);
  assert.equal(head.buffer.length, 0);
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(calls.at(-1).body.length, 0);
  assert.equal((await h.request(path, { method: 'OPTIONS' })).status, 405);
  assert.equal(calls.length, 2);
});

test('采集网站HTTP：status裁掉observedTags，archive只转发enabled并使用原内部secret', async t => {
  const calls = [];
  const upstream = await listen(t, async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request)).toString('utf8');
    calls.push({ url: request.url, method: request.method, headers: request.headers, body });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(request.url.endsWith('/status') ? JSON.stringify({ sources: [
      { sourceId: 'one', observedTags: ['private-lobby-tag'], ack: 4 }, { sourceId: 'two', ack: 2 },
    ], roomId: 'room_1' }) : JSON.stringify({ archived: true }));
  });
  const h = await fixture(t, { ingestOrigin: upstream });
  const result = await h.request('/api/ingest/v2/status?roomId=room_1');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.sources, [{ sourceId: 'one', ack: 4 }, { sourceId: 'two', ack: 2 }]);
  assert.equal(result.data.roomId, 'room_1');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(calls[0].url, '/internal/v2/rooms/room_1/status');
  assert.equal(calls[0].headers.authorization, `Bearer ${h.secret}`);
  assert.equal((await h.request('/api/ingest/v2/status')).status, 400);
  assert.equal((await h.request('/api/ingest/v2/status?roomId=bad%2Fid')).status, 400);
  h.setSecret('changed-internal-token');
  const archived = await h.request('/api/ingest/v2/archive', { body: { roomId: 'room_1', enabled: true, ignored: 'field' } });
  assert.equal(archived.status, 200);
  assert.deepEqual(archived.data, { archived: true });
  assert.equal(calls[1].url, '/internal/v2/rooms/room_1/archive');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].headers.authorization, 'Bearer changed-internal-token');
  assert.deepEqual(JSON.parse(calls[1].body), { enabled: true });
  assert.equal((await h.request('/api/ingest/v2/archive', { body: { roomId: 'room_1', enabled: 'yes' } })).status, 400);
  assert.equal(calls.length, 2);
  assert.deepEqual((await h.request('/api/ingest/v2/status', { body: {} })).data, { unmatched: true });
  assert.deepEqual((await h.request('/api/ingest/v2/archive')).data, { unmatched: true });
  const unavailable = await fixture(t);
  assert.equal((await unavailable.request('/api/ingest/v2/status?roomId=room_1')).status, 503);
  assert.equal((await unavailable.request('/api/ingest/v2/archive', { body: {} })).status, 503);
  assert.deepEqual((await unavailable.request('/ingest/v2/status')).data, { unmatched: true });
});

test('采集HTTP：proxy不跟重定向，website上游重定向或异常保留外层错误处理', async t => {
  const calls = [];
  const upstream = await listen(t, (request, response) => {
    calls.push(request.url);
    if (request.url === '/internal/v2/rooms/raw/status') {
      response.writeHead(502, { 'Content-Type': 'text/plain' });
      response.end('synthetic upstream error');
      return;
    }
    response.writeHead(307, { Location: '/redirected', 'Content-Type': 'text/plain' });
    response.end('redirect-body');
  });
  const h = await fixture(t, { ingestOrigin: upstream });
  const proxied = await h.request('/ingest/v2/redirect');
  assert.equal(proxied.status, 307);
  assert.equal(proxied.buffer.toString('utf8'), 'redirect-body');
  assert.equal(proxied.headers.get('location'), null);
  const raw = await h.request('/api/ingest/v2/status?roomId=raw');
  assert.equal(raw.status, 502);
  assert.equal(raw.buffer.toString('utf8'), 'synthetic upstream error');
  assert.equal((await h.request('/api/ingest/v2/status?roomId=redirect')).status, 500);
  assert.equal(calls.includes('/redirected'), false);
});
