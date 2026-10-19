import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PlatformStore } from '../../services/platform/store.ts';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../../services/platform/contracts.ts';

const secret = 'device-presence-test-secret-at-least-32bytes';

test('room observation reports binding activity, expiry and revocation without returning session credentials', async () => {
  const now = Date.now();
  const device = (id, overrides = {}) => ({ id, device_name: id, player_id: 'owner', native_account: true,
    capture_id: 'capture-' + id, updated_at: new Date(now - 1000), input_seq: '0',
    session_expires_at: new Date(now + 60000), token_hash: 'private-hash', token_cipher: 'private-token',
    account_proof_cipher: 'private-proof', native_session_id: 'private-session', ...overrides });
  const rows = [device('waiting-native', { game_active: false, game_session_id: 'old-game', game_presence_at: new Date(now - 1000) }), device('historical-binding', { updated_at: new Date(now - 60000) }),
    device('revoked-device', { revoked_at: new Date(now - 1000) }),
    device('revoked-session', { session_revoked_at: new Date(now - 1000) }),
    device('expired-session', { session_expires_at: new Date(now - 1000) }),
    device('missing-session', { session_expires_at: null }), device('closed-capture', { sealed: true }),
    device('legacy-paired', { native_account: false }), device('legacy-active', { native_account: false, input_seq: '1' })];
  const calls = [];
  const store = Object.create(PlatformStore.prototype);
  store.pool = { async query(sql, values) {
    assert.deepEqual(values, ['selected-room']); calls.push(sql);
    if (sql.includes('session_expires_at')) {
      assert.match(sql, /WHERE d\.room_id=\$1/); assert.match(sql, /c\.room_id=d\.room_id/);
      return { rows };
    }
    if (sql.includes('AS "captureCount"')) return { rows: [{ captureCount: 0, rawBytes: '0', eventBytes: '0' }] };
    return { rows: [] };
  } };
  const view = await store.liveDev('selected-room');
  assert.equal(calls.length, 5);
  assert.deepEqual(view.devices.map(item => item.status), ['connected', 'stale', 'revoked', 'revoked', 'expired', 'unknown', 'closed', 'paired', 'connected']);
  assert.equal(view.devices[0].lastSeenAt, rows[0].updated_at.toISOString());
  assert.deepEqual(view.devices[0].gamePresence, { active: false, sessionId: 'old-game', observedAt: rows[0].game_presence_at.toISOString() });
  assert.equal(view.devices[1].gamePresence, undefined);
  for (const forbidden of ['private-', 'native_session_id', 'token_hash', 'account_proof']) assert.equal(JSON.stringify(view).includes(forbidden), false);
});

test('room device observation remains behind the existing internal authorization', async t => {
  let calls = 0;
  const app = await createPlatformApp({ internalToken: secret, pairingSecret: secret,
    store: { epoch: 'test', limits: DEFAULT_LIMITS, async liveDev(roomId) { calls++; return { roomId, devices: [] }; } } });
  t.after(() => app.close());
  for (const headers of [{}, { authorization: 'Bearer invalid' }, { cookie: 'zoo_live_test=browser-cookie' }])
    assert.equal((await app.inject({ method: 'GET', url: '/internal/v1/dev/rooms/selected-room', headers })).statusCode, 401);
  assert.equal(calls, 0);
  const result = await app.inject({ method: 'GET', url: '/internal/v1/dev/rooms/selected-room', headers: { authorization: 'Bearer ' + secret } });
  assert.equal(result.statusCode, 200); assert.deepEqual(result.json(), { roomId: 'selected-room', devices: [] });
  assert.equal(calls, 1);
});

test('PostgreSQL native heartbeats refresh only the selected room capture and remain room scoped',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const store = await new PlatformStore({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL, secret }).init();
  t.after(() => store.close());
  const unique = randomUUID(), accountId = 'presence-' + unique, firstRoom = 'presence-room-a-' + unique,
    secondRoom = 'presence-room-b-' + unique;
  const login = await store.newNativeSession({ accountId, accountName: '存在状态#1234', accountProof: 'test-proof',
    expiresAt: new Date(Date.now() + 600000).toISOString() }, 'Presence Windows', 'test', '2026-10-16');
  let roomId = firstRoom;
  const resolve = async (action, body) => action === 'validate' ? { valid: true } : {
    status: 'ready', accountId, accountName: login.account.name, roomId, playerId: 'owner-' + unique };
  const first = (await store.nativeHandshake(login.sessionToken, accountId, 'game-a', resolve)).binding;
  roomId = secondRoom;
  const second = (await store.nativeHandshake(login.sessionToken, accountId, 'game-b', resolve)).binding;
  await store.pool.query("UPDATE platform_captures SET updated_at=now()-interval '2 minutes' WHERE id=ANY($1::text[])", [[first.captureId, second.captureId]]);
  await store.nativeHandshake(login.sessionToken, accountId, 'game-b', resolve, { gameActive: false });
  const original = await store.liveDev(firstRoom), current = await store.liveDev(secondRoom);
  assert.equal(original.devices.length, 1); assert.equal(original.devices[0].captureId, first.captureId);
  assert.equal(original.devices[0].status, 'stale');
  assert.equal(current.devices.length, 1); assert.equal(current.devices[0].captureId, second.captureId);
  assert.equal(current.devices[0].status, 'connected');
  assert.equal(current.devices[0].gamePresence.active, false);
  assert.equal(current.devices[0].gamePresence.sessionId, 'game-b');
  await store.nativeHandshake(login.sessionToken, accountId, 'game-b', resolve, { gameActive: true });
  assert.equal((await store.liveDev(secondRoom)).devices[0].gamePresence.active, true);
  await store.nativeHandshake(login.sessionToken, accountId, 'game-b', resolve);
  assert.equal((await store.liveDev(secondRoom)).devices[0].gamePresence, undefined, 'legacy game IDs cannot retain a previous presence claim');
  await store.nativeHandshake(login.sessionToken, accountId, undefined, resolve);
  assert.equal((await store.liveDev(secondRoom)).devices[0].gamePresence.active, false, 'legacy discovery with no game ID waits for a new game');
  await store.logoutNativeSession(login.sessionToken, async () => ({}));
  assert.equal((await store.liveDev(secondRoom)).devices[0].status, 'revoked');
});
