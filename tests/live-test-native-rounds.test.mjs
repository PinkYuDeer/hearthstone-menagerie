import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';
import { LIVE_TEST_PROJECTION_VERSION } from '../lib/live-test-automation.mjs';

test('authenticated game handshakes isolate new rounds, restore aliases and keep old evidence/reviews after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-native-rounds-'));
  const secret = 'native-rounds-internal-secret-at-least-32bytes';
  const identities = new Map([['proof-a', { id: 'account-a', name: '真实甲#1234' }], ['proof-b', { id: 'account-b', name: '真实乙#1234' }]]);
  let server, engine, origin;
  const options = { dataFile: join(directory, 'rooms.json'), mengConfig: null, platformInternalToken: secret,
    platformAccountCookieName: 'zoo_live_test', extension: context => {
      engine = context.engine;
      return createLiveTestHttp(context, { internalToken: secret, platformOrigin: 'http://127.0.0.1:1',
        nativeAccountAuthority: { authenticate: async proof => identities.get(proof) ?? null } });
    } };
  async function start() {
    server = await createServer(options); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  async function close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const internal = (path, body, token = secret) => fetch(origin + '/internal/platform/v1/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': token }, body: JSON.stringify(body),
  });
  const handshake = async (extra = {}) => {
    const response = await internal('native-handshake', { nativeAccount: true, accountProof: 'proof-a',
      accountId: 'account-a', nativeSessionId: 'native-a', ...extra });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await internal('native-handshake', {}, 'wrong')).status, 401);
  assert.equal((await handshake({ accountProof: 'wrong' })).status, 403);
  assert.equal((await handshake({ accountId: 'account-b' })).status, 403);
  assert.equal((await handshake({ gameSessionId: '' })).status, 400);
  const waiting = (await handshake()).body;
  assert.equal(waiting.status, 'ready');
  assert.equal(waiting.matchSummary.status, 'waiting_for_game');
  assert.equal(engine.getPrivateRoom(waiting.roomId).players[0].name, identities.get('proof-a').name);
  const first = (await handshake({ gameSessionId: 'game-1' })).body;
  assert.equal(first.roomId, waiting.roomId);
  assert.equal((await handshake({ gameSessionId: 'game-1', nativeSessionId: 'native-relogin' })).body.roomId, first.roomId);
  const restored = (await handshake({ gameSessionId: 'restored-1', restoredGameSnapshot: true, previousGameSessionId: 'game-1' })).body;
  assert.equal(restored.roomId, first.roomId);
  assert.equal(restored.restorePreviousGameSessionId, 'game-1');
  assert.equal(restored.matchSummary.gameSessionId, 'game-1');
  assert.deepEqual(restored.matchSummary.gameSessionAliases, ['restored-1']);
  assert.equal((await handshake({ gameSessionId: 'restored-1' })).body.restorePreviousGameSessionId, 'game-1', 'authority retry retains the alias if the platform commit previously failed');
  assert.equal((await handshake({ gameSessionId: 'bad-restore', restoredGameSnapshot: true, previousGameSessionId: 'unknown' })).body.status, 'waiting_room');
  assert.equal(Object.keys(engine.rooms).length, 1);
  const second = (await handshake({ gameSessionId: 'game-2' })).body;
  assert.notEqual(second.roomId, first.roomId);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.retired, true);
  assert.equal((await handshake({ gameSessionId: 'game-1' })).body.reason, 'game_session_retired');
  assert.equal((await handshake({ gameSessionId: 'restored-1' })).body.reason, 'game_session_retired');
  assert.equal(Object.keys(engine.rooms).length, 2);
  const fact = (sequence, kind, data) => ({ factId: `late-${sequence}`, kind,
    payload: { kind, sessionId: 'game-1', sequence, historical: false, data } });
  const account = { hi: '1', lo: '42' };
  const delivery = await internal('live-test-facts', { deliveryId: 'late-delivery', captureId: 'capture-old', runId: 'run-old',
    roomId: first.roomId, playerId: first.playerId, facts: [fact(1, 'game_started', { identityPending: true }),
      fact(2, 'player_registered', { playerId: 8, account }),
      fact(3, 'identity_observed', { account, battleTag: identities.get('proof-a').name }), fact(4, 'game_ended', {})] });
  assert.equal(delivery.status, 200);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.ended, true);
  assert.equal(engine.getPrivateRoom(second.roomId).liveTest.automation, undefined);
  engine.getPrivateRoom(first.roomId).liveTest.automation.version = 1;

  const claim = await fetch(origin + '/api/live-test/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const cookie = claim.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await claim.json()).roomId, second.roomId, 'bootstrap browser observes current test without taking real account ownership');
  const history = await fetch(origin + '/api/live-test/current?roomId=' + first.roomId, { headers: { cookie } }).then(r => r.json());
  assert.equal(history.roomId, first.roomId);
  assert.equal(history.canReview, true);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.version, LIVE_TEST_PROJECTION_VERSION, 'saved semantic evidence upgrades without new capture or reset');
  assert.equal(history.history.find(item => item.roomId === first.roomId).canReview, true);
  await close(); await start();
  assert.equal((await handshake({ gameSessionId: 'game-2' })).body.roomId, second.roomId);
  assert.equal((await handshake({ gameSessionId: 'game-1' })).body.status, 'waiting_room');
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.ended, true);
  const other = (await handshake({ accountId: 'account-b', accountProof: 'proof-b', nativeSessionId: 'native-b', gameSessionId: 'game-2' })).body;
  assert.notEqual(other.roomId, second.roomId, 'same game ID under a different authenticated account never borrows its room');
});

test('mid-game joins create a first partial game and reuse only a running same-account game with an exact UUID', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-midgame-rounds-'));
  const secret = 'midgame-rounds-internal-secret-at-least-32bytes';
  const identities = new Map([['proof-a', { id: 'account-a', name: '中途甲#1234' }], ['proof-b', { id: 'account-b', name: '中途乙#1234' }]]);
  let engine, server, origin;
  const options = { dataFile: join(directory, 'rooms.json'), mengConfig: null, platformInternalToken: secret,
    platformAccountCookieName: 'zoo_live_test',
    extension: context => {
      engine = context.engine;
      return createLiveTestHttp(context, { internalToken: secret, platformOrigin: 'http://127.0.0.1:1', workspaceOnly: true,
        nativeAccountAuthority: { authenticate: async proof => identities.get(proof) ?? null } });
    } };
  async function start() {
    server = await createServer(options); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  await start();
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const handshake = async (extra = {}) => {
    const response = await fetch(origin + '/internal/platform/v1/native-handshake', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret },
      body: JSON.stringify({ nativeAccount: true, accountProof: 'proof-a', accountId: 'account-a', nativeSessionId: 'native-a', ...extra }) });
    return { status: response.status, body: await response.json() };
  };
  for (const joinedInProgress of ['true', 1, null, [], {}]) assert.equal((await handshake({ gameSessionId: 'invalid', joinedInProgress })).status, 400);
  assert.equal((await handshake({ joinedInProgress: true })).status, 400);
  const replay = await handshake({ gameSessionId: 'invalid', joinedInProgress: true,
    simulation: { runId: '11111111-1111-4111-8111-111111111111' } });
  assert.equal(replay.status, 400); assert.equal(replay.body.error, 'native_handshake_field_not_allowed');
  assert.equal((await handshake({ simulation: { runId: '11111111-1111-4111-8111-111111111111', setupOnly: true } })).status, 400);
  assert.equal(Object.keys(engine.rooms).length, 0);
  const waiting = (await handshake()).body;
  const first = (await handshake({ gameSessionId: 'first-midgame', joinedInProgress: true, gameUuid: 'uuid-first' })).body;
  assert.equal(first.status, 'ready'); assert.equal(first.roomId, waiting.roomId);
  assert.equal(first.restorePreviousGameSessionId, undefined);
  assert.equal(first.matchSummary.gameSessionId, 'first-midgame');
  const players = [{ playerId: 8, name: identities.get('proof-a').name, account: { hi: '1', lo: '8' }, health: 30 },
    { playerId: 4, name: '当前对手#2000', account: { hi: '1', lo: '4' }, health: 30 }];
  const fact = (sequence, kind, data, sessionId, gameRound = null, phase = 'unknown') => ({ factId: `midgame-${sequence}`, kind,
    payload: { sequence, kind, sessionId, gameRound, phase, historical: false, data } });
  const deliver = async (deliveryId, facts) => {
    const response = await fetch(origin + '/internal/platform/v1/live-test-facts', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret },
      body: JSON.stringify({ deliveryId, captureId: 'midgame-capture', runId: 'midgame-run', roomId: first.roomId, playerId: first.playerId, facts }) });
    assert.equal(response.status, 200);
  };
  await deliver('before-restart', [fact(1, 'game_started', {}, 'first-midgame'),
    fact(2, 'coverage_gap', { reason: 'started_mid_game' }, 'first-midgame'),
    fact(3, 'player_registered', { playerId: 8, account: players[0].account }, 'first-midgame'),
    fact(4, 'identity_observed', { battleTag: players[0].name, account: players[0].account, players }, 'first-midgame'),
    fact(5, 'round_changed', { round: 2, turn: 3, phase: 'recruit' }, 'first-midgame', 2, 'recruit'),
    fact(6, 'player_snapshot', { boundary: 'midgame_start', players }, 'first-midgame', 2, 'recruit')]);
  assert.equal(engine.getPrivateRoom(first.roomId).liveTest.automation.gameRound, 2);
  const known = (await handshake({ gameSessionId: 'first-midgame', joinedInProgress: true,
    previousGameSessionId: 'unknown', gameUuid: 'different-uuid' })).body;
  assert.equal(known.roomId, first.roomId, 'Known game sessions preserve their immutable room binding');
  const restored = (await handshake({ gameSessionId: 'first-restarted', joinedInProgress: true,
    previousGameSessionId: 'first-midgame', gameUuid: 'uuid-first' })).body;
  assert.equal(restored.roomId, first.roomId); assert.equal(restored.restorePreviousGameSessionId, 'first-midgame');
  assert.equal((await handshake({ gameSessionId: 'first-restarted' })).body.restorePreviousGameSessionId, 'first-midgame');
  await deliver('after-restart', [fact(10, 'game_started', {}, 'first-restarted'),
    fact(11, 'coverage_gap', { reason: 'started_mid_game' }, 'first-restarted'),
    fact(12, 'identity_observed', { battleTag: players[0].name, account: players[0].account, players }, 'first-restarted', 7, 'recruit'),
    fact(13, 'round_changed', { round: 7, turn: 13, phase: 'recruit' }, 'first-restarted', 7, 'recruit'),
    fact(14, 'player_snapshot', { boundary: 'midgame_start', players }, 'first-restarted', 7, 'recruit')]);
  const projected = engine.getPrivateRoom(first.roomId).liveTest.automation;
  assert.equal(projected.gameRound, 7); assert.deepEqual(projected.aliasSessionIds, ['first-restarted']);
  assert.ok(!projected.issues.some(issue => issue.startsWith('foreign_session:')));
  assert.equal(projected._journal.length, 11);
  projected.version = 4;
  await handshake({ gameSessionId: 'first-restarted' });
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await start();
  const claim = await fetch(origin + '/api/live-test/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const cookie = claim.headers.getSetCookie()[0].split(';')[0];
  const current = await fetch(origin + '/api/live-test/current', { headers: { cookie } }).then(response => response.json());
  assert.equal(current.roomId, first.roomId); assert.equal(current.gameRound, 7);
  const upgraded = engine.getPrivateRoom(first.roomId).liveTest.automation;
  assert.equal(upgraded.version, LIVE_TEST_PROJECTION_VERSION); assert.deepEqual(upgraded.aliasSessionIds, ['first-restarted']);
  assert.ok(!upgraded.issues.some(issue => issue.startsWith('foreign_session:')));
  const different = (await handshake({ gameSessionId: 'different-midgame', joinedInProgress: true,
    previousGameSessionId: 'first-midgame', gameUuid: 'uuid-different' })).body;
  assert.equal(different.status, 'ready'); assert.notEqual(different.roomId, first.roomId);
  assert.equal(different.restorePreviousGameSessionId, undefined);
  const missing = (await handshake({ gameSessionId: 'missing-uuid', joinedInProgress: true,
    previousGameSessionId: 'different-midgame' })).body;
  assert.equal(missing.status, 'ready'); assert.notEqual(missing.roomId, different.roomId);
  assert.equal(missing.restorePreviousGameSessionId, undefined);
  const missingPrior = (await handshake({ gameSessionId: 'missing-prior-uuid', joinedInProgress: true,
    previousGameSessionId: 'missing-uuid', gameUuid: 'uuid-now-known' })).body;
  assert.notEqual(missingPrior.roomId, missing.roomId); assert.equal(missingPrior.restorePreviousGameSessionId, undefined);
  const unknown = (await handshake({ gameSessionId: 'unknown-previous', joinedInProgress: true,
    previousGameSessionId: 'not-a-known-session', gameUuid: 'uuid-now-known' })).body;
  assert.equal(unknown.status, 'ready'); assert.notEqual(unknown.roomId, missingPrior.roomId);
  assert.equal(unknown.restorePreviousGameSessionId, undefined);
  const other = (await handshake({ accountProof: 'proof-b', accountId: 'account-b', nativeSessionId: 'native-b',
    gameSessionId: 'other-account-join', joinedInProgress: true, previousGameSessionId: 'unknown-previous', gameUuid: 'uuid-now-known' })).body;
  assert.notEqual(other.roomId, unknown.roomId); assert.equal(other.restorePreviousGameSessionId, undefined);
  for (const state of ['ended', 'finished', 'retired']) {
    const previousGameSessionId = `old-${state}`, gameUuid = `uuid-${state}`;
    const old = (await handshake({ gameSessionId: previousGameSessionId, gameUuid })).body;
    const room = engine.getPrivateRoom(old.roomId);
    if (state === 'ended') room.liveTest.automation = { ended: true };
    else if (state === 'finished') room.phase = 'finished';
    else room.liveTest.retired = true;
    const joined = (await handshake({ gameSessionId: `joined-${state}`, joinedInProgress: true, previousGameSessionId, gameUuid })).body;
    assert.equal(joined.status, 'ready'); assert.notEqual(joined.roomId, old.roomId, `${state} games cannot receive a new mid-game alias`);
    assert.equal(joined.restorePreviousGameSessionId, undefined);
  }
  const strict = (await handshake({ gameSessionId: 'strict-restore', restoredGameSnapshot: true })).body;
  assert.equal(strict.status, 'waiting_room'); assert.equal(strict.reason, 'restored_game_requires_existing_session');
});
