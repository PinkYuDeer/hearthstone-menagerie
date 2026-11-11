import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { RoomError } from '#server/engine/room/engine.mjs';
import { SponsorshipError } from '#server/community/sponsorships.mjs';
import { ManagementApplicationError } from '#server/accounts/management-applications.mjs';
import { AnimalFeedbackError } from '#server/community/animal-feedback.mjs';
import { json, readBodyJson, bearer, sameSecret, respondError, createProtectedBodyJson } from '#server/http/request-http.mjs';

const requestBody = (value, path = '/api/discussions') => Object.assign(Readable.from([Buffer.from(value)]), {
  method: 'POST', url: path, headers: {},
});

async function http(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('请求基础设施：JSON只接收对象，按收到字节限额拒绝；Bearer与secret保持原解析', async () => {
  const bytes = Buffer.from('{"name":"鹿"}');
  const chunks = Readable.from([bytes.subarray(0, 10), bytes.subarray(10)]);
  assert.deepEqual(await readBodyJson(chunks, bytes.length), { name: '鹿' });
  await assert.rejects(readBodyJson(Readable.from([bytes]), bytes.length - 1), { status: 413 });
  for (const value of ['', '{', 'null', '[]', '1', '"text"', 'true']) {
    await assert.rejects(readBodyJson(requestBody(value)), error => error instanceof RoomError && error.status === 400);
  }
  assert.equal(bearer({ headers: { authorization: 'bEaReR token-value' } }), 'token-value');
  for (const authorization of ['', 'Basic token', 'Bearer one two', 'Bearer']) {
    assert.equal(bearer({ headers: { authorization } }), undefined);
  }
  assert.equal(bearer({ headers: {} }), undefined);
  assert.equal(sameSecret('token-value', 'token-value'), true);
  assert.equal(sameSecret('token-value', 'other-value'), false);
  assert.equal(sameSecret('short', 'longer-secret'), false);
  assert.equal(sameSecret(undefined, null), true);
  assert.equal(sameSecret(42, '42'), true);
});

test('请求基础设施：受保护JSON先解析，仅有Oracle action时使用同请求response调用保护并透传原错误', async () => {
  const responses = new WeakMap();
  const calls = [];
  const bodyJson = createProtectedBodyJson({ oracleOptions: { enabled: true }, responseForRequest: request => responses.get(request),
    oracleGate: { protect: async (...args) => { calls.push(args); } } });
  const request = requestBody('{"body":"synthetic"}');
  const response = {};
  responses.set(request, response);
  const payload = await bodyJson(request);
  assert.deepEqual(calls, [[request, response, { action: 'discussion.write', payload }]]);
  assert.equal(calls[0][2].payload, payload);
  assert.deepEqual(await bodyJson(requestBody('{"type":"demo_pause"}', '/api/demo/rooms/demo/actions')), { type: 'demo_pause' });
  assert.equal(calls.length, 1);
  await assert.rejects(bodyJson(requestBody('null')), { status: 400 });
  assert.equal(calls.length, 1);
  const disabled = createProtectedBodyJson({ oracleOptions: { enabled: false }, responseForRequest: () => assert.fail('not protected'),
    oracleGate: { protect: () => assert.fail('not protected') } });
  assert.deepEqual(await disabled(requestBody('{}')), {});
  const failure = new Error('synthetic protection failed');
  const rejected = createProtectedBodyJson({ oracleOptions: { enabled: true }, responseForRequest: () => response,
    oracleGate: { protect: async () => { throw failure; } } });
  await assert.rejects(rejected(requestBody('{}')), error => error === failure);
});

test('请求基础设施：JSON回应沿用预设cache与原HTTP状态及内容类型', async t => {
  const origin = await http(t, (request, response) => {
    if (request.url === '/cached') response.setHeader('Cache-Control', 'private, max-age=60');
    json(response, 201, { value: 'synthetic' });
  });
  for (const [path, cache] of [['/default', 'no-store'], ['/cached', 'private, max-age=60']]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), cache);
    assert.deepEqual(await response.json(), { value: 'synthetic' });
  }
});

test('请求基础设施：错误status优先级、可公开code/Oracle细节和5xx遮罩保持原响应', async t => {
  const logged = [];
  t.mock.method(console, 'error', error => logged.push(error));
  const generic = new Error('private disk failure');
  const errors = [
    new RoomError('room failure'),
    Object.assign(new Error('status priority'), { status: 409, statusCode: 418 }),
    Object.assign(new Error('statusCode fallback'), { statusCode: 422 }),
    Object.assign(new Error('complete tag required'), { status: 428, code: 'BATTLETAG_REQUIRED' }),
    Object.assign(new RoomError('judge required', 403), { code: 'JUDGE_TUTORIAL_REQUIRED' }),
    Object.assign(new RoomError('player rounds required', 403), { code: 'JUDGE_PLAYER_ROUNDS_REQUIRED' }),
    Object.assign(new RoomError('management required', 403), { code: 'DEMO_MANAGEMENT_REQUIRED' }),
    Object.assign(new Error('oracle unavailable'), { status: 503, code: 'ORACLE_UNAVAILABLE', retryAfter: 7,
      oracle: { level: 3, expiresAt: 123 } }),
    new SponsorshipError('sponsorship failure', 500),
    new ManagementApplicationError('management failure', 500),
    new AnimalFeedbackError('feedback failure', 500),
    generic,
    Object.assign(new Error('unpublished code'), { status: 400, code: 'SOME_INTERNAL_CODE' }),
  ];
  const origin = await http(t, (request, response) => {
    if (request.url === '/sent') {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.write('already sent');
      respondError(response, new RoomError('cannot replace headers'));
      return;
    }
    respondError(response, errors[Number(request.url.slice(1))]);
  });
  const expectedStatuses = [400, 409, 422, 428, 403, 403, 403, 503, 500, 500, 500, 500, 400];
  for (const [index, error] of errors.entries()) {
    const response = await fetch(`${origin}/${index}`);
    assert.equal(response.status, expectedStatuses[index]);
    const body = await response.json();
    // test-rules-allow: text — preserving the existing public/private error boundary is the request contract.
    assert.equal(body.error, error === generic ? '服务器保存或处理赛事失败，请重试' : error.message);
    if (error.code === 'SOME_INTERNAL_CODE' || !error.code) assert.equal(Object.hasOwn(body, 'code'), false);
    else assert.equal(body.code, error.code);
    if (error.code === 'BATTLETAG_REQUIRED') assert.equal(body.requiresBattleTag, true);
    if (error.code === 'ORACLE_UNAVAILABLE') {
      assert.equal(response.headers.get('retry-after'), '7');
      assert.equal(body.retryAfter, error.retryAfter);
      assert.deepEqual(body.oracle, error.oracle);
    }
  }
  assert.deepEqual(logged, errors.slice(8, 12));
  const sent = await fetch(`${origin}/sent`);
  assert.equal(sent.status, 200);
  assert.equal(await sent.text(), 'already sent');
});
