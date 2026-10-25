import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createOracleGate, createOracleNativeContext, readOracleNativeContext } from '../../lib/oracle-gate.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';

// The website owns signed contexts and the bridge. Platform session creation and
// request validation remain covered by beta's oracle-native-login tests.
const SECRET = 'oracle-native-internal-secret-at-least-32-bytes';
const CREDENTIALS = { name: '原生登录#1001', password: 'native-private-password' };
const IP = '203.0.113.50';
const digest = text => createHash('sha256').update(text).digest('hex');
const context = (extra = {}, secret = SECRET, time = Date.now()) => createOracleNativeContext({
  ip: IP, userAgent: 'native-test-agent', credentials: CREDENTIALS, audience: 'authority', ...extra,
}, secret, time);
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const gate = createOracleGate({ enabled: true, db, capOrigin: 'http://cap.internal:3000', siteKey: 'native-tests',
    secret: 'cap-native-test-secret', hashingSecret: 'oracle-native-hashing-secret-at-least-32-bytes',
    fetchImpl: async () => { throw new Error('native login must not call browser Cap'); } });
  let logins = 0, valid = true;
  const options = { oracleGate: gate, db, secret: SECRET, enabled: true, engine: { rooms: {} },
    accounts: { async login(payload) {
      logins++; assert.deepEqual(payload, CREDENTIALS);
      if (!valid) throw Object.assign(new Error('invalid credentials'), { status: 401, code: 'account_login_invalid' });
      return { account: { id: 'server-owned-account', name: CREDENTIALS.name }, token: 'private-account-proof', expiresAt: '2030-01-01T00:00:00Z' };
    } },
    bodyJson: async request => request.body,
    json: (response, status, payload) => Object.assign(response, { status, payload }) };
  const handler = createPlatformBridge(options);
  return { gate, db, options, setValid(value) { valid = value; }, get logins() { return logins; },
    async call(token) {
      const response = {};
      await handler({ method: 'POST', headers: { 'x-platform-internal-token': SECRET,
        ...(token === undefined ? {} : { 'x-platform-native-context': token }),
        cookie: 'zoo_account=forged', 'x-forwarded-for': '198.51.100.9', 'x-real-ip': '198.51.100.9', 'x-oracle-pass': 'forged' },
      body: { ...CREDENTIALS, accountId: 'forged', clientIp: '198.51.100.9' } }, response,
      new URL('http://website/internal/platform/v1/native-login'));
      return response;
    } };
}
async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('native context signatures bind audience, credentials, secret, time and user agent without exposing credentials', () => {
  const time = 1_900_000_000_000;
  const token = context({ audience: 'proxy' }, SECRET, time);
  const options = { credentials: CREDENTIALS, audience: 'proxy', secret: SECRET, time };
  assert.deepEqual(readOracleNativeContext(token, options), { ip: IP, userAgentHash: digest('native-test-agent') });
  for (const change of [
    { credentials: { ...CREDENTIALS, password: 'changed' } }, { credentials: { ...CREDENTIALS, name: 'different' } },
    { audience: 'authority' }, { secret: SECRET + 'different' }, { time: time + 30_001 }, { time: time - 5_001 },
  ]) assert.equal(readOracleNativeContext(token, { ...options, ...change }), null);
  const [encoded, signature] = token.split('.');
  const payload = JSON.parse(Buffer.from(encoded, 'base64url'));
  assert.equal(payload.ua, digest('native-test-agent'));
  assert.doesNotMatch(JSON.stringify(payload), /native-private-password|原生登录/);
  for (const change of [{ ip: '198.51.100.9' }, { audience: 'authority' }, { ua: digest('forged-agent') }]) {
    const tampered = Buffer.from(JSON.stringify({ ...payload, ...change })).toString('base64url') + '.' + signature;
    assert.equal(readOracleNativeContext(tampered, options), null);
  }
  for (const malformed of [undefined, 'forged', token + 'x', 'x'.repeat(2049)])
    assert.equal(readOracleNativeContext(malformed, options), null);
});

test('authenticated authority rejects missing, forged, proxy and mismatched contexts before password work', async t => {
  const f = fixture(t);
  for (const token of [undefined, 'forged', context({ audience: 'proxy' }),
    context({ credentials: { ...CREDENTIALS, password: 'other' } })]) {
    const response = await f.call(token);
    assert.equal(response.status, 503);
    assert.equal(response.payload.code, 'ORACLE_NATIVE_CONTEXT_REQUIRED');
  }
  assert.equal(f.logins, 0);
  const valid = await f.call(context());
  assert.equal(valid.status, 200);
  assert.equal(valid.payload.accountId, 'server-owned-account');
  assert.equal(valid.payload.accountName, CREDENTIALS.name);
  assert.equal(valid.payload.nativeAccount, true);
  assert.equal(f.logins, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_challenges').get().n, 0);
});

test('website target risk gates a signed native request before password work', async t => {
  const f = fixture(t);
  const request = { method: 'POST', url: '/api/auth/login', socket: { remoteAddress: '198.51.100.25' },
    headers: { 'user-agent': 'website-risk-fixture' } };
  await f.gate.protect(request, { setHeader() {} }, { action: 'login', payload: CREDENTIALS });
  for (let index = 0; index < 6; index++)
    await f.gate.recordOutcome(request, { action: 'login', payload: CREDENTIALS, success: false });
  const result = await f.call(context());
  assert.equal(result.status, 428); assert.equal(result.payload.code, 'ORACLE_REQUIRED');
  assert.equal(result.payload.oracle.level, 1); assert.equal(result.payload.oracle.native, true);
  assert.equal(result.payload.oracle.webLoginUrl, '/auth');
  assert.equal(result.payload.oracle.pairingUrl, '/collector-pairing.html');
  assert.equal(f.logins, 0);
});

test('native password failures enter shared browser risk and block further password work after three failures', async t => {
  const f = fixture(t); f.setValid(false);
  for (let index = 0; index < 3; index++) {
    const response = await f.call(context());
    assert.equal(response.status, 401); assert.equal(response.payload.code, 'account_login_invalid');
  }
  const gated = await f.call(context());
  assert.equal(gated.status, 428); assert.equal(gated.payload.code, 'ORACLE_REQUIRED');
  assert.equal(gated.payload.oracle.native, true);
  assert.equal(gated.payload.oracle.webLoginUrl, '/auth');
  assert.equal(gated.payload.oracle.pairingUrl, '/collector-pairing.html');
  assert.equal(f.logins, 3);
});

test('website IP cooldown also blocks signed native requests despite spoofed forwarding and passes', async t => {
  const f = fixture(t);
  const request = { method: 'POST', url: '/api/auth/login', socket: { remoteAddress: IP },
    headers: { 'user-agent': 'website-cooldown-fixture' } };
  await f.gate.protect(request, { setHeader() {} }, { action: 'login', payload: CREDENTIALS });
  for (let index = 0; index < 30; index++)
    await f.gate.recordOutcome(request, { action: 'login', payload: CREDENTIALS, success: false });
  const result = await f.call(context());
  assert.equal(result.status, 429); assert.equal(result.payload.code, 'ORACLE_COOLDOWN');
  assert.ok(result.payload.retryAfter > 0);
  assert.equal(result.payload.oracle.level, 3);
  assert.equal(f.logins, 0);
});

test('native wrong passwords across different IPs elevate the target in a fresh browser and IP', async t => {
  const f = fixture(t); f.setValid(false);
  for (let index = 0; index < 6; index++) {
    const response = await f.call(context({ ip: `198.51.100.${index + 1}` }));
    assert.equal(response.status, 401); assert.equal(response.payload.code, 'account_login_invalid');
  }
  const request = { method: 'POST', url: '/api/auth/login', socket: { remoteAddress: '192.0.2.20' },
    headers: { 'user-agent': 'fresh-browser-after-native-failures' } };
  await assert.rejects(f.gate.protect(request, { setHeader() {} }, { action: 'login', payload: CREDENTIALS }),
    error => error.code === 'ORACLE_REQUIRED' && error.oracle.level === 1);
  assert.equal(f.logins, 6);
});

test('native context accepts 32-byte UTF-8 secrets and rejects shorter configuration', () => {
  const secret = 'é'.repeat(16);
  assert.equal(Buffer.byteLength(secret), 32);
  const token = context({}, secret);
  assert.equal(readOracleNativeContext(token, { credentials: CREDENTIALS, audience: 'authority', secret }).ip, IP);
  assert.throws(() => context({}, 'é'.repeat(15)), /Invalid Oracle native context configuration/);
  assert.equal(readOracleNativeContext(token, { credentials: CREDENTIALS, audience: 'authority', secret: 'é'.repeat(15) }), null);
});

test('website proxy overwrites hostile context, signs the actual socket and forwards the platform response', async t => {
  const f = fixture(t), received = [];
  const platform = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received.push({ url: request.url, headers: request.headers, body: JSON.parse(Buffer.concat(chunks)) });
    response.writeHead(428, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ code: 'ORACLE_REQUIRED', oracle: { native: true } }));
  });
  const platformOrigin = await listen(t, platform);
  const proxy = createPlatformBridge({ ...f.options, origin: platformOrigin });
  const website = createServer((request, response) => {
    proxy(request, response, new URL(request.url, 'http://website')).catch(error => {
      response.writeHead(error.status ?? 500); response.end(error.code ?? error.message);
    });
  });
  const websiteOrigin = await listen(t, website);
  const credentials = { ...CREDENTIALS, deviceName: 'fixture native client', privacyVersion: '2026-10-16' };
  const response = await fetch(websiteOrigin + '/collector/v1/sessions/login', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'user-agent': 'actual-native-agent', cookie: 'zoo_account=forged',
    authorization: 'Bearer retained-native-token', 'x-forwarded-for': '198.51.100.9', 'x-real-ip': '198.51.100.9',
    'x-oracle-pass': 'forged-pass', 'x-platform-native-context': context({ ip: '198.51.100.9', audience: 'proxy' }),
  }, body: JSON.stringify(credentials) });
  assert.equal(response.status, 428);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { code: 'ORACLE_REQUIRED', oracle: { native: true } });
  assert.equal(received.length, 1);
  const request = received[0];
  assert.equal(request.url, '/collector/v1/sessions/login');
  assert.deepEqual(request.body, credentials);
  const token = request.headers['x-platform-native-context'];
  assert.deepEqual(readOracleNativeContext(token, { credentials: CREDENTIALS, audience: 'proxy', secret: SECRET }),
    { ip: '127.0.0.1', userAgentHash: digest('actual-native-agent') });
  assert.equal(readOracleNativeContext(token, { credentials: CREDENTIALS, audience: 'authority', secret: SECRET }), null);
  assert.equal(request.headers.authorization, 'Bearer retained-native-token');
  for (const name of ['cookie', 'x-forwarded-for', 'x-real-ip', 'x-oracle-pass']) assert.equal(request.headers[name], undefined, name);
  assert.equal(f.logins, 0);
});
