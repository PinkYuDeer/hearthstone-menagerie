import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createOracleGate, createOracleNativeContext, readOracleNativeContext } from '../../lib/oracle-gate.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../../services/platform/contracts.ts';

const INTERNAL_SECRET = 'oracle-native-internal-secret-at-least-32-bytes';
const CREDENTIALS = { name: '原生登录#1001', password: 'native-private-password' };
const LOGIN_BODY = { ...CREDENTIALS, deviceName: 'Oracle Native Tests', privacyVersion: '2026-10-16' };
const IP = '203.0.113.50';
function fixture(t) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const gate = createOracleGate({ enabled: true, db, capOrigin: 'http://cap.internal:3000', siteKey: 'native-tests', secret: 'cap-native-test-secret', hashingSecret: 'oracle-native-hashing-secret-at-least-32-bytes', fetchImpl: async () => { throw new Error('native login must not call Cap'); } });
  let valid = true, logins = 0, sessions = 0;
  const bridgeOptions = { oracleGate: gate, db, secret: INTERNAL_SECRET, enabled: true, engine: { rooms: {} },
    accounts: { async login(payload) {
      logins++; assert.deepEqual(payload, CREDENTIALS);
      if (!valid) throw Object.assign(new Error('invalid credentials'), { status: 401, code: 'account_login_invalid' });
      return { account: { id: 'server-owned-account', name: CREDENTIALS.name }, token: 'private-account-proof', expiresAt: '2030-01-01T00:00:00Z' };
    } }, bodyJson: async request => request.body,
    json: (response, status, payload) => Object.assign(response, { status, payload }) };
  const handler = createPlatformBridge(bridgeOptions);
  async function call(action, body, headers = {}) {
    const response = {};
    await handler({ method: 'POST', headers: { 'x-platform-internal-token': INTERNAL_SECRET, ...headers }, body }, response, new URL(`http://website/internal/platform/v1/${action}`));
    return response;
  }
  async function app(extra = {}) {
    const platform = await createPlatformApp({ internalToken: INTERNAL_SECRET, pairingSecret: INTERNAL_SECRET,
      nativeLoginIpLimit: 100, nativeLoginAccountLimit: 100,
      store: { epoch: 'oracle-native-test', limits: DEFAULT_LIMITS, async newNativeSession(identity) { sessions++; return { sessionToken: 'zsession_test', account: { id: identity.accountId, name: identity.accountName } }; } },
      bridge: async (action, body, headers) => {
        const response = await call(action, body, headers);
        if (response.status >= 400) throw Object.assign(new Error(response.payload.error), { statusCode: response.status, ...response.payload });
        return response.payload;
      }, ...extra });
    t.after(() => platform.close()); return platform;
  }
  return { db, gate, handler, bridgeOptions, call, app, setValid: value => { valid = value; }, get logins() { return logins; }, get sessions() { return sessions; } };
}
const nativeContext = (credentials = CREDENTIALS, ip = IP, audience = 'authority') => createOracleNativeContext({ ip, userAgent: 'native-test-agent', credentials, audience }, INTERNAL_SECRET);
const post = (app, extra = {}) => app.inject({ method: 'POST', url: '/collector/v1/sessions/login', remoteAddress: IP, payload: LOGIN_BODY, ...extra });
async function webFailures(f, count, { name = CREDENTIALS.name, ip = IP } = {}) {
  const request = { method: 'POST', url: '/api/auth/login', socket: { remoteAddress: ip }, headers: { 'user-agent': 'web-test-agent' } };
  // Establish the real browser/IP scope. These recorded outcomes represent
  // password failures after the website has verified each operation's Cap pass.
  await assert.rejects(f.gate.protect(request, { setHeader() {} }, { action: 'login', payload: { name, password: 'wrong' } }), error => error.code === 'ORACLE_REQUIRED');
  for (let index = 0; index < count; index++) await f.gate.recordOutcome(request, { action: 'login', payload: { name }, success: false });
}

test('fresh native password login requires website Cap and pairing without borrowing client-supplied website identity', async t => {
  const f = fixture(t), app = await f.app();
  const response = await post(app, { headers: { cookie: 'zoo_account=forged', authorization: 'Bearer browser-proof', 'x-forwarded-for': '198.51.100.1', 'x-oracle-pass': 'forged-pass' } });
  assert.equal(response.statusCode, 428); assert.equal(response.json().code, 'ORACLE_REQUIRED');
  assert.equal(response.json().oracle.level, 1); assert.equal(response.json().oracle.native, true);
  assert.equal(response.json().oracle.webLoginUrl, '/auth'); assert.equal(response.json().oracle.pairingUrl, '/collector-pairing.html');
  assert.match(response.json().error, /网页.*配对/);
  assert.equal(f.logins, 0); assert.equal(f.sessions, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_sessions').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_challenges').get().n, 0);
  assert.equal((await post(app, { payload: { ...LOGIN_BODY, accountId: 'forged' } })).statusCode, 400);
});

test('unverified wrong native passwords are gated before password work and do not create authentication failures', async t => {
  const f = fixture(t), app = await f.app(); f.setValid(false);
  for (let index = 0; index < 3; index++) assert.equal((await post(app)).statusCode, 428);
  const gated = await post(app);
  assert.equal(gated.statusCode, 428); assert.equal(gated.json().code, 'ORACLE_REQUIRED');
  assert.equal(gated.json().oracle.native, true); assert.equal(gated.json().oracle.webLoginUrl, '/auth');
  assert.equal(gated.json().oracle.pairingUrl, '/collector-pairing.html');
  assert.match(gated.json().error, /网页.*配对/); assert.equal(f.logins, 0); assert.equal(f.sessions, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM oracle_gate_events WHERE event='auth_failed'").get().n, 0);
});

test('web target/IP failures gate native login even after UA rotation or spoofed forwarding', async t => {
  const f = fixture(t), app = await f.app();
  await webFailures(f, 6, { ip: '198.51.100.25' });
  const response = await post(app, { headers: { 'user-agent': 'fresh-native-agent', 'x-forwarded-for': '198.51.100.99', 'x-real-ip': '192.0.2.1' } });
  assert.equal(response.statusCode, 428); assert.equal(response.json().oracle.level, 1); assert.equal(f.logins, 0);
  // Clean accounts require the same baseline verification, even without risk.
  const clean = fixture(t), cleanApp = await clean.app();
  const baseline = await post(cleanApp);
  assert.equal(baseline.statusCode, 428); assert.equal(baseline.json().oracle.level, 1);
});

test('web IP cooldown is shared with native login and spoofed IP headers cannot avoid it', async t => {
  const f = fixture(t), app = await f.app(); await webFailures(f, 30);
  const response = await post(app, { headers: { 'x-forwarded-for': '198.51.100.99', 'x-oracle-pass': 'forged' } });
  assert.equal(response.statusCode, 429); assert.equal(response.json().code, 'ORACLE_COOLDOWN');
  assert.ok(response.json().retryAfter > 0); assert.ok(response.headers['retry-after']);
  assert.equal(f.logins, 0); assert.equal(f.sessions, 0);
});

test('L2 target risk sends native clients to website verification without issuing a native challenge or accepting passes', async t => {
  const f = fixture(t), app = await f.app();
  await webFailures(f, 12, { ip: '198.51.100.25' });
  const challenges = f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_challenges').get().n;
  const response = await post(app, { headers: { 'x-oracle-pass': 'browser-pass-cannot-authorize-native', cookie: 'oracle_session=forged' } });
  assert.equal(response.statusCode, 428); assert.equal(response.json().oracle.level, 2);
  assert.equal(response.json().oracle.native, true); assert.equal(response.json().oracle.webLoginUrl, '/auth');
  assert.equal(f.logins, 0); assert.equal(f.sessions, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_challenges').get().n, challenges);
});

test('rotating native IPs cannot bypass baseline verification or reach password authentication', async t => {
  const f = fixture(t); f.setValid(false);
  // Separate native clients evade a single browser scope, but share the target.
  for (let index = 0; index < 6; index++) {
    const context = nativeContext(CREDENTIALS, `198.51.100.${index + 1}`);
    const response = await f.call('native-login', CREDENTIALS, { 'x-platform-native-context': context });
    assert.equal(response.status, 428); assert.equal(response.payload.oracle.level, 1);
  }
  const request = { method: 'POST', url: '/api/auth/login', socket: { remoteAddress: '192.0.2.20' }, headers: { 'user-agent': 'fresh-web-browser' } };
  await assert.rejects(f.gate.protect(request, { setHeader() {} }, { action: 'login', payload: CREDENTIALS }), error => error.code === 'ORACLE_REQUIRED' && error.oracle.level === 1);
  assert.equal(f.logins, 0);
});

test('authenticated bridge requires signed authority context and cannot accept proxy/client contexts', async t => {
  const f = fixture(t);
  for (const context of [undefined, 'forged', nativeContext(CREDENTIALS, IP, 'proxy'), nativeContext({ ...CREDENTIALS, password: 'other' })]) {
    const response = await f.call('native-login', { ...CREDENTIALS, accountId: 'forged', clientIp: '198.51.100.1' }, context ? { 'x-platform-native-context': context } : {});
    assert.equal(response.status, 503); assert.equal(response.payload.code, 'ORACLE_NATIVE_CONTEXT_REQUIRED');
  }
  assert.equal(f.logins, 0);
  const signed = await f.call('native-login', CREDENTIALS, { 'x-platform-native-context': nativeContext() });
  assert.equal(signed.status, 428); assert.equal(signed.payload.code, 'ORACLE_REQUIRED');
  assert.equal(f.logins, 0);
});

test('proxy context is signed, audience/credential/time bound and tampering is rejected', async t => {
  const f = fixture(t), app = await f.app(), time = Date.now();
  const value = createOracleNativeContext({ ip: IP, userAgent: 'test-agent', credentials: CREDENTIALS, audience: 'proxy' }, INTERNAL_SECRET, time);
  assert.equal(readOracleNativeContext(value, { credentials: CREDENTIALS, audience: 'proxy', secret: INTERNAL_SECRET, time }).ip, IP);
  for (const options of [{ credentials: { ...CREDENTIALS, password: 'changed' } }, { audience: 'authority' }, { secret: INTERNAL_SECRET + 'different' }, { time: time + 30_001 }]) assert.equal(readOracleNativeContext(value, { credentials: CREDENTIALS, audience: 'proxy', secret: INTERNAL_SECRET, time, ...options }), null);
  const parts = value.split('.'), payload = JSON.parse(Buffer.from(parts[0], 'base64url')); payload.ip = '198.51.100.9';
  const tampered = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${parts[1]}`;
  assert.equal((await post(app, { headers: { 'x-platform-native-context': tampered } })).statusCode, 400);
  assert.equal(f.logins, 0);
});

test('native context accepts the same 32-byte UTF-8 internal secrets as platform startup', async t => {
  const secret = 'é'.repeat(16);
  const app = await createPlatformApp({ internalToken: secret, pairingSecret: secret,
    store: { epoch: 'utf8-secret', limits: DEFAULT_LIMITS,
      async newNativeSession(identity) { return { account: { id: identity.accountId } }; } },
    bridge: async (action, credentials, headers) => {
      assert.equal(action, 'native-login');
      const client = readOracleNativeContext(headers['x-platform-native-context'], { credentials, audience: 'authority', secret });
      assert.equal(client.ip, IP);
      return { accountId: 'utf8-secret-account' };
    } });
  t.after(() => app.close());
  const response = await post(app);
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().account.id, 'utf8-secret-account');
});

test('website proxy overwrites hostile context and signs the actual socket before platform forwarding', async t => {
  const f = fixture(t), app = await f.app();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const platformOrigin = app.listeningOrigin;
  const proxy = createPlatformBridge({ ...f.bridgeOptions, origin: platformOrigin, bodyJson: async request => request.body,
    json: (response, status, payload) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(payload)); } });
  const server = createServer((request, response) => { proxy(request, response, new URL(request.url, 'http://website')).catch(error => { response.writeHead(error.status ?? 500); response.end(error.code); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/collector/v1/sessions/login`;
  await webFailures(f, 30, { ip: '127.0.0.1' });
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.9', 'x-platform-native-context': nativeContext(CREDENTIALS, '198.51.100.9', 'proxy') }, body: JSON.stringify(LOGIN_BODY) });
  assert.equal(response.status, 429); assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal((await response.json()).code, 'ORACLE_COOLDOWN'); assert.equal(f.logins, 0);
});
