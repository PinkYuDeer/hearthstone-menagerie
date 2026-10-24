import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, fail, sha, unseal } from '../../services/platform/contracts.ts';
import { createNativeWebAuthorizationContext, readNativeWebAuthorizationContext, createNativeWebAuthorizationSource, readNativeWebAuthorizationSource } from '../../lib/native-web-authorization-context.mjs';

const secret = 'native-web-authorization-isolated-test-secret-2026';
const privacyVersion = '2026-10-16';
const createPath = '/collector/v1/authorizations', approvePath = '/api/v1/collector/authorizations/approve';
const createBody = { deviceName: 'Test Windows', clientVersion: 'native-test/1', privacyVersion };
const pgTest = { skip: !process.env.PLATFORM_TEST_DATABASE_URL };
let nextPeer = 1;
function approvalHeaders(body, account = 'A', extra = {}) {
  const cookie = 'zoo_account=website-' + account;
  return { cookie, 'x-platform-authorization-context': createNativeWebAuthorizationContext({ body, cookie }, secret), ...extra };
}
async function postgresFixture(t) {
  const id = randomUUID(), peer = '198.51.100.' + nextPeer++;
  const accounts = Object.fromEntries(['A', 'B'].map(key => [key, { accountId: 'web-account-' + key + '-' + id,
    accountName: '网站玩家' + key + '#1001', accountProof: 'dedicated-web-proof-' + key + '-' + id,
    expiresAt: new Date(Date.now() + 86400000).toISOString() }]));
  let bridgeCalls = 0;
  const bridge = async (action, body, headers) => {
    if (action === 'native-web-principal') {
      bridgeCalls++;
      assert.deepEqual(body, {}, 'browser authorization never requires a room');
      const key = /^zoo_account=website-([AB])$/.exec(headers['x-platform-cookie'] ?? '')?.[1];
      if (!key) fail(401, 'account_required');
      return accounts[key];
    }
    if (action === 'native-handshake') return { status: 'ready', accountId: body.accountId, accountName: body.accountName,
      roomId: 'web-room-' + id, playerId: 'web-player-' + id };
    if (action === 'validate') return { valid: true, tasks: [] };
    throw new Error('Unexpected bridge action: ' + action);
  };
  const config = { connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret,
    bridge, publicOrigin: 'https://zoo.example.test' };
  let app = await createPlatformApp(config);
  t.after(() => app.close());
  const post = async (url, body, headers = {}, remoteAddress = peer) => {
    const response = await app.inject({ method: 'POST', url, payload: body, headers, remoteAddress });
    return { status: response.statusCode, body: response.json(), headers: response.headers };
  };
  return { id, peer, accounts, get app() { return app; }, get bridgeCalls() { return bridgeCalls; }, post,
    create: (body = {}, headers = {}) => post(createPath, { ...createBody, ...body }, headers),
    approve: (authorization, account = 'A', extra = {}) => {
      const body = { userCode: authorization.userCode };
      return post(approvePath, body, approvalHeaders(body, account, extra));
    },
    poll: (authorization, pollToken = authorization.pollToken) => post(createPath + '/' + authorization.authorizationId + '/token', { pollToken }),
    restart: async () => { await app.close(); app = await createPlatformApp(config); },
  };
}

test('website approval signatures bind all forwarded credentials and body with a short lifetime', () => {
  const input = { body: { userCode: 'TEST-CODE-123' }, cookie: 'zoo_account=browser', authorization: 'Bearer website', now: 1800000000000 };
  const proof = createNativeWebAuthorizationContext(input, secret);
  assert.deepEqual(readNativeWebAuthorizationContext(proof, { ...input, secret }), { issuedAt: input.now });
  for (const changed of [{ body: { userCode: 'OTHER-CODE' } }, { cookie: '' }, { authorization: '' }, { secret: secret + '-wrong' },
    { now: input.now + 30001 }, { now: input.now - 5001 }]) {
    assert.equal(readNativeWebAuthorizationContext(proof, { ...input, secret, ...changed }), null);
  }
  assert.equal(readNativeWebAuthorizationContext(proof + 'x', { ...input, secret }), null);
  assert.equal(readNativeWebAuthorizationContext(undefined, { ...input, secret }), null);
  assert.throws(() => createNativeWebAuthorizationContext(input, 'short'));
});

test('native authorization source signatures bind the real IP to one method, path and body without granting approval', () => {
  const input = { body: createBody, clientIp: '203.0.113.17', method: 'POST', path: createPath, now: 1800000000000 };
  const source = createNativeWebAuthorizationSource(input, secret);
  assert.deepEqual(readNativeWebAuthorizationSource(source, { ...input, secret }), { clientIp: input.clientIp, issuedAt: input.now });
  for (const changed of [{ body: { ...createBody, name: 'changed' } }, { method: 'PUT' }, { path: approvePath },
    { secret: secret + '-wrong' }, { now: input.now + 30001 }, { now: input.now - 5001 }]) {
    assert.equal(readNativeWebAuthorizationSource(source, { ...input, secret, ...changed }), null);
  }
  assert.equal(readNativeWebAuthorizationContext(source, { ...input, secret }), null);
  const approval = createNativeWebAuthorizationContext(input, secret);
  assert.equal(readNativeWebAuthorizationSource(approval, { ...input, secret }), null);
  assert.throws(() => createNativeWebAuthorizationSource({ ...input, clientIp: 'forged' }, secret));
});

test('approval HTTP requires a website signature and rejects arbitrary identity fields before consulting authority', async t => {
  let authorityCalls = 0, approved = 0;
  const identity = { accountId: 'real-account', accountName: '网站玩家#1001', accountProof: 'private-dedicated-proof', expiresAt: '2030-01-01T00:00:00Z' };
  const store = { epoch: 'test', limits: DEFAULT_LIMITS, async limitNativeAuthorization() {},
    async approveNativeAuthorization(code, principal) { assert.equal(code, 'TEST-CODE'); assert.deepEqual(principal, identity); approved++; return { status: 'approved', account: { id: identity.accountId, name: identity.accountName } }; } };
  const app = await createPlatformApp({ store, internalToken: secret, pairingSecret: secret, bridge: async (action, body) => {
    authorityCalls++; assert.equal(action, 'native-web-principal'); assert.deepEqual(body, {}); return identity;
  } });
  t.after(() => app.close());
  const body = { userCode: 'TEST-CODE' }, post = (value, headers) => app.inject({ method: 'POST', url: approvePath, payload: value, headers });
  assert.equal((await post(body, { cookie: 'zoo_account=website-A' })).statusCode, 403);
  assert.equal((await post(body, { ...approvalHeaders(body), cookie: 'zoo_account=other' })).statusCode, 403);
  const sourceOnly = { cookie: 'zoo_account=website-A', 'x-platform-authorization-source': createNativeWebAuthorizationSource({ body,
    method: 'POST', path: approvePath, clientIp: '203.0.113.17' }, secret) };
  assert.equal((await post(body, sourceOnly)).statusCode, 403, 'signed source metadata never attests an Oracle pass');
  assert.equal((await post(body, { ...approvalHeaders(body), 'x-platform-authorization-source': 'forged' })).statusCode, 400);
  const forged = { ...body, accountId: identity.accountId };
  assert.equal((await post(forged, approvalHeaders(forged))).statusCode, 400);
  assert.equal((await post(body, approvalHeaders(body, 'A', { 'sec-fetch-site': 'cross-site' }))).statusCode, 403);
  assert.equal(authorityCalls, 0);
  const response = await post(body, approvalHeaders(body));
  assert.equal(response.statusCode, 200); assert.equal(approved, 1); assert.equal(authorityCalls, 1);
  assert.equal(response.json().accountProof, undefined); assert.equal(response.json().sessionToken, undefined);
});

test('PostgreSQL browser authorization persists an encrypted, retryable native session without any room', pgTest, async t => {
  const f = await postgresFixture(t);
  for (const extra of [{ accountId: 'forged' }, { accountProof: 'forged' }, { roomId: 'forged' }, { privacyVersion: 'wrong' }]) {
    assert.equal((await f.create(extra)).status, 400);
  }
  const created = await f.create(); assert.equal(created.status, 201);
  const authorization = created.body;
  assert.match(authorization.authorizationId, /^[0-9a-f-]{36}$/);
  assert.match(authorization.pollToken, /^[A-Za-z0-9_-]{43}$/);
  const uri = new URL(authorization.verificationUri);
  assert.equal(uri.origin, 'https://zoo.example.test'); assert.equal(uri.pathname, '/companion-authorize.html');
  assert.deepEqual([...uri.searchParams.entries()], [['code', authorization.userCode]]);
  assert.ok(Date.parse(authorization.expiresAt) - Date.now() <= 300000);
  assert.equal((await f.app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_sessions WHERE account_id=$1', [f.accounts.A.accountId])).rows[0].n, 0);
  assert.deepEqual(await f.poll(authorization).then(result => ({ status: result.status, body: result.body })), { status: 202, body: { status: 'pending' } });
  assert.equal((await f.poll(authorization, 'wrong-secret')).status, 403);
  assert.equal((await f.app.platformStore.pool.query('SELECT poll_count FROM platform_native_authorizations WHERE id=$1', [authorization.authorizationId])).rows[0].poll_count, 1);
  assert.equal((await f.post(approvePath, { userCode: authorization.userCode }, { cookie: 'zoo_account=website-A' })).status, 403);
  assert.equal(f.bridgeCalls, 0);
  const approval = await f.approve(authorization);
  assert.equal(approval.status, 200); assert.equal(approval.body.status, 'approved');
  assert.equal(approval.body.authorizationId, authorization.authorizationId);
  assert.equal(approval.body.sessionToken, undefined); assert.equal(approval.body.accountProof, undefined);
  const poll = await f.poll(authorization); assert.equal(poll.status, 200);
  assert.match(poll.body.sessionToken, /^zsession_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(poll.body.account, { id: f.accounts.A.accountId, name: f.accounts.A.accountName });
  assert.equal(poll.body.privacyVersion, privacyVersion); assert.equal(poll.body.serverRecoveryEpoch, f.app.platformStore.epoch);
  assert.equal((await f.app.platformStore.nativeSessionIdentity(poll.body.sessionToken)).accountProof, f.accounts.A.accountProof);
  const stored = (await f.app.platformStore.pool.query('SELECT * FROM platform_native_authorizations WHERE id=$1', [authorization.authorizationId])).rows[0];
  for (const value of [authorization.userCode, authorization.pollToken, poll.body.sessionToken, f.accounts.A.accountProof]) assert.equal(JSON.stringify(stored).includes(value), false);
  assert.equal(JSON.parse(unseal(stored.result_cipher, secret)).sessionToken, poll.body.sessionToken);
  assert.equal(stored.previous_session_cipher, null); assert.equal(stored.resume_device_cipher, null);
  assert.equal((await f.approve(authorization, 'B')).body.code, 'native_authorization_used');
  assert.equal((await f.approve(authorization)).status, 409);
  assert.deepEqual((await f.poll(authorization)).body, poll.body);
  await f.restart();
  assert.deepEqual((await f.poll(authorization)).body, poll.body, 'a lost HTTP response or app restart never rotates a delivered credential');
  assert.equal((await f.poll(authorization, 'wrong-secret')).status, 403);
});

test('PostgreSQL concurrent website approvals issue exactly one native account session', pgTest, async t => {
  const f = await postgresFixture(t), authorization = (await f.create()).body;
  const results = await Promise.all([f.approve(authorization, 'A'), f.approve(authorization, 'B')]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const winner = results.find(result => result.status === 200).body.account;
  const poll = await f.poll(authorization); assert.deepEqual(poll.body.account, winner);
  const rows = (await f.app.platformStore.pool.query('SELECT account_id FROM platform_native_sessions WHERE account_id=ANY($1::text[])', [Object.values(f.accounts).map(account => account.accountId)])).rows;
  assert.deepEqual(rows.map(row => row.account_id), [winner.id]);
});

test('PostgreSQL failed approval rolls back its native session and permits a safe retry before five-minute expiry', pgTest, async t => {
  const f = await postgresFixture(t), authorization = (await f.create({ name: f.accounts.A.accountName })).body;
  assert.equal((await f.approve(authorization, 'B')).body.code, 'native_account_mismatch');
  assert.equal((await f.poll(authorization)).status, 202);
  const store = f.app.platformStore, original = store.newNativeSession;
  store.newNativeSession = async function (...args) { const result = await original.apply(this, args); if (args[6]) throw new Error('simulated response persistence failure'); return result; };
  assert.equal((await f.approve(authorization)).status, 503);
  store.newNativeSession = original;
  assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_native_sessions WHERE account_id=$1', [f.accounts.A.accountId])).rows[0].n, 0);
  assert.equal((await f.poll(authorization)).status, 202);
  assert.equal((await f.approve(authorization)).status, 200);
  const expired = (await f.create()).body;
  await store.pool.query("UPDATE platform_native_authorizations SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.authorizationId]);
  assert.equal((await f.approve(expired)).status, 410);
  assert.equal((await f.poll(expired)).status, 410);
  assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_native_authorizations WHERE id=$1', [expired.authorizationId])).rows[0].n, 0);
});

test('PostgreSQL browser reauthorization enforces saved-session and device ownership while retaining queued capture scope', pgTest, async t => {
  const f = await postgresFixture(t), store = f.app.platformStore;
  const first = await store.newNativeSession(f.accounts.A, createBody.deviceName, createBody.clientVersion, privacyVersion);
  const originalSession = (await store.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(first.sessionToken)])).rows[0];
  const binding = (await store.nativeHandshake(first.sessionToken, f.accounts.A.accountId, 'queued-game', async (action, body) => {
    if (action === 'validate') return { valid: true, tasks: [] };
    return { status: 'ready', accountId: body.accountId, accountName: body.accountName, roomId: 'saved-room-' + f.id, playerId: 'saved-player-' + f.id };
  })).binding;
  assert.equal((await f.create({ resumeDeviceToken: binding.deviceToken }, { authorization: 'Bearer ' + first.sessionToken })).body.code, 'native_resume_credential_conflict');
  const authorization = (await f.create({}, { authorization: 'Bearer ' + first.sessionToken })).body;
  let row = (await store.pool.query('SELECT * FROM platform_native_authorizations WHERE id=$1', [authorization.authorizationId])).rows[0];
  assert.equal(unseal(row.previous_session_cipher, secret), first.sessionToken); assert.equal(JSON.stringify(row).includes(first.sessionToken), false);
  assert.equal((await f.approve(authorization, 'B')).body.code, 'native_account_mismatch');
  assert.equal((await store.pool.query('SELECT token_hash FROM platform_native_sessions WHERE id=$1', [originalSession.id])).rows[0].token_hash, sha(first.sessionToken));
  f.accounts.A.accountProof = 'refreshed-proof-' + f.id;
  assert.equal((await f.approve(authorization)).status, 200);
  const resumed = (await f.poll(authorization)).body;
  assert.notEqual(resumed.sessionToken, first.sessionToken);
  await assert.rejects(store.nativeSessionIdentity(first.sessionToken), { code: 'native_session_invalid' });
  assert.equal((await store.pool.query('SELECT id FROM platform_native_sessions WHERE token_hash=$1', [sha(resumed.sessionToken)])).rows[0].id, originalSession.id);
  assert.equal((await store.device(binding.deviceToken)).accountProof, f.accounts.A.accountProof);
  const deviceAuthorization = (await f.create({ resumeDeviceToken: binding.deviceToken })).body;
  row = (await store.pool.query('SELECT * FROM platform_native_authorizations WHERE id=$1', [deviceAuthorization.authorizationId])).rows[0];
  assert.equal(unseal(row.resume_device_cipher, secret), binding.deviceToken);
  assert.equal((await f.approve(deviceAuthorization, 'B')).body.code, 'native_account_mismatch');
  f.accounts.A.accountProof = 'device-refreshed-proof-' + f.id;
  assert.equal((await f.approve(deviceAuthorization)).status, 200);
  const deviceResumed = (await f.poll(deviceAuthorization)).body;
  assert.equal((await store.nativeSessionIdentity(deviceResumed.sessionToken)).nativeSessionId, originalSession.id);
  const device = await store.device(binding.deviceToken);
  assert.equal(device.captureId, binding.captureId); assert.equal(device.roomId, binding.roomId); assert.equal(device.accountProof, f.accounts.A.accountProof);
  await store.pool.query('UPDATE platform_devices SET native_account=false WHERE id=$1', [device.deviceId]);
  const legacy = (await f.create({ resumeDeviceToken: binding.deviceToken })).body;
  assert.equal((await f.approve(legacy)).body.code, 'native_session_resume_not_available');
  await store.pool.query('UPDATE platform_devices SET native_account=true WHERE id=$1', [device.deviceId]);
  await store.logoutNativeSession(deviceResumed.sessionToken, async () => ({ loggedOut: true }));
  const revoked = (await f.create({ resumeDeviceToken: binding.deviceToken })).body;
  assert.equal((await f.approve(revoked)).body.code, 'native_session_resume_not_available');
});

test('PostgreSQL authorization admission and polling limits persist with bounded key space and expired secrets are cleaned', pgTest, async t => {
  const f = await postgresFixture(t), store = f.app.platformStore;
  let peer = '203.0.113.1';
  for (let candidate = 1; candidate < 254; candidate++) {
    peer = '203.0.113.' + candidate;
    const bucket = Number.parseInt(sha(peer).slice(0, 8), 16) % 4096;
    if (!(await store.pool.query("SELECT 1 FROM platform_native_authorization_rates WHERE kind='create' AND bucket=$1", [bucket])).rowCount) break;
  }
  for (let index = 0; index < 60; index++) assert.equal((await f.post(createPath, createBody, {}, peer)).status, 201);
  assert.equal((await f.post(createPath, createBody, {}, peer)).status, 429);
  await f.restart();
  assert.equal((await f.post(createPath, createBody, {}, peer)).status, 429);
  const authorization = (await f.create()).body;
  for (let index = 0; index < 180; index++) assert.equal((await f.poll(authorization)).status, 202);
  assert.equal((await f.poll(authorization)).status, 429);
  assert.equal((await f.app.platformStore.pool.query('SELECT poll_count FROM platform_native_authorizations WHERE id=$1', [authorization.authorizationId])).rows[0].poll_count, 181);
  assert.equal((await f.app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_authorization_rates')).rows[0].n <= 3 * 4096, true);
  await assert.rejects(f.app.platformStore.pool.query("INSERT INTO platform_native_authorization_rates(kind,bucket,count,expires_at) VALUES('poll',4096,1,now())"));
  await f.app.platformStore.pool.query("UPDATE platform_native_authorizations SET expires_at=now()-interval '1 second' WHERE id=$1", [authorization.authorizationId]);
  const afterExpiry = await f.create(); assert.equal(afterExpiry.status, 201);
  assert.equal((await f.app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_authorizations WHERE id=$1', [authorization.authorizationId])).rows[0].n, 0);
});

test('PostgreSQL seven browser-login clients behind one website loopback proxy retain independent authenticated poll quotas', pgTest, async t => {
  const f = await postgresFixture(t), clients = [];
  const sourceHeaders = (body, path, clientIp) => ({ 'x-platform-authorization-source': createNativeWebAuthorizationSource({ body,
    method: 'POST', path, clientIp }, secret) });
  for (let index = 0; index < 7; index++) {
    const ip = '192.0.2.' + (index + 30);
    const created = await f.post(createPath, createBody, sourceHeaders(createBody, createPath, ip), '127.0.0.1');
    assert.equal(created.status, 201);
    clients.push({ ip, authorization: created.body });
  }
  // Seven clients each polling every two seconds make 210 requests/minute.
  // The website's shared socket address must not turn that into one quota.
  for (const sameNat of [false, true]) for (let round = 0; round < 30; round++) {
    const results = await Promise.all(clients.map(({ ip, authorization }) => {
      const path = createPath + '/' + authorization.authorizationId + '/token', body = { pollToken: authorization.pollToken };
      return f.post(path, body, sourceHeaders(body, path, sameNat ? '192.0.2.250' : ip), '127.0.0.1');
    }));
    for (const result of results) assert.equal(result.status, 202);
  }
  for (const { ip, authorization } of clients) {
    const body = { userCode: authorization.userCode };
    const approval = await f.post(approvePath, body, { ...approvalHeaders(body), ...sourceHeaders(body, approvePath, ip) }, '127.0.0.1');
    assert.equal(approval.status, 200);
    const path = createPath + '/' + authorization.authorizationId + '/token', pollBody = { pollToken: authorization.pollToken };
    assert.equal((await f.post(path, pollBody, sourceHeaders(pollBody, path, ip), '127.0.0.1')).status, 200);
  }
  assert.equal((await f.app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_sessions WHERE account_id=$1', [f.accounts.A.accountId])).rows[0].n, 7);
});

test('PostgreSQL authorization capacity remains bounded across independent creators and expired grants release their encrypted secrets', pgTest, async t => {
  const f = await postgresFixture(t), store = f.app.platformStore, prefix = 'capacity-' + f.id + '-';
  const count = (await store.pool.query('SELECT count(*)::int AS n FROM platform_native_authorizations')).rows[0].n;
  await store.pool.query(`INSERT INTO platform_native_authorizations(id,user_code_hash,poll_hash,device_name,client_version,privacy_version,expires_at)
    SELECT $1||n::text,$1||'code-'||n::text,$1||'poll','capacity-test','test',$3,clock_timestamp()+interval '5 minutes'
    FROM generate_series(1,$2::int) AS n`, [prefix, 10000 - count, privacyVersion]);
  const full = await f.create(); assert.equal(full.status, 429); assert.equal(full.body.code, 'native_authorization_capacity');
  assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_native_authorizations')).rows[0].n, 10000);
  await store.pool.query("UPDATE platform_native_authorizations SET expires_at=now()-interval '1 second' WHERE id LIKE $1", [prefix + '%']);
  await store.cleanupNativeAuthorizations();
  assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_native_authorizations WHERE id LIKE $1', [prefix + '%'])).rows[0].n, 0);
  assert.equal((await f.create()).status, 201);
});
