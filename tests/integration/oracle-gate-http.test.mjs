import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, copyFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../../server.mjs';
import { oracleAction, oracleConfig } from '../../lib/oracle-http.mjs';
import { readNativeWebAuthorizationContext, readNativeWebAuthorizationSource } from '../../lib/native-web-authorization-context.mjs';

const PASSWORD = 'Oracle-Test!2026';
const correctChoice = oracle => oracle.interaction.choices.find(choice => oracle.interaction.prompt.includes(`「${choice.label}」`)).id;
async function fixture(t, overrides = {}) {
  const { serverOptions = {}, ...oracleOverrides } = overrides;
  const directory = await mkdtemp(join(tmpdir(), 'zoo-oracle-http-'));
  const upstreams = [];
  const fetchImpl = overrides.fetchImpl ?? (async (url, init) => {
    upstreams.push({ url, ...init });
    return new Response(JSON.stringify(url.endsWith('/siteverify') ? { success: JSON.parse(init.body).response.startsWith('valid-') } : { token: 'challenge-data' }), { headers: { 'Content-Type': 'application/json' } });
  });
  const server = await createServer({ ...serverOptions, dataFile: join(directory, 'rooms.json'), mengConfig: null, oracleGate: {
    enabled: true, capOrigin: 'http://private-cap.local:3000', siteKey: 'test-site', secret: 'private-cap-secret-123456',
    hashingSecret: 'Independent-Oracle-Hashing-Secret!2026', fetchImpl, ...oracleOverrides,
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
    const oracle = challenge.data.oracle;
    const result = await request('/api/oracle-gate/verify', { body: { challengeId: oracle.challengeId, capToken: `valid-${++serial}`, ...(oracle.level === 2 ? { choiceId: correctChoice(oracle) } : {}) } });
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
    ['POST', '/api/v1/collector/authorizations/approve', {}, 'login'],
    ['POST', '/api/discussions/a/comments', {}, 'discussion.write'], ['DELETE', '/api/discussions/a/comments/b', {}, 'discussion.write'],
    ['POST', '/api/rooms', {}, 'room.create'], ['POST', '/api/rooms/a/actions', { type: 'join' }, 'room.join'],
    ['POST', '/api/rooms/a/actions', { type: 'skill' }, null], ['POST', '/api/demo/rooms', {}, null],
    ['POST', '/api/account/rewards/redeem', {}, 'reward.redeem'], ['POST', '/api/account/password', {}, 'account.sensitive'],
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

test('every password login requires Cap before checking credentials and preserves account and risk cookies', async t => {
  const h = await fixture(t); await h.seed(); h.jar.delete('zoo_account');
  const originalLogin = h.server.accounts.login.bind(h.server.accounts);
  let credentialChecks = 0;
  h.server.accounts.login = payload => { credentialChecks++; return originalLogin(payload); };
  const body = { name: '测试园长#1015', password: PASSWORD };
  const login = await h.request('/api/auth/login', { body });
  assert.equal(login.status, 428); assert.equal(login.data.oracle.level, 1);
  assert.ok(h.jar.has('oracle_session')); assert.equal(h.jar.has('zoo_account'), false);
  assert.equal(credentialChecks, 0); assert.equal(h.upstreams.length, 0);
  const pass = await h.verify(login);
  assert.equal((await h.request('/api/auth/login', { body, headers: { 'X-Oracle-Pass': pass } })).status, 200);
  assert.equal(credentialChecks, 1); assert.ok(h.jar.has('zoo_account'));
  await h.request('/api/auth/logout', { body: {} });
  h.jar.delete('zoo_account');
  assert.equal((await h.request('/api/auth/login', { body, headers: { 'X-Oracle-Pass': pass } })).status, 403);
  assert.equal(credentialChecks, 1, 'used login proof cannot reach password verification');
  const again = await h.request('/api/auth/login', { body });
  assert.equal(again.status, 428); assert.equal(again.data.oracle.level, 1);
  assert.notEqual(again.data.oracle.challengeId, login.data.oracle.challengeId);
  const wrong = { ...body, password: 'wrong-password' };
  const challenge = await h.request('/api/auth/login', { body: wrong });
  assert.equal(challenge.status, 428); assert.equal(credentialChecks, 1);
  assert.equal((await h.request('/api/auth/login', { body: wrong, headers: { 'X-Oracle-Pass': await h.verify(challenge) } })).status, 401);
  assert.equal(credentialChecks, 2); assert.equal(h.jar.has('zoo_account'), false);
});

test('login Cap failure cannot issue an account cookie or fall through to password authentication', async t => {
  const h = await fixture(t, { fetchImpl: async () => { throw new Error('Cap unavailable'); } });
  await h.seed(); h.jar.delete('zoo_account');
  let checked = false;
  h.server.accounts.login = () => { checked = true; throw new Error('must not check credentials'); };
  const body = { name: '测试园长#1015', password: PASSWORD };
  const challenge = await h.request('/api/auth/login', { body });
  assert.equal(challenge.status, 428); assert.equal(challenge.data.oracle.level, 1);
  const result = await h.request('/api/oracle-gate/verify', { body: { challengeId: challenge.data.oracle.challengeId, capToken: 'valid-outage' } });
  assert.equal(result.status, 503); assert.equal(result.data.code, 'ORACLE_UNAVAILABLE');
  assert.equal(checked, false); assert.equal(h.jar.has('zoo_account'), false);
  assert.equal((await h.request('/api/auth/login', { body })).status, 428);
});

test('browser collector approval requires an account and a fresh Cap pass before the proxy attests its exact payload', async t => {
  const secret = 'test-web-authorization-internal-secret-2026';
  const forwarded = [];
  const platform = httpServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    forwarded.push({ headers: request.headers, body });
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ status: 'approved' }));
  });
  platform.listen(0, '127.0.0.1'); await once(platform, 'listening');
  t.after(async () => { platform.closeAllConnections(); await new Promise(resolve => platform.close(resolve)); });
  const h = await fixture(t, { serverOptions: { platformInternalToken: secret, platformApiOrigin: `http://127.0.0.1:${platform.address().port}` } });
  const path = '/api/v1/collector/authorizations/approve', body = { userCode: 'code-test-1234' };
  assert.equal((await h.request(path, { body })).status, 401);
  const account = (await h.seed()).account;
  const accountHeaders = { 'X-Companion-Account': account.id };
  assert.equal((await h.request(path, { body })).status, 409, 'a stale page cannot approve a different current account');
  assert.equal((await h.request(path, { body, headers: { 'X-Companion-Account': 'another-account' } })).status, 409);
  const challenge = await h.request(path, { body, headers: { ...accountHeaders, 'x-platform-authorization-context': 'hostile-client-value' } });
  assert.equal(challenge.status, 428); assert.equal(challenge.data.oracle.level, 1); assert.equal(forwarded.length, 0);
  const pass = await h.verify(challenge);
  assert.equal((await h.request(path, { body: { userCode: 'different-code' }, headers: { ...accountHeaders, 'X-Oracle-Pass': pass } })).status, 403);
  assert.equal((await h.request(path, { body, headers: { ...accountHeaders, 'X-Oracle-Pass': pass, 'x-platform-authorization-context': 'hostile-client-value' } })).status, 200);
  assert.equal(forwarded.length, 1);
  const sent = forwarded[0];
  assert.deepEqual(sent.body, body);
  assert.ok(readNativeWebAuthorizationContext(sent.headers['x-platform-authorization-context'], {
    body: sent.body, cookie: sent.headers.cookie, authorization: sent.headers.authorization, secret,
  }));
  assert.notEqual(sent.headers['x-platform-authorization-context'], 'hostile-client-value');
  assert.equal(readNativeWebAuthorizationSource(sent.headers['x-platform-authorization-source'], {
    body: sent.body, method: 'POST', path, secret,
  }).clientIp, '127.0.0.1');
  assert.equal((await h.request(path, { body, headers: { ...accountHeaders, 'X-Oracle-Pass': pass } })).status, 403);
  assert.equal(forwarded.length, 1);
  for (const route of ['/collector/v1/authorizations', '/collector/v1/authorizations/0e1c68ba-1379-458e-968e-9fe3e6ee41ae/token']) {
    const input = route.endsWith('/token') ? { pollToken: 'native-private-capability' } : { deviceName: 'browser test' };
    assert.equal((await h.request(route, { body: input, cookies: new Map(), headers: {
      'x-platform-authorization-source': 'hostile-source', 'X-Forwarded-For': '203.0.113.8',
    } })).status, 200);
    const request = forwarded.at(-1);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers['x-platform-authorization-context'], undefined, 'source proof alone cannot approve');
    assert.equal(readNativeWebAuthorizationSource(request.headers['x-platform-authorization-source'], {
      body: input, method: 'POST', path: route, secret,
    }).clientIp, '127.0.0.1', 'only the actual peer can enter native authorization limits');
  }
});

test('native web principal issues a separate session and native logout leaves the browser signed in', async t => {
  const secret = 'test-web-principal-internal-secret-2026';
  const h = await fixture(t, { serverOptions: { platformInternalToken: secret } });
  const browser = await h.seed();
  const path = '/internal/platform/v1/native-web-principal';
  assert.equal((await h.request(path, { body: {}, headers: { 'x-platform-cookie': `zoo_account=${browser.token}` } })).status, 401);
  const headers = { 'x-platform-internal-token': secret, 'x-platform-cookie': `zoo_account=${browser.token}` };
  const result = await h.request(path, { body: {}, headers });
  assert.equal(result.status, 200); assert.equal(result.data.nativeAccount, true);
  assert.equal(result.data.accountId, browser.account.id); assert.notEqual(result.data.accountProof, browser.token);
  assert.equal(h.server.accounts.authenticate(result.data.accountProof).id, browser.account.id);
  assert.equal((await h.request('/internal/platform/v1/native-logout', { body: { nativeAccount: true, accountProof: result.data.accountProof }, headers: { 'x-platform-internal-token': secret } })).status, 200);
  assert.equal(h.server.accounts.authenticate(result.data.accountProof), null);
  assert.equal(h.server.accounts.authenticate(browser.token).id, browser.account.id);
  assert.equal((await h.request(path, { body: {}, headers: { ...headers, 'x-platform-cookie': 'zoo_account=invalid' } })).status, 401);
});

test('changed payloads or a different browser cannot spend another operation’s pass', async t => {
  const h = await fixture(t), body = { name: '守门员#2026', password: PASSWORD, inviteCode: h.invite.code };
  const challenge = await h.request('/api/auth/register', { body }), pass = await h.verify(challenge);
  const changed = await h.request('/api/auth/register', { body: { ...body, name: '其他园长#2026' }, headers: { 'X-Oracle-Pass': pass } });
  assert.equal(changed.status, 403);
  const other = await h.request('/api/auth/register', { body, cookies: new Map(), headers: { 'X-Oracle-Pass': pass } }); assert.equal(other.status, 403);
  assert.equal((await h.request('/api/auth/register', { body, headers: { 'X-Oracle-Pass': pass } })).status, 201);
});

test('HTTP L2 uses three animals, spends a wrong click, and only admits a fresh correct Cap-verified choice', async t => {
  const h = await fixture(t); await h.seed(); h.jar.delete('zoo_account');
  const wrongBody = { name: '测试园长#1015', password: 'wrong-password' };
  for (let index = 0; index < 6; index++) {
    let result = await h.request('/api/auth/login', { body: wrongBody });
    if (result.status === 428) result = await h.request('/api/auth/login', { body: wrongBody, headers: { 'X-Oracle-Pass': await h.verify(result) } });
    assert.equal(result.status, 401);
  }
  const body = { name: wrongBody.name, password: PASSWORD };
  const result = await h.request('/api/auth/login', { body }), oracle = result.data.oracle;
  assert.equal(result.status, 428); assert.equal(oracle.level, 2); assert.equal(oracle.interaction.kind, 'animal-choice');
  assert.equal(oracle.interaction.choices.length, 3); assert.equal(oracle.interaction.answer, undefined);
  const legacy = await h.request('/api/oracle-gate/verify', { body: { challengeId: oracle.challengeId, capToken: 'valid-legacy', acknowledged: true } });
  assert.equal(legacy.status, 400); assert.equal(legacy.data.code, 'ORACLE_INTERACTION_REQUIRED');
  const wrong = oracle.interaction.choices.find(choice => choice.id !== correctChoice(oracle));
  const failed = await h.request('/api/oracle-gate/verify', { body: { challengeId: oracle.challengeId, capToken: 'valid-wrong-choice', choiceId: wrong.id } });
  assert.equal(failed.status, 400); assert.equal(failed.data.code, 'ORACLE_WRONG_CHOICE'); assert.equal(failed.data.token, undefined);
  const retry = await h.request('/api/oracle-gate/verify', { body: { challengeId: oracle.challengeId, capToken: 'valid-second-choice', choiceId: correctChoice(oracle) } });
  assert.equal(retry.status, 409); assert.equal(retry.data.code, 'ORACLE_CHALLENGE_USED'); assert.equal(h.jar.has('zoo_account'), false);
  const fresh = await h.request('/api/auth/login', { body });
  assert.notEqual(fresh.data.oracle.challengeId, oracle.challengeId);
  const noCap = await h.request('/api/oracle-gate/verify', { body: { challengeId: fresh.data.oracle.challengeId, choiceId: correctChoice(fresh.data.oracle) } });
  assert.equal(noCap.status, 400); assert.equal(noCap.data.code, 'ORACLE_INVALID_CHALLENGE');
  const pass = await h.verify(fresh);
  assert.equal((await h.request('/api/auth/login', { body, headers: { 'X-Oracle-Pass': pass } })).status, 200);
  assert.equal((await h.request('/api/auth/login', { body, headers: { 'X-Oracle-Pass': pass } })).status, 403);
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

test('an anonymous browser with a current challenge can load only local verification assets and the fixed Cap proxy', async t => {
  const h = await fixture(t);
  assert.equal((await h.request('/api/auth/register', { body: { name: '资源验证#2026', password: PASSWORD, inviteCode: h.invite.code } })).status, 428);
  for (const path of ['/js/oracle-gate.js', '/css/oracle-gate.css', '/oracle-assets/widget.js', '/oracle-assets/pako_inflate.min.js', '/oracle-assets/cap_wasm_bg.wasm', '/oracle-assets/cap_wasm.js', '/oracle-assets/hashwx.wasm', '/oracle-assets/runner.html', '/oracle-assets/runner.js']) {
    const result = await h.request(path); assert.equal(result.status, 200, path); assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(result.headers.get('cache-control'), 'private, no-store'); assert.equal(result.headers.get('cross-origin-resource-policy'), 'same-origin');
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

test('naked resource or Cap requests cannot mint sessions, load verification bytes or reach Cap', async t => {
  const h = await fixture(t);
  const assets = ['/js/oracle-gate.js', '/css/oracle-gate.css', '/oracle-assets/runner.html', '/oracle-assets/runner.js', '/oracle-assets/widget.js', '/oracle-assets/cap_wasm_bg.wasm', '/oracle-assets/hashwx.wasm', '/oracle-assets/pako_inflate.min.js', '/oracle-assets/cap_wasm.js'];
  const auth = await h.request('/auth'); assert.equal(auth.status, 200); assert.equal(h.jar.has('oracle_session'), false);
  for (const path of assets) {
    const result = await h.request(path); assert.equal(result.status, 401, path); assert.equal(result.data.code, 'ORACLE_SESSION_REQUIRED');
    assert.equal(result.headers.get('set-cookie'), null); assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.equal(result.headers.get('cross-origin-resource-policy'), 'same-origin');
  }
  for (const path of ['/api/oracle-gate/cap/challenge', '/api/oracle-gate/cap/redeem']) {
    const result = await h.request(path, { body: {} }); assert.equal(result.status, 401); assert.equal(result.data.code, 'ORACLE_SESSION_REQUIRED');
  }
  assert.equal(h.jar.has('oracle_session'), false); assert.equal(h.upstreams.length, 0);
  await h.seed();
  for (const path of assets) assert.equal((await h.request(path)).status, 401, 'account authentication alone does not expose Oracle assets');
  const body = { name: '测试园长#1015', password: PASSWORD };
  const challenge = await h.request('/api/auth/login', { body });
  assert.equal(challenge.status, 428);
  await h.request('/api/auth/login', { body, headers: { 'X-Oracle-Pass': await h.verify(challenge) } });
  assert.ok(h.jar.has('oracle_session'));
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 403, 'a valid idle session is insufficient');
  assert.equal((await h.request('/api/oracle-gate/cap/challenge', { body: {} })).status, 403);
  assert.equal(h.upstreams.length, 1, 'only login proof verification reached Cap; idle resource requests did not');
});

test('authenticated static aliases cannot bypass the current-challenge Oracle asset routes', async t => {
  const h = await fixture(t); await h.seed();
  const aliases = ['/vendor/cap/widget.js', '/vendor/cap/cap_wasm_bg.wasm', '/vendor/cap/manifest.json',
    '/oracle-cap-runner.html', '/js/oracle-cap-runner.js', '/js/%6fracle-gate.js', '/css/%6fracle-gate.css',
    '/vendor%2fcap%2fwidget.js', '/vendor%5ccap%5cwidget.js', '/VENDOR/CAP/widget.js',
    '/JS/ORACLE-GATE.JS', '/js/oracle-gate.js.', '/js/oracle-gate.js%20', '/js/oracle-gate.js::%24DATA',
    '/vendor./cap%20/widget.js', '/js/unused%2f..%2foracle-gate.js'];
  const assertAliasesDenied = async () => {
    for (const path of aliases) for (const method of ['GET', 'HEAD']) {
      const result = await h.request(path, { method, headers: { Range: 'bytes=0-10', 'If-None-Match': '*' } });
      assert.equal(result.status, 404, method + ' ' + path); assert.equal(result.headers.get('etag'), null);
      if (method === 'HEAD') assert.equal(result.data, '');
    }
  };
  await assertAliasesDenied();
  assert.equal((await h.request('/js/oracle-gate.js')).status, 401, 'an account alone cannot use the canonical route');
  const challenge = await h.request('/api/auth/recover', { body: { name: '测试园长#1015' } });
  assert.equal(challenge.status, 428);
  await assertAliasesDenied();
  for (const path of ['/js/oracle-gate.js', '/css/oracle-gate.css', '/oracle-assets/widget.js', '/oracle-assets/runner.html']) {
    for (const method of ['GET', 'HEAD']) assert.equal((await h.request(path, { method })).status, 200, method + ' ' + path);
  }
  assert.equal(h.upstreams.length, 0, 'loading or rejecting backing files never calls Cap');
});

test('real static path aliases into Oracle backing directories remain unavailable', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-oracle-static-alias-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const path of ['js', 'vendor/cap']) await mkdir(join(directory, path), { recursive: true });
  for (const path of ['js/roles.js', 'vendor/cap/widget.js'])
    await copyFile(fileURLToPath(new URL('../../dist/' + path, import.meta.url)), join(directory, path));
  await symlink(join(directory, 'vendor/cap'), join(directory, 'widget-alias'), 'junction');
  const h = await fixture(t, { serverOptions: { staticDirectory: directory } }); await h.seed();
  for (const method of ['GET', 'HEAD']) {
    const result = await h.request('/widget-alias/widget.js', { method });
    assert.equal(result.status, 404, method); assert.equal(result.headers.get('etag'), null);
  }
});

test('challenge assets and Cap reject cross-site, changed subject, consumed and expired challenges', async t => {
  let time = Date.now();
  const h = await fixture(t, { now: () => time });
  const body = { name: '私有资源#2026', password: PASSWORD, inviteCode: h.invite.code };
  const challenge = await h.request('/api/auth/register', { body }); assert.equal(challenge.status, 428);
  for (const headers of [{ 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }, { 'User-Agent': 'Stolen-Cookie-Browser' }]) {
    for (const method of ['GET', 'HEAD']) {
      const asset = await h.request('/oracle-assets/widget.js', { headers, method }); assert.equal(asset.status, 403);
    }
    const cap = await h.request('/api/oracle-gate/cap/challenge', { body: {}, headers }); assert.equal(cap.status, 403);
  }
  assert.equal(h.upstreams.length, 0);
  const head = await h.request('/oracle-assets/cap_wasm_bg.wasm', { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(head.data, '');
  assert.equal(head.headers.get('cache-control'), 'private, no-store');
  const developer = await h.seed();
  body.inviteCode = h.server.accounts.createInvite(developer.account.id, { tier: 'ordinary' }).code;
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 403, 'changing account changes the challenge subject');
  h.jar.delete('zoo_account');
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 200);
  time += 120_000;
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 403);
  assert.equal((await h.request('/api/oracle-gate/cap/challenge', { body: {} })).status, 403);
  const fresh = await h.request('/api/auth/register', { body }); assert.equal(fresh.status, 428);
  const pass = await h.verify(fresh);
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 200, 'verified but unconsumed proof still owns the current flow');
  assert.equal((await h.request('/api/auth/register', { body, headers: { 'X-Oracle-Pass': pass } })).status, 201);
  h.jar.delete('zoo_account');
  assert.equal((await h.request('/oracle-assets/widget.js')).status, 403, 'consumed challenge no longer authorizes assets');
  assert.equal((await h.request('/api/oracle-gate/cap/redeem', { body: {} })).status, 403);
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
  for (const path of ['/vendor/cap/widget.js', '/js/%6fracle-gate.js', '/oracle-cap-runner.html'])
    assert.equal((await h.request(path)).status, 404, 'disabled deployments cannot serve backing files through static aliases');
});
