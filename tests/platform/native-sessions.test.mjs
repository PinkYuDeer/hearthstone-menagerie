import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, PROFILE_DIGEST, fail, sha, unseal } from '../../services/platform/contracts.ts';

const secret = 'native-session-test-secret-at-least-32-bytes';
const privacyVersion = '2026-10-16';
const loginBody = { name: '原站玩家#1001', password: 'website-password', deviceName: 'Test Windows', privacyVersion };

test('native HTTP login requires privacy consent, bounds credentials and rate limits attempts without borrowing browser identity', async t => {
  let logins = 0, handshakes = 0;
  const principal = { accountId: 'real-account', accountName: loginBody.name, accountProof: 'private-proof', expiresAt: '2030-01-01T00:00:00Z' };
  const store = { epoch: 'test-epoch', limits: DEFAULT_LIMITS,
    async newNativeSession(identity, deviceName, clientVersion, privacy, previousToken, resumeDeviceToken) {
      assert.deepEqual(identity, principal); assert.equal(deviceName, loginBody.deviceName); assert.equal(clientVersion, 'native/1'); assert.equal(privacy, privacyVersion);
      assert.equal(previousToken, undefined);
      assert.equal(resumeDeviceToken, undefined);
      assert.equal(identity.password, undefined);
      return { sessionToken: 'zsession_fixture', account: { id: identity.accountId, name: identity.accountName }, privacyVersion, serverRecoveryEpoch: this.epoch };
    },
    async nativeHandshake(token, accountId, gameSessionId, resolve, context) {
      handshakes++; assert.equal(token, 'zsession_fixture'); assert.equal(accountId, principal.accountId); assert.equal(gameSessionId, 'game-2');
      assert.deepEqual(context, { restoredGameSnapshot: true, previousGameSessionId: 'game-1', gameUuid: 'uuid-1', gameActive: false });
      return { status: 'waiting_room', accountId, accountName: principal.accountName };
    },
  };
  const app = await createPlatformApp({ store, internalToken: secret, pairingSecret: secret, nativeLoginIpLimit: 50, nativeLoginAccountLimit: 2,
    bridge: async (action, body, headers) => {
      assert.equal(action, 'native-login'); assert.deepEqual(body, { name: loginBody.name, password: loginBody.password });
      assert.deepEqual(Object.keys(headers), ['x-platform-native-context']);
      assert.equal(typeof headers['x-platform-native-context'], 'string'); logins++;
      return principal;
    },
  });
  t.after(() => app.close());
  const post = (path, body, headers = {}) => app.inject({ method: 'POST', url: path, payload: body, headers });
  assert.equal((await post('/collector/v1/sessions/login', { ...loginBody, privacyVersion: undefined })).statusCode, 400); assert.equal(logins, 0);
  assert.equal((await post('/collector/v1/sessions/login', { ...loginBody, accountId: 'forged' })).statusCode, 400);
  assert.equal((await post('/collector/v1/sessions/login', { ...loginBody, password: 'x'.repeat(1025) })).statusCode, 400);
  const login = await post('/collector/v1/sessions/login', loginBody, { cookie: 'zoo_account=browser-proof', authorization: 'Bearer browser-token' });
  assert.equal(login.statusCode, 200); assert.equal(login.json().account.id, principal.accountId); assert.equal(login.json().accountProof, undefined);
  assert.equal(login.headers['cache-control'], 'no-store');
  assert.equal((await post('/collector/v1/sessions/login', loginBody)).statusCode, 200);
  assert.equal((await post('/collector/v1/sessions/login', loginBody)).statusCode, 429); assert.equal(logins, 2);
  const body = { accountId: principal.accountId, gameSessionId: 'game-2', restoredGameSnapshot: true, previousGameSessionId: 'game-1', gameUuid: 'uuid-1', gameActive: false };
  assert.equal((await post('/collector/v1/sessions/handshake', body)).statusCode, 401);
  assert.equal((await post('/collector/v1/sessions/handshake', { ...body, roomId: 'injected' }, { authorization: 'Bearer zsession_fixture' })).statusCode, 400);
  assert.equal((await post('/collector/v1/sessions/handshake', { ...body, gameActive: 'false' }, { authorization: 'Bearer zsession_fixture' })).statusCode, 400);
  assert.equal((await post('/collector/v1/sessions/handshake', { ...body, gameActive: true, gameSessionId: undefined }, { authorization: 'Bearer zsession_fixture' })).statusCode, 400);
  assert.equal((await post('/collector/v1/sessions/handshake', body, { authorization: 'Bearer zsession_fixture' })).statusCode, 200); assert.equal(handshakes, 1);
});

test('native HTTP login forwards only a native resume bearer after website password verification', async t => {
  const previousToken = 'zsession_' + 'x'.repeat(43), order = [];
  const app = await createPlatformApp({ store: { epoch: 'epoch', limits: DEFAULT_LIMITS,
    async newNativeSession(identity, deviceName, clientVersion, privacy, token) {
      order.push('persist'); assert.equal(token, previousToken); assert.equal(identity.accountId, 'same-account'); return { sessionToken: 'rotated' };
    } }, internalToken: secret, pairingSecret: secret,
    bridge: async (action, body) => { order.push('website-password'); assert.equal(action, 'native-login'); assert.equal(body.password, loginBody.password); return { accountId: 'same-account' }; },
  });
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/collector/v1/sessions/login', payload: loginBody, headers: { authorization: 'Bearer ' + previousToken } });
  assert.equal(response.statusCode, 200); assert.deepEqual(order, ['website-password', 'persist']);
});

test('native HTTP handshakes forward bounded mid-game joins and reject invalid or replay combinations', async t => {
  const contexts = [];
  const app = await createPlatformApp({ store: { epoch: 'epoch', limits: DEFAULT_LIMITS,
    async nativeHandshake(token, accountId, gameSessionId, resolve, context) {
      assert.equal(token, 'zsession_fixture'); assert.equal(accountId, 'account'); assert.equal(gameSessionId, 'current-game');
      contexts.push(context); return { status: 'waiting_room', accountId };
    } }, internalToken: secret, pairingSecret: secret,
    bridge: async () => assert.fail('A protocol validation fixture must not resolve account authority'),
  });
  t.after(() => app.close());
  const body = { accountId: 'account', gameSessionId: 'current-game', joinedInProgress: true,
    previousGameSessionId: 'previous-game', gameUuid: 'current-uuid', gameActive: true };
  const post = payload => app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', payload,
    headers: { authorization: 'Bearer zsession_fixture' } });
  for (const joinedInProgress of ['true', 1, null, [], {}]) {
    const response = await post({ ...body, joinedInProgress });
    assert.equal(response.statusCode, 400); assert.equal(response.json().code, 'invalid_joinedInProgress');
  }
  const missing = await post({ ...body, gameSessionId: undefined });
  assert.equal(missing.statusCode, 400); assert.equal(missing.json().code, 'joined_game_session_required');
  const replay = await post({ ...body, simulation: { runId: '11111111-1111-4111-8111-111111111111' } });
  assert.equal(replay.statusCode, 400); assert.equal(replay.json().code, 'native_handshake_field_not_allowed');
  assert.deepEqual(contexts, []);
  assert.equal((await post(body)).statusCode, 200);
  assert.deepEqual(contexts[0], { joinedInProgress: true, previousGameSessionId: 'previous-game', gameUuid: 'current-uuid', gameActive: true });
  assert.equal((await post({ ...body, joinedInProgress: false })).statusCode, 200);
  assert.equal(contexts[1].joinedInProgress, false);
  for (const gameConnectionKey of [null, '', 'A'.repeat(64), ['a'.repeat(64)], 'short']) {
    const response = await post({ ...body, gameConnectionKey });
    assert.equal(response.statusCode, 400); assert.equal(response.json().code, 'invalid_game_connection_key');
  }
  const gameConnectionKey = 'a'.repeat(64);
  assert.equal((await post({ ...body, gameConnectionKey })).statusCode, 200);
  assert.equal(contexts.at(-1).gameConnectionKey, gameConnectionKey);
  assert.equal((await post({ ...body, gameConnectionKey, gameSessionId: undefined })).json().code, 'invalid_game_connection_key');
  // The removed log replay field is rejected before any other validation.
  assert.equal((await post({ ...body, gameConnectionKey,
    simulation: { runId: '11111111-1111-4111-8111-111111111111' } })).json().code, 'native_handshake_field_not_allowed');
  for (const simulation of [{}, { runId: '11111111-1111-4111-8111-111111111111', setupOnly: true }]) {
    const response = await post({ accountId: 'account', simulation });
    assert.equal(response.statusCode, 400); assert.equal(response.json().code, 'native_handshake_field_not_allowed');
  }
});

test('native HTTP device recovery requires website password verification and rejects conflicting resume credentials', async t => {
  const deviceToken = 'zdev_' + 'd'.repeat(43), previousToken = 'zsession_' + 's'.repeat(43), order = [];
  const app = await createPlatformApp({ store: { epoch: 'epoch', limits: DEFAULT_LIMITS,
    async newNativeSession(identity, deviceName, clientVersion, privacy, previous, resumeDeviceToken) {
      order.push('persist'); assert.equal(previous, undefined); assert.equal(resumeDeviceToken, deviceToken);
      assert.equal(identity.accountId, 'same-account'); return { sessionToken: 'rotated' };
    } }, internalToken: secret, pairingSecret: secret,
    bridge: async (action, body) => {
      order.push('website-password'); assert.equal(action, 'native-login');
      assert.deepEqual(Object.keys(body).sort(), ['name', 'password']);
      if (body.password !== loginBody.password) fail(401, 'account_login_invalid');
      return { accountId: 'same-account' };
    },
  });
  t.after(() => app.close());
  const post = (payload, headers = {}) => app.inject({ method: 'POST', url: '/collector/v1/sessions/login', payload, headers });
  const body = { ...loginBody, resumeDeviceToken: deviceToken };
  assert.equal((await post({ ...body, password: undefined })).statusCode, 400); assert.deepEqual(order, []);
  assert.equal((await post({ ...body, password: 'wrong' })).statusCode, 401); assert.deepEqual(order, ['website-password']);
  order.length = 0;
  assert.equal((await post(body)).statusCode, 200); assert.deepEqual(order, ['website-password', 'persist']);
  order.length = 0;
  const conflict = await post(body, { authorization: 'Bearer ' + previousToken });
  assert.equal(conflict.statusCode, 400); assert.equal(conflict.json().code, 'native_resume_credential_conflict'); assert.deepEqual(order, []);
  assert.equal((await app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', payload: { accountId: 'same-account' },
    headers: { authorization: 'Bearer ' + deviceToken } })).statusCode, 401);
});

test('account authority outages have a specific recoverable response and redact native bearer secrets from HTTP logs', async t => {
  const logs = [];
  const app = await createPlatformApp({ store: { epoch: 'epoch', limits: DEFAULT_LIMITS }, internalToken: secret, pairingSecret: secret,
    logger: { level: 'info', stream: { write: value => logs.push(value) } },
    bridge: async () => fail(503, 'account_authority_unavailable'),
  });
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/collector/v1/sessions/login', payload: { ...loginBody, resumeDeviceToken: 'zdev_' + 'd'.repeat(43) },
    headers: { authorization: 'Bearer secret-native-session', cookie: 'secret-browser-cookie' } });
  assert.equal(response.statusCode, 503); assert.equal(response.json().code, 'account_authority_unavailable');
  assert.match(response.json().error, /网站账号服务未连接/);
  const output = logs.join('');
  for (const value of ['secret-native-session', 'secret-browser-cookie', loginBody.password, 'zdev_' + 'd'.repeat(43)]) assert.equal(output.includes(value), false);
});

test('PostgreSQL native sessions persist encrypted account authority, stable game scopes, restoration aliases and automatic readiness',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const id = randomUUID(), accountId = 'native-account-' + id, accountName = loginBody.name;
  const accountProof = 'real-account-proof-' + id;
  let currentRoom = null, revoked = false, nativeResolveCount = 0, lastNativeBody;
  let upstreamLogoutOffline = false;
  const memberships = new Map();
  let restorePreviousGameSessionId;
  const bridge = async (action, body) => {
    if (action === 'native-login') {
      if (body.password !== loginBody.password) fail(401, 'account_login_invalid');
      return { accountId, accountName, accountProof, nativeAccount: true, expiresAt: new Date(Date.now() + 86400000).toISOString() };
    }
    assert.equal(body.accountId, accountId); assert.equal(body.accountProof, accountProof); assert.equal(body.nativeAccount, true);
    if (action === 'native-logout') { if (upstreamLogoutOffline) fail(503, 'account_authority_unavailable'); return { loggedOut: true }; }
    if (revoked) fail(403, 'account_authorization_revoked');
    if (action === 'validate') {
      assert.equal(memberships.get(body.roomId), body.playerId);
      return { valid: true, tasks: [], capturePlan: { roomId: body.roomId } };
    }
    assert.equal(action, 'native-handshake'); nativeResolveCount++; lastNativeBody = body;
    if (!currentRoom) return { status: 'waiting_room', accountId, accountName };
    if (currentRoom === 'ambiguous') return { status: 'ambiguous_room', accountId, accountName };
    return { status: 'ready', accountId, accountName, roomId: currentRoom, playerId: memberships.get(currentRoom),
      capturePlan: { roomId: currentRoom }, ...(restorePreviousGameSessionId ? { restorePreviousGameSessionId } : {}) };
  };
  const config = { connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret, bridge };
  let app = await createPlatformApp(config); t.after(() => app.close());
  const post = async (path, body, token) => { const result = await app.inject({ method: 'POST', url: path, payload: body,
    headers: token ? { authorization: 'Bearer ' + token } : {} }); return { status: result.statusCode, body: result.json() }; };
  const login = await post('/collector/v1/sessions/login', loginBody); assert.equal(login.status, 200);
  const sessionToken = login.body.sessionToken, handshake = (gameSessionId, extra = {}) => post('/collector/v1/sessions/handshake', { accountId, ...(gameSessionId ? { gameSessionId } : {}), ...extra }, sessionToken);
  assert.match(sessionToken, /^zsession_[A-Za-z0-9_-]{43}$/);
  const session = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(sessionToken)])).rows[0];
  assert.equal(session.account_id, accountId); assert.notEqual(session.account_proof_cipher, accountProof);
  assert.equal(unseal(session.account_proof_cipher, secret), accountProof); assert.equal(JSON.stringify(session).includes(loginBody.password), false); assert.equal(JSON.stringify(session).includes(sessionToken), false);
  assert.equal((await handshake()).body.status, 'waiting_room');
  const mismatch = await post('/collector/v1/sessions/handshake', { accountId: 'forged' }, sessionToken); assert.equal(mismatch.status, 403);
  currentRoom = 'ambiguous'; assert.equal((await handshake()).body.status, 'ambiguous_room');
  currentRoom = 'native-room-a-' + id; memberships.set(currentRoom, 'native-player-a');
  const first = await handshake('game-a'); assert.equal(first.body.status, 'ready'); assert.equal(first.body.binding.profileDigest, PROFILE_DIGEST);
  const original = first.body.binding;
  await handshake('game-a', { gameActive: true });
  assert.equal(lastNativeBody.gameActive, true, 'authenticated activity reaches the room authority');
  assert.equal(lastNativeBody.captureId, original.captureId, 'capture authority comes from the saved binding');
  const concurrent = await Promise.all([handshake('game-a'), handshake('game-a')]);
  for (const result of concurrent) assert.deepEqual(result.body.binding, original);
  const device = await app.platformStore.device(original.deviceToken); assert.equal(device.nativeAccount, true); assert.equal(device.roomId, currentRoom);
  await app.platformStore.tx(db => app.platformStore.addTask(db, { taskId: 'legacy-ready-' + id, roomId: device.roomId, playerId: device.playerId, accountId,
    actionKey: 'collector.confirm-ready', title: 'Old manual readiness', fields: [], deadline: null }));
  await handshake('game-a');
  assert.equal((await app.platformStore.tasks(device)).tasks.some(task => task.actionKey === 'collector.confirm-ready'), false);
  const callsBefore = nativeResolveCount;
  currentRoom = 'native-room-b-' + id; memberships.set(currentRoom, 'native-player-b');
  const staleGame = await handshake('game-a');
  assert.equal(staleGame.status, 409); assert.equal(staleGame.body.code, 'native_binding_conflict');
  assert.equal(nativeResolveCount, callsBefore + 1, 'pinned heartbeats recheck current room authority');
  const second = (await handshake('game-b')).body.binding; assert.notEqual(second.captureId, original.captureId); assert.equal(second.roomId, currentRoom);
  assert.equal((await app.platformStore.device(original.deviceToken)).roomId, original.roomId);
  restorePreviousGameSessionId = 'game-b';
  const restored = await handshake('game-b-restored', { restoredGameSnapshot: true, previousGameSessionId: 'game-b', gameUuid: 'same-uuid' });
  assert.deepEqual(restored.body.binding, second); restorePreviousGameSessionId = undefined;
  const third = (await handshake('game-c')).body.binding; assert.equal(third.roomId, second.roomId); assert.notEqual(third.captureId, second.captureId);
  await app.close(); app = await createPlatformApp(config);
  assert.equal((await handshake('game-a')).status, 409, 'restart cannot move an old game to a newly selected room');
  assert.equal((await app.platformStore.device(original.deviceToken)).roomId, original.roomId, 'old queued evidence keeps its immutable upload scope');
  revoked = true; assert.equal((await handshake('game-a')).status, 403);
  revoked = false; await app.platformStore.revoke(device.deviceId, accountId); assert.equal((await handshake('game-a')).status, 401);
  assert.equal((await handshake()).status, 401);
  const nextLogin = (await post('/collector/v1/sessions/login', loginBody)).body;
  const next = await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'game-logout' }, nextLogin.sessionToken);
  upstreamLogoutOffline = true;
  const logout = await post('/collector/v1/sessions/logout', {}, nextLogin.sessionToken);
  assert.equal(logout.status, 200); assert.equal(logout.body.loggedOut, true); assert.equal(logout.body.accountServiceConnected, false);
  assert.equal((await post('/collector/v1/sessions/handshake', { accountId }, nextLogin.sessionToken)).status, 401);
  await assert.rejects(app.platformStore.device(next.body.binding.deviceToken), { code: 'device_revoked' });
  assert.equal((await post('/collector/v1/sessions/logout', {}, nextLogin.sessionToken)).status, 200);
});

test('PostgreSQL same-account reauthentication refreshes expired authority and keeps queued evidence in its original capture',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const id = randomUUID(), accountId = 'resume-account-' + id, roomId = 'resume-room-' + id, playerId = 'resume-player-' + id;
  let websitePassword = 'original-password', issuedProof = 'original-proof-' + id, activeProof = issuedProof;
  const bridge = async (action, body) => {
    if (action === 'native-login') {
      if (body.password !== websitePassword) fail(401, 'account_login_invalid');
      return { accountId: body.name === 'Other#1002' ? 'different-account-' + id : accountId, accountName: body.name,
        accountProof: issuedProof, nativeAccount: true, expiresAt: new Date(Date.now() + 86400000).toISOString() };
    }
    if (action === 'native-logout') return { loggedOut: true };
    if (body.accountId !== accountId || body.accountProof !== activeProof) fail(403, 'account_authorization_revoked');
    if (action === 'validate') return { valid: true, tasks: [] };
    return { status: 'ready', accountId, accountName: loginBody.name, roomId, playerId };
  };
  const app = await createPlatformApp({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret, bridge });
  t.after(() => app.close());
  const post = async (path, payload, token) => { const result = await app.inject({ method: 'POST', url: path, payload, headers: token ? { authorization: 'Bearer ' + token } : {} });
    return { status: result.statusCode, body: result.json() }; };
  const login = (body, token) => post('/collector/v1/sessions/login', { ...loginBody, ...body }, token);
  const first = await login({ password: websitePassword }); assert.equal(first.status, 200);
  const oldToken = first.body.sessionToken;
  const initial = await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'pending-game' }, oldToken);
  const binding = initial.body.binding, session = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(oldToken)])).rows[0];
  const anotherBinding = (await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'another-bound-game' }, oldToken)).body.binding;
  assert.notEqual(anotherBinding.captureId, binding.captureId);
  const pending = { observationId: 'pending-observation-' + id, controlSeq: '1', kind: 'identity_observation', schemaVersion: 1,
    providerVersion: 'resume-test/1', observedAt: new Date().toISOString(), relatedSourceWatermarks: [], payload: { battleTag: loginBody.name } };
  const observationPath = '/collector/v1/captures/' + binding.captureId + '/observations';
  websitePassword = 'new-password'; issuedProof = 'refreshed-proof-' + id; activeProof = issuedProof;
  assert.equal((await post(observationPath, pending, binding.deviceToken)).status, 403);
  await app.platformStore.pool.query("UPDATE platform_native_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [session.id]);
  assert.equal((await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'pending-game' }, oldToken)).status, 401);
  assert.equal((await login({ password: 'original-password' }, oldToken)).status, 401);
  const other = await login({ name: 'Other#1002', password: websitePassword }, oldToken);
  assert.equal(other.status, 409); assert.equal(other.body.code, 'native_account_mismatch');
  const unchanged = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE id=$1', [session.id])).rows[0];
  assert.equal(unchanged.token_hash, sha(oldToken)); assert.equal(unseal(unchanged.account_proof_cipher, secret), 'original-proof-' + id);
  const resumed = await login({ password: websitePassword }, oldToken); assert.equal(resumed.status, 200);
  let token = resumed.body.sessionToken; assert.notEqual(token, oldToken);
  const refreshed = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(token)])).rows[0];
  assert.equal(refreshed.id, session.id); assert.equal(unseal(refreshed.account_proof_cipher, secret), issuedProof);
  const refreshedDevice = await app.platformStore.device(binding.deviceToken); assert.equal(refreshedDevice.accountProof, issuedProof); assert.equal(refreshedDevice.captureId, binding.captureId);
  assert.equal((await app.platformStore.device(anotherBinding.deviceToken)).accountProof, issuedProof);
  assert.equal((await post('/collector/v1/sessions/handshake', { accountId }, oldToken)).status, 401);
  assert.deepEqual((await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'pending-game' }, token)).body.binding, binding);
  assert.equal((await post(observationPath, pending, binding.deviceToken)).status, 201);
  assert.equal((await post(observationPath, pending, binding.deviceToken)).body.status, 'duplicate');
  assert.equal((await app.platformStore.pool.query('SELECT count(*)::int AS count FROM platform_native_sessions WHERE account_id=$1', [accountId])).rows[0].count, 1);
  // The committed login response/DPAPI save was lost; retry with the old proof
  // only after password verification. Old proofs must never work as bearers.
  const lostResponseRetry = await login({ password: websitePassword }, oldToken);
  assert.equal(lostResponseRetry.status, 200);
  assert.equal((await post('/collector/v1/sessions/handshake', { accountId }, oldToken)).status, 401);
  assert.equal((await post('/collector/v1/sessions/handshake', { accountId }, token)).status, 401);
  token = lostResponseRetry.body.sessionToken;
  assert.deepEqual((await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'pending-game' }, token)).body.binding, binding);
  assert.equal((await login({ name: 'Other#1002', password: websitePassword }, oldToken)).status, 409);
  for (let i = 0; i < 18; i++) {
    const next = await app.platformStore.newNativeSession({ accountId, accountName: loginBody.name, accountProof: activeProof,
      expiresAt: new Date(Date.now() + 86400000).toISOString() }, loginBody.deviceName, 'test', privacyVersion, token);
    token = next.sessionToken;
  }
  assert.equal((await app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_session_resume_tokens WHERE session_id=$1', [session.id])).rows[0].n, 16);
  const recentAlias = token;
  token = (await app.platformStore.newNativeSession({ accountId, accountName: loginBody.name, accountProof: activeProof,
    expiresAt: new Date(Date.now() + 86400000).toISOString() }, loginBody.deviceName, 'test', privacyVersion, token)).sessionToken;
  await post('/collector/v1/sessions/logout', {}, token);
  const explicitLogout = await login({ password: websitePassword }, token);
  assert.equal(explicitLogout.status, 409); assert.equal(explicitLogout.body.code, 'native_session_resume_not_available');
  assert.equal((await login({ password: websitePassword }, recentAlias)).body.code, 'native_session_resume_not_available');
  const next = (await login({ password: websitePassword })).body;
  const nextBinding = (await post('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'revoked-game' }, next.sessionToken)).body.binding;
  const nextDevice = await app.platformStore.device(nextBinding.deviceToken); await app.platformStore.revoke(nextDevice.deviceId, accountId);
  const explicitRevoke = await login({ password: websitePassword }, next.sessionToken);
  assert.equal(explicitRevoke.status, 409); assert.equal(explicitRevoke.body.code, 'native_session_resume_not_available');
});

test('PostgreSQL password login with a saved native device restores the original session and queued room scope without a saved account token',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const id = randomUUID(), accountId = 'device-resume-account-' + id, originalRoom = 'device-resume-room-a-' + id;
  let currentRoom = originalRoom, password = loginBody.password, proof = 'device-resume-proof-' + id;
  const bridge = async (action, body) => {
    if (action === 'native-login') {
      if (body.password !== password) fail(401, 'account_login_invalid');
      return { accountId: body.name === 'Other#1002' ? 'other-' + id : accountId, accountName: body.name, accountProof: proof,
        expiresAt: new Date(Date.now() + 86400000).toISOString() };
    }
    if (action === 'native-logout') return { loggedOut: true };
    assert.equal(body.accountId, accountId); assert.equal(body.accountProof, proof); assert.equal(body.nativeAccount, true);
    if (action === 'validate') return { valid: true, tasks: [] };
    assert.equal(action, 'native-handshake');
    return { status: 'ready', accountId, accountName: loginBody.name, roomId: currentRoom, playerId: 'player-' + currentRoom };
  };
  const config = { connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret, bridge,
    nativeLoginAccountLimit: 100, nativeLoginIpLimit: 100 };
  let app = await createPlatformApp(config); t.after(() => app.close());
  const post = async (url, payload, token) => {
    const result = await app.inject({ method: 'POST', url, payload, headers: token ? { authorization: 'Bearer ' + token } : {} });
    return { status: result.statusCode, body: result.json() };
  };
  const login = (extra = {}, bearer) => post('/collector/v1/sessions/login', { ...loginBody, password, ...extra }, bearer);
  const handshake = (token, gameSessionId) => post('/collector/v1/sessions/handshake', { accountId, gameSessionId }, token);
  const firstLogin = await login(); assert.equal(firstLogin.status, 200);
  const oldToken = firstLogin.body.sessionToken;
  const original = (await handshake(oldToken, 'saved-game')).body.binding;
  currentRoom = 'device-resume-room-b-' + id;
  const otherRoom = (await handshake(oldToken, 'other-room-game')).body.binding;
  assert.notEqual(otherRoom.captureId, original.captureId);
  const session = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(oldToken)])).rows[0];
  const savedDevice = await app.platformStore.device(original.deviceToken);
  const pending = { observationId: 'saved-device-observation-' + id, controlSeq: '1', kind: 'identity_observation', schemaVersion: 1,
    providerVersion: 'device-resume-test/1', observedAt: new Date().toISOString(), relatedSourceWatermarks: [], payload: { battleTag: loginBody.name } };
  // The account token was only in client memory. Retain the queue's device
  // credential, restart the server, and require a fresh password login.
  await app.close(); app = await createPlatformApp(config);
  password = 'changed-website-password'; proof = 'refreshed-device-proof-' + id;
  await app.platformStore.pool.query("UPDATE platform_native_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [session.id]);
  const resume = { resumeDeviceToken: original.deviceToken };
  assert.equal((await login({ ...resume, password: loginBody.password })).status, 401);
  const mismatch = await login({ ...resume, name: 'Other#1002' });
  assert.equal(mismatch.status, 409); assert.equal(mismatch.body.code, 'native_account_mismatch');
  const unchanged = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE id=$1', [session.id])).rows[0];
  assert.equal(unchanged.token_hash, sha(oldToken)); assert.equal(unseal(unchanged.account_proof_cipher, secret), 'device-resume-proof-' + id);
  const resumed = await login(resume); assert.equal(resumed.status, 200);
  const token = resumed.body.sessionToken; assert.notEqual(token, oldToken);
  const restoredSession = (await app.platformStore.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(token)])).rows[0];
  assert.equal(restoredSession.id, session.id); assert.equal(unseal(restoredSession.account_proof_cipher, secret), proof);
  assert.equal((await app.platformStore.device(original.deviceToken)).accountProof, proof);
  assert.equal((await app.platformStore.device(otherRoom.deviceToken)).accountProof, proof);
  assert.equal((await handshake(token, 'saved-game')).status, 409, 'a saved game cannot reopen in the newly selected room');
  assert.deepEqual((await handshake(token, 'other-room-game')).body.binding, otherRoom);
  assert.equal((await handshake(oldToken, 'saved-game')).status, 401);
  assert.equal((await handshake(original.deviceToken, 'saved-game')).status, 401);
  const path = '/collector/v1/captures/' + original.captureId + '/observations';
  assert.equal((await post(path, pending, original.deviceToken)).status, 201);
  assert.equal((await post(path, pending, original.deviceToken)).body.status, 'duplicate');
  const stored = (await app.platformStore.pool.query(`SELECT c.room_id,o.id FROM platform_observations o
    JOIN platform_captures c ON c.id=o.capture_id WHERE o.capture_id=$1 AND o.id=$2`, [original.captureId, pending.observationId])).rows[0];
  assert.equal(stored.room_id, originalRoom);
  const rejected = async extra => {
    const result = await login(extra); assert.equal(result.status, 409); assert.equal(result.body.code, 'native_session_resume_not_available');
    assert.equal((await app.platformStore.pool.query('SELECT token_hash FROM platform_native_sessions WHERE id=$1', [session.id])).rows[0].token_hash, sha(token));
    assert.equal((await app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_sessions WHERE account_id=$1', [accountId])).rows[0].n, 1);
  };
  await rejected({ resumeDeviceToken: 'invalid-device' });
  await rejected({ resumeDeviceToken: 'zdev_' + 'x'.repeat(43) });
  await app.platformStore.pool.query('UPDATE platform_devices SET native_account=false WHERE id=$1', [savedDevice.deviceId]);
  await rejected(resume);
  await app.platformStore.pool.query('UPDATE platform_devices SET native_account=true,native_session_id=NULL WHERE id=$1', [savedDevice.deviceId]);
  await rejected(resume);
  await app.platformStore.pool.query('UPDATE platform_devices SET native_session_id=$2,revoked_at=now() WHERE id=$1', [savedDevice.deviceId, session.id]);
  await rejected(resume);
  assert.equal((await login({ ...resume }, token)).body.code, 'native_resume_credential_conflict');
  // An unrevoked device cannot resurrect a session revoked by explicit logout.
  await post('/collector/v1/sessions/logout', {}, token);
  await app.platformStore.pool.query('UPDATE platform_devices SET revoked_at=NULL WHERE token_hash=$1', [sha(otherRoom.deviceToken)]);
  await rejected({ resumeDeviceToken: otherRoom.deviceToken });
});
