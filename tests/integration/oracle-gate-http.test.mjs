import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { oracleAction, oracleConfig } from '../../lib/oracle-http.mjs';

const PASSWORD = 'Oracle-Test!2026';
async function fixture(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-oracle-http-'));
  const upstreams = [];
  const fetchImpl = overrides.fetchImpl ?? (async (url, init) => {
    upstreams.push({ url, ...init });
    return new Response(JSON.stringify(url.endsWith('/siteverify') ? { success: JSON.parse(init.body).response.startsWith('valid-') } : { token: 'challenge-data' }), { headers: { 'Content-Type': 'application/json' } });
  });
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, oracleGate: {
    enabled: true, capOrigin: 'http://private-cap.local:3000', siteKey: 'test-site', secret: 'private-cap-secret-123456',
    hashingSecret: 'Independent-Oracle-Hashing-Secret!2026', fetchImpl, ...overrides,
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { force: true, recursive: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`, jar = new Map();
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const request = async (path, { body, method = body === undefined ? 'GET' : 'POST', headers = {}, cookies = jar } = {}) => {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: {
      'User-Agent': 'Oracle-Test-Browser', Cookie: [...cookies].map(([key,value]) => `${key}=${value}`).join('; '),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const value of response.headers.getSetCookie()) { const [key, ...rest] = value.split(';')[0].split('='); cookies.set(key, rest.join('=')); }
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, headers: response.headers };
  };
  let serial = 0;
  const verify = async challenge => {
    const result = await request('/api/oracle-gate/verify', { body: { challengeId: challenge.data.oracle.challengeId, capToken: `valid-${++serial}`, acknowledged: true } });
    assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data.token;
  };
  const seed = async (name = '测试园长#1015') => {
    const result = await server.accounts.register({ name, password: PASSWORD, inviteCode: invite.code }); jar.set('zoo_account', result.token); return result;
  };
  return { server, request, verify, seed, jar, invite, upstreams };
}

test('configuration is explicit, validates independent secrets, and protected actions exclude ordinary gameplay', () => {
  assert.deepEqual(oracleConfig({}, {}), { enabled: false });
  assert.throws(() => oracleConfig({ enabled: 'maybe' }, {}));
  assert.throws(() => oracleConfig({ enabled: true }, {}));
  assert.throws(() => oracleConfig({ enabled: true, capOrigin: 'https://cap.example/path', siteKey: 'key', secret: 's'.repeat(32), hashingSecret: 'h'.repeat(32) }, {}));
  for (const [method, url, payload, expected] of [
    ['GET', '/api/rooms', {}, null], ['POST', '/api/auth/register', {}, 'register'],
    ['POST', '/api/discussions/a/comments', {}, 'discussion.write'], ['DELETE', '/api/discussions/a/comments/b', {}, 'discussion.write'],
    ['POST', '/api/rooms', {}, 'room.create'], ['POST', '/api/rooms/a/actions', { type: 'join' }, 'room.join'],
    ['POST', '/api/rooms/a/actions', { type: 'skill' }, null], ['POST', '/api/demo/rooms', {}, null],
    ['POST', '/api/account/rewards/redeem', {}, 'reward.redeem'], ['POST', '/api/account/password', {}, 'account.sensitive'],
    ['POST', '/api/account/skins/codes', {}, 'account.sensitive'], ['GET', '/api/account/skins/distributions', {}, null],
  ]) assert.equal(oracleAction({ method, url }, payload), expected);
});

test('registration requires a server verified operation-bound single-use pass before consuming the invitation', async t => {
  const h = await fixture(t), body = { name: '星门园长#1015', password: PASSWORD, inviteCode: h.invite.code };
  const first = await h.request('/api/auth/register', { body });
  assert.equal(first.status, 428); assert.equal(first.data.code, 'ORACLE_REQUIRED'); assert.equal(first.data.oracle.level, 1);
  assert.equal(first.headers.get('cache-control'), 'no-store'); assert.ok(h.jar.has('oracle_session')); assert.equal(h.upstreams.length, 0);
  const pass = await h.verify(first);
  assert.equal(h.upstreams[0].url, 'http://private-cap.local:3000/test-site/siteverify');
  assert.equal(JSON.parse(h.upstreams[0].body).secret, 'private-cap-secret-123456');
  const result = await h.request('/api/auth/register', { body, headers: { 'X-Oracle-Pass': pass } });
  assert.equal(result.status, 201); assert.equal(result.data.account.name, body.name); assert.ok(h.jar.has('zoo_account'));
  // Account binding changed after registration: the already consumed pass is invalid.
  const replay = await h.request('/api/auth/register', { body, headers: { 'X-Oracle-Pass': pass } });
  assert.equal(replay.status, 403); assert.equal(replay.data.code, 'ORACLE_INVALID_PASS');
  assert.equal((await h.request('/api/info')).status, 200);
});

test('ordinary login is L0, preserves both account and risk cookies, then failures trigger the server gate', async t => {
  const h = await fixture(t); await h.seed(); h.jar.delete('zoo_account');
  const login = await h.request('/api/auth/login', { body: { name: '测试园长#1015', password: PASSWORD } });
  assert.equal(login.status, 200); assert.ok(h.jar.has('oracle_session')); assert.ok(h.jar.has('zoo_account')); assert.equal(h.upstreams.length, 0);
  await h.request('/api/auth/logout', { body: {} });
  for (let index = 0; index < 3; index++) assert.equal((await h.request('/api/auth/login', { body: { name: '测试园长#1015', password: 'wrong-password' } })).status, 401);
  const challenge = await h.request('/api/auth/login', { body: { name: '测试园长#1015', password: PASSWORD } });
  assert.equal(challenge.status, 428); assert.equal(challenge.data.oracle.level, 1);
  const pass = await h.verify(challenge);
  assert.equal((await h.request('/api/auth/login', { body: { name: '测试园长#1015', password: PASSWORD }, headers: { 'X-Oracle-Pass': pass } })).status, 200);
});

test('changed payloads or a different browser cannot spend another operation’s pass', async t => {
  const h = await fixture(t), body = { name: '守门员#2026', password: PASSWORD, inviteCode: h.invite.code };
  const challenge = await h.request('/api/auth/register', { body }), pass = await h.verify(challenge);
  const changed = await h.request('/api/auth/register', { body: { ...body, name: '其他园长#2026' }, headers: { 'X-Oracle-Pass': pass } });
  assert.equal(changed.status, 403);
  const other = await h.request('/api/auth/register', { body, cookies: new Map(), headers: { 'X-Oracle-Pass': pass } }); assert.equal(other.status, 403);
  assert.equal((await h.request('/api/auth/register', { body, headers: { 'X-Oracle-Pass': pass } })).status, 201);
});

test('Cap outages return a controlled 503 without completing registration or disabling the requirement', async t => {
  const h = await fixture(t, { fetchImpl: async () => { throw new Error('private infrastructure details'); } });
  const body = { name: '故障恢复#2026', password: PASSWORD, inviteCode: h.invite.code };
  const challenge = await h.request('/api/auth/register', { body });
  const result = await h.request('/api/oracle-gate/verify', { body: { challengeId: challenge.data.oracle.challengeId, capToken: 'valid-token' } });
  assert.equal(result.status, 503); assert.equal(result.data.code, 'ORACLE_UNAVAILABLE'); assert.doesNotMatch(JSON.stringify(result.data), /private infrastructure/);
  assert.equal((await h.request('/api/auth/register', { body })).status, 428);
  assert.equal(h.jar.has('zoo_account'), false);
});

test('unauthenticated access only exposes the required local verification assets and the fixed Cap proxy', async t => {
  const h = await fixture(t);
  for (const path of ['/js/oracle-gate.js', '/css/oracle-gate.css', '/oracle-assets/widget.js', '/oracle-assets/pako_inflate.min.js', '/oracle-assets/hashwx.wasm', '/oracle-assets/runner.html', '/oracle-assets/runner.js']) {
    const result = await h.request(path); assert.equal(result.status, 200, path); assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  }
  for (const path of ['/js/roles.js', '/css/tournament.css', '/assets/background.webp']) assert.equal((await h.request(path)).status, 401);
  for (const path of ['/api/oracle-gate/cap/siteverify', '/api/oracle-gate/cap/../server/keys', '/oracle-assets/manifest.json']) assert.equal((await h.request(path)).status, 404);
  assert.equal((await h.request('/api/oracle-gate/cap/challenge')).status, 405);
  const proxied = await h.request('/api/oracle-gate/cap/challenge', { body: {}, headers: { 'X-Forwarded-For': '203.0.113.99', 'X-Oracle-Client-IP': '203.0.113.99' } });
  assert.equal(proxied.status, 200); assert.equal(h.upstreams.at(-1).url, 'http://private-cap.local:3000/test-site/challenge');
  assert.equal(h.upstreams.at(-1).headers['X-Oracle-Client-IP'], '127.0.0.1');
  assert.equal(h.upstreams.at(-1).headers['User-Agent'], 'Oracle-Test-Browser');
  assert.equal(h.upstreams.at(-1).headers.Authorization, undefined);
  assert.equal((await h.request('/api/oracle-gate/cap/challenge', { method: 'POST' })).status, 200, 'Cap widget requests its challenge with a bodyless POST');
  const auth = await h.request('/auth'); assert.match(auth.headers.get('content-security-policy'), /worker-src 'self' blob:/);
  assert.doesNotMatch(auth.headers.get('content-security-policy'), /'unsafe-eval'/);
  const runner = await h.request('/oracle-assets/runner.html');
  assert.match(runner.headers.get('content-security-policy'), /'unsafe-eval'/);
  assert.match(runner.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(runner.headers.get('content-security-policy'), /form-action 'none'/);
  assert.equal(runner.headers.get('referrer-policy'), 'no-referrer');
  assert.doesNotMatch(auth.data, /<(?:script|img|iframe)\b[^>]*\bsrc\s*=/i);
});

test('validation endpoints enforce origin, method, JSON, and expose statistics only to the developer', async t => {
  const h = await fixture(t);
  assert.equal((await h.request('/api/oracle-gate/verify', { body: {}, headers: { Origin: 'https://attacker.example' } })).status, 403);
  assert.equal((await h.request('/api/oracle-gate/verify', { body: {}, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await h.request('/api/oracle-gate/verify', { body: {}, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await h.request('/api/oracle-gate/verify')).status, 405);
  assert.equal((await h.request('/api/account/oracle-gate/statistics')).status, 401);
  const developer = await h.seed();
  const stats = await h.request('/api/account/oracle-gate/statistics'); assert.equal(stats.status, 200); assert.equal(stats.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(JSON.stringify(stats.data), /test-site|private-cap|127\.0\.0\.1|hashingSecret/);
  const invite = h.server.accounts.createInvite(developer.account.id, { tier: 'ordinary' });
  const ordinary = await h.server.accounts.register({ name: '普通园长#2026', password: PASSWORD, inviteCode: invite.code }); h.jar.set('zoo_account', ordinary.token);
  assert.equal((await h.request('/api/account/oracle-gate/statistics')).status, 403);
});

test('disabled deployments do not expose verification assets or silently claim that verification is active', async t => {
  const h = await fixture(t, { enabled: false });
  for (const path of ['/js/oracle-gate.js', '/css/oracle-gate.css', '/oracle-assets/widget.js', '/api/oracle-gate/verify']) assert.equal((await h.request(path)).status, 404);
  assert.equal((await h.request('/api/auth/register', { body: { name: '关闭验证#2026', password: PASSWORD, inviteCode: h.invite.code } })).status, 201);
});
