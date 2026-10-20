import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';

test('the authenticated test observer sees only its selected room companion metadata across real-account handshakes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-device-presence-'));
  const secret = 'presence-test-internal-secret-at-least-32bytes';
  const identity = { id: 'real-website-account', name: '真实账号#1234' };
  const snapshots = new Map(), calls = [];
  let engine, platformStatus = 200, mismatchedRoom = false;
  const upstream = createHttpServer((request, response) => {
    calls.push(request.url);
    assert.equal(request.headers.authorization, 'Bearer ' + secret);
    assert.equal(request.headers.cookie, undefined, 'the observer cookie never impersonates the native account');
    const roomId = decodeURIComponent(request.url.slice('/internal/v1/dev/rooms/'.length));
    assert.ok(request.url.startsWith('/internal/v1/dev/rooms/'));
    response.writeHead(platformStatus, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ roomId: mismatchedRoom ? 'foreign-room' : roomId, devices: snapshots.get(roomId) ?? [] }));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    platformInternalToken: secret, platformAccountCookieName: 'zoo_live_test', extension: context => {
      engine = context.engine;
      return createLiveTestHttp(context, { internalToken: secret,
        platformOrigin: `http://127.0.0.1:${upstream.address().port}`,
        nativeAccountAuthority: { authenticate: async proof => proof === 'native-proof' ? identity : null } });
    } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const post = (path, body, headers = {}) => fetch(origin + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const claim = await post('/api/live-test/claim', {});
  const cookie = claim.headers.getSetCookie()[0].split(';')[0];
  const get = (roomId = '') => fetch(origin + '/api/live-test/current' + (roomId ? '?roomId=' + roomId : ''), { headers: { cookie } }).then(response => response.json());
  assert.equal((await get()).deviceStatusAvailable, true);
  assert.deepEqual((await get()).pairedDevices, []);
  const handshake = gameSessionId => post('/internal/platform/v1/native-handshake', {
    nativeAccount: true, accountProof: 'native-proof', accountId: identity.id, nativeSessionId: 'native-session',
    ...(gameSessionId ? { gameSessionId } : {}),
  }, { 'x-platform-internal-token': secret }).then(response => response.json());
  const first = await handshake();
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.ownerAccountId, identity.id);
  const lastSeenAt = new Date().toISOString();
  snapshots.set(first.roomId, [{ playerId: first.playerId, deviceName: '真实 Windows', nativeAccount: true,
    status: 'connected', lastSeenAt, deviceToken: 'never-expose-device-token', accountProof: 'never-expose-account-proof', nativeSessionId: 'never-expose-session' },
  { playerId: 'foreign-player', deviceName: '另一席位设备', status: 'connected' }]);
  const current = await get();
  assert.equal(current.roomId, first.roomId);
  assert.deepEqual(current.pairedDevices, [{ deviceName: '真实 Windows', nativeAccount: true, status: 'connected', lastSeenAt }]);
  for (const forbidden of [secret, 'native-proof', 'never-expose', '另一席位设备']) assert.equal(JSON.stringify(current).includes(forbidden), false);
  assert.equal(current.deviceStatusAvailable, true);
  const facts = [
    { kind: 'game_started', data: {} },
    { kind: 'player_registered', data: { playerId: 8, account: { hi: '1', lo: '8' } } },
    { kind: 'identity_observed', data: { battleTag: identity.name, account: { hi: '1', lo: '8' } } },
    { kind: 'round_changed', data: { round: 11, phase: 'recruit', turn: 21 } },
  ].map(({ kind, data }, index) => ({ factId: 'presence-' + index, kind,
    payload: { sequence: index + 1, kind, data, sessionId: 'old-game', gameRound: 11, phase: 'recruit', historical: false } }));
  const delivered = await post('/internal/platform/v1/live-test-facts', { deliveryId: 'presence-game-delivery',
    captureId: 'presence-capture', runId: 'presence-run', roomId: first.roomId, playerId: first.playerId, facts },
  { 'x-platform-internal-token': secret });
  assert.equal(delivered.status, 200);
  snapshots.set(first.roomId, [{ playerId: first.playerId, captureId: 'presence-capture', deviceName: '真实 Windows',
    nativeAccount: true, status: 'connected', lastSeenAt, gamePresence: { active: false, sessionId: 'old-game', observedAt: lastSeenAt } }]);
  const waiting = await get();
  assert.equal(waiting.collectorPresence.state, 'waiting_game');
  assert.equal(waiting.gameRound, 11, 'retained game facts are not erased by a waiting heartbeat');
  assert.equal(waiting.canReview, false, 'waiting does not fabricate a game-ended fact');
  const dev = await fetch(origin + '/api/live-test/dev', { headers: { cookie } }).then(response => response.json());
  assert.deepEqual(dev.collectorPresence, waiting.collectorPresence, 'both test pages receive the same live presence');
  snapshots.get(first.roomId)[0].gamePresence.observedAt = new Date(Date.now() - 60000).toISOString();
  assert.equal((await get()).collectorPresence, null, 'event uploads cannot refresh an expired presence claim');
  snapshots.get(first.roomId)[0].gamePresence.observedAt = lastSeenAt;
  const requestsBeforeUnauthorized = calls.length;
  assert.equal((await fetch(origin + '/api/live-test/current')).status, 401);
  assert.equal(calls.length, requestsBeforeUnauthorized, 'unauthorized browsers cannot query room observation data');
  await handshake('game-1');
  const second = await handshake('game-2');
  snapshots.set(second.roomId, [{ playerId: second.playerId, deviceName: '新一局设备', nativeAccount: true, status: 'connected', lastSeenAt }]);
  assert.equal((await get()).roomId, second.roomId, 'the observer continues to follow each new game automatically');
  assert.equal((await get()).pairedDevices[0].deviceName, '新一局设备');
  assert.equal((await get(first.roomId)).pairedDevices[0].deviceName, '真实 Windows', 'history reads its own room binding');
  assert.ok(calls.at(-1).endsWith(first.roomId));
  platformStatus = 503;
  assert.deepEqual((await get()).pairedDevices, []);
  assert.equal((await get()).deviceStatusAvailable, false);
  platformStatus = 200; mismatchedRoom = true;
  assert.equal((await get()).deviceStatusAvailable, false, 'a mismatched upstream room is unavailable instead of exposing another room');
  assert.equal((await fetch(origin + '/api/live-test/dev', { headers: { cookie } })).status, 503);
});
