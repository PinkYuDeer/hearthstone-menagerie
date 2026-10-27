import test from 'node:test';
import assert from 'node:assert/strict';
import { createIngestPairingHttp } from '../../lib/ingest-pairing-http.mjs';

const pairingId = 'b928ef31-047c-4c49-8c9d-92fecb6c5f81';
const statusPath = `/api/ingest/v2/pairings/${pairingId}/status`;
function call(handle, { account = { id: 'account-1' }, method = 'POST', body = { code: 'abcdef123456' }, headers = {}, path = '/api/ingest/v2/pairings/approve' } = {}) {
  const request = { method, account, headers: { host: 'test.example', ...headers } };
  const response = { status: null, body: null, writeHead(status) { this.status = status; }, end(bytes) { this.body = JSON.parse(bytes); } };
  return handle(request, response, new URL('http://test.example' + path), async () => body)
    .then(handled => ({ handled, status: response.status, body: response.body }));
}

test('a signed-in account approves its companion code through the internal ingest confirm', async () => {
  const calls = [];
  const handle = createIngestPairingHttp({ ingestOrigin: 'http://127.0.0.1:1', internalToken: 'internal-secret',
    fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ deviceId: 'device-1', pairingId })); } });
  const result = await call(handle);
  assert.deepEqual(result, { handled: true, status: 200, body: { approved: true, deviceId: 'device-1', pairingId, statusUrl: statusPath } });
  assert.equal(calls[0].url, 'http://127.0.0.1:1/internal/v2/pairings/confirm');
  assert.equal(calls[0].init.headers.authorization, 'Bearer internal-secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), { code: 'ABCDEF123456', accountId: 'account-1' });
});

test('pairing connection lookup forwards only the signed-in account and filters all upstream capabilities', async () => {
  const calls = [];
  const handle = createIngestPairingHttp({ ingestOrigin: 'http://127.0.0.1:1', internalToken: 'internal-secret',
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ pairingId, connected: true, deviceToken: 'withheld-device', sessionToken: 'withheld-session', accountId: 'owner' }));
    } });
  assert.deepEqual(await call(handle, { method: 'GET', path: statusPath }), {
    handled: true, status: 200, body: { pairingId, connected: true },
  });
  assert.equal(calls[0].url, `http://127.0.0.1:1/internal/v2/pairings/${pairingId}/status`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer internal-secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), { accountId: 'account-1' });
  for (const options of [
    { account: null }, { headers: { origin: 'https://evil.example' } },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { path: '/api/ingest/v2/pairings/guess/status' },
  ]) assert.ok((await call(handle, { method: 'GET', path: statusPath, ...options })).status >= 400);
  assert.equal(calls.length, 1);
  assert.equal((await call(handle, { path: statusPath })).status, 405);
});

test('missing, foreign, expired or revoked status remains unavailable and malformed upstream is rejected', async () => {
  let responseStatus = 404, data = {};
  const handle = createIngestPairingHttp({ ingestOrigin: 'http://127.0.0.1:1', internalToken: 'internal-secret',
    fetchImpl: async () => new Response(JSON.stringify(data), { status: responseStatus }) });
  assert.equal((await call(handle, { method: 'GET', path: statusPath })).status, 404);
  responseStatus = 410; assert.equal((await call(handle, { method: 'GET', path: statusPath })).status, 404);
  responseStatus = 200;
  for (data of [{}, { pairingId, connected: 'true' }, { pairingId: 'f928ef31-047c-4c49-8c9d-92fecb6c5f81', connected: true }])
    assert.equal((await call(handle, { method: 'GET', path: statusPath })).status, 502);
  data = {};
  assert.equal((await call(handle)).status, 502);
});

test('pairing approval requires login, same-site origin, a valid code and an available pairing', async () => {
  let status = 200;
  const handle = createIngestPairingHttp({ ingestOrigin: 'http://127.0.0.1:1', internalToken: 'internal-secret',
    fetchImpl: async () => new Response('{}', { status }) });
  assert.equal((await call(handle, { account: null })).status, 401);
  assert.equal((await call(handle, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(handle, { body: { code: 'not-a-code' } })).status, 400);
  assert.equal((await call(handle, { method: 'GET' })).status, 405);
  status = 410; assert.equal((await call(handle)).body.error, 'pairing_unavailable');
  const other = await createIngestPairingHttp({ ingestOrigin: 'x', internalToken: 'y' })(
    { method: 'GET', headers: {} }, {}, new URL('http://test.example/api/other'), async () => ({}));
  assert.equal(other, false);
});
