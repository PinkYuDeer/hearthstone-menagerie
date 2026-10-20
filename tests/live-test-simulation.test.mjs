import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { TournamentEngine } from '../lib/tournament.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';
import { createPlatformBridge } from '../lib/platform-bridge.mjs';
import { matchSummary } from '../lib/live-test-room.mjs';
import { createPlatformApp } from '../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../services/platform/contracts.ts';

const secret = 'simulation-test-secret-at-least-32-bytes';
const identity = { id: 'simulation-account', name: '模拟本人#1234' };
const runA = '11111111-1111-4111-8111-111111111111';
const runB = '22222222-2222-4222-8222-222222222222';

function authorityFixture(t, options = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let engine = new TournamentEngine(), handler, bridge;
  const accounts = { authenticate: proof => proof === 'browser-proof' ? { id: 'viewer', name: '实战测试#0101' } : null };
  const nativeAccountAuthority = {
    authenticate: async proof => proof === 'native-proof' ? identity : null,
    login: async () => ({ account: identity, token: 'native-proof', expiresAt: '2030-01-01T00:00:00Z' }),
  };
  function install() {
    const context = { engine, accounts, db,
      transaction: async (_roomId, action, broadcast, settings) => {
        const result = action(); settings?.persistExtra?.(); if (result) broadcast?.(result); return result;
      },
      json: (response, status, body) => Object.assign(response, { status, body }),
      bodyJson: async request => request.body, broadcast: () => {},
    };
    handler = createLiveTestHttp(context, { internalToken: secret, platformOrigin: 'http://fixture.invalid', nativeAccountAuthority, ...options });
    bridge = createPlatformBridge({ ...context, secret, nativeAccountAuthority, matchSummary });
  }
  install();
  async function call(path, body, { production = false, method = 'POST' } = {}) {
    const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(request, { body, method, headers: { 'x-platform-internal-token': secret, 'content-type': 'application/json', cookie: 'zoo_live_test=browser-proof' } });
    const response = { setHeader() {} }, url = new URL(path, 'http://fixture.invalid');
    if (production || !await handler(request, response, url)) await bridge(request, response, url);
    return response.body;
  }
  const handshake = extra => call('/internal/platform/v1/native-handshake', {
    nativeAccount: true, accountProof: 'native-proof', accountId: identity.id, nativeSessionId: 'native-session', ...extra,
  });
  return { get engine() { return engine; }, db, call, handshake,
    restart() { engine = new TournamentEngine(engine.serialize()); install(); },
    async resolve(action, body) {
      try { return await call('/internal/platform/v1/' + action, body); }
      catch (error) { error.statusCode ??= error.status; error.code ??= error.message; throw error; }
    },
  };
}

test('simulation creates independent rooms per replay game and run while saved live rooms remain unchanged', async t => {
  const fixture = authorityFixture(t, { workspaceOnly: true });
  const waiting = await fixture.handshake();
  const live = await fixture.handshake({ gameSessionId: 'live-source-epoch:create-game' });
  assert.equal(live.roomId, waiting.roomId);
  const liveBefore = structuredClone(fixture.engine.getPrivateRoom(live.roomId));
  const first = await fixture.handshake({ gameSessionId: 'run-a-source-epoch:create-game', simulation: { runId: runA } });
  assert.notEqual(first.roomId, live.roomId);
  assert.deepEqual(fixture.engine.getPrivateRoom(live.roomId), liveBefore);
  assert.deepEqual(first.matchSummary.simulation, { runId: runA, mode: 'log_replay', setupState: 'seating', startedAt: first.matchSummary.simulation.startedAt });
  assert.ok(Number.isFinite(Date.parse(first.matchSummary.simulation.startedAt)));
  const firstBefore = structuredClone(fixture.engine.getPrivateRoom(first.roomId));
  const retry = await fixture.handshake({ gameSessionId: 'run-a-source-epoch:create-game', simulation: { runId: runA } });
  assert.equal(retry.roomId, first.roomId);
  assert.deepEqual(retry.matchSummary.simulation, first.matchSummary.simulation);
  assert.equal((await fixture.handshake({ gameSessionId: 'run-a-source-epoch:create-game' })).roomId, first.roomId, 'returning to live mode retains the known replay binding until a new real game begins');
  const secondGame = await fixture.handshake({ gameSessionId: 'run-a-source-epoch:next-create-game', simulation: { runId: runA } });
  assert.notEqual(secondGame.roomId, first.roomId, 'a multi-game log gets one room per real CREATE_GAME');
  const replay = await fixture.handshake({ gameSessionId: 'run-b-source-epoch:create-game', simulation: { runId: runB } });
  assert.notEqual(replay.roomId, first.roomId, 'the same local log with a fresh source epoch gets a new test room');
  assert.equal(replay.matchSummary.simulation.runId, runB);
  assert.deepEqual(fixture.engine.getPrivateRoom(live.roomId), liveBefore);
  assert.deepEqual(fixture.engine.getPrivateRoom(first.roomId), firstBefore);
  const resumedLive = await fixture.handshake({ gameSessionId: 'next-live-source-epoch:create-game' });
  assert.notEqual(resumedLive.roomId, replay.roomId);
  assert.equal(resumedLive.matchSummary.simulation, undefined);
  assert.deepEqual(fixture.engine.getPrivateRoom(live.roomId), liveBefore);
  assert.deepEqual(fixture.engine.getPrivateRoom(first.roomId), firstBefore);
  fixture.restart();
  assert.equal((await fixture.handshake({ gameSessionId: 'run-a-source-epoch:create-game', simulation: { runId: runA } })).roomId, first.roomId);
  assert.deepEqual(matchSummary(fixture.engine.getPrivateRoom(first.roomId)).simulation, first.matchSummary.simulation);
});

test('simulation cannot relabel known live sessions, cross replay runs, or restore a live capture into a replay', async t => {
  const fixture = authorityFixture(t, { workspaceOnly: true });
  const live = await fixture.handshake({ gameSessionId: 'live-game' });
  const before = fixture.engine.serialize();
  await assert.rejects(fixture.handshake({ gameSessionId: 'live-game', simulation: { runId: runA } }), { status: 409, message: 'simulation_binding_conflict' });
  await assert.rejects(fixture.handshake({ gameSessionId: 'restore-live', restoredGameSnapshot: true, previousGameSessionId: 'live-game', simulation: { runId: runA } }), { status: 409 });
  assert.deepEqual(fixture.engine.serialize(), before);
  const replay = await fixture.handshake({ gameSessionId: 'replay-game', simulation: { runId: runA } });
  await assert.rejects(fixture.handshake({ gameSessionId: 'replay-game', simulation: { runId: runB } }), { status: 409 });
  await assert.rejects(fixture.handshake({ gameSessionId: 'cross-run-restore', restoredGameSnapshot: true, previousGameSessionId: 'replay-game', simulation: { runId: runB } }), { status: 409 });
  const restored = await fixture.handshake({ gameSessionId: 'replay-restored', restoredGameSnapshot: true, previousGameSessionId: 'replay-game', simulation: { runId: runA } });
  assert.equal(restored.roomId, replay.roomId);
  assert.equal(restored.restorePreviousGameSessionId, 'replay-game');
  assert.equal(fixture.engine.getPrivateRoom(live.roomId).liveTest.simulation, undefined);
});

test('only explicitly enabled workspace bridges accept replay provenance, with a UUID and no local file data', async t => {
  for (const workspaceOnly of [undefined, false, 'true']) {
    const fixture = authorityFixture(t, { workspaceOnly });
    await assert.rejects(fixture.handshake({ gameSessionId: 'game', simulation: { runId: runA } }), { status: 403, message: 'simulation_workspace_only' });
    assert.equal(Object.keys(fixture.engine.rooms).length, 0);
  }
  const fixture = authorityFixture(t, { workspaceOnly: true });
  for (const simulation of [null, [], {}, { runId: 'local-file.log' }, { runId: runA, path: 'C:/private/Power.log' }, { runId: runA, fileName: 'Power.log' }]) {
    await assert.rejects(fixture.handshake({ gameSessionId: 'game', simulation }), { status: 400 });
  }
  await assert.rejects(fixture.handshake({ simulation: { runId: runA } }), { status: 400 });
  await assert.rejects(fixture.call('/internal/platform/v1/native-handshake', { nativeAccount: true, accountProof: 'native-proof', accountId: identity.id, simulation: { runId: runA } }, { production: true }), { status: 403, code: 'simulation_workspace_only' });
  assert.equal(Object.keys(fixture.engine.rooms).length, 0);
});

test('current, history and developer projections identify replay provenance without exposing local paths', async t => {
  const fixture = authorityFixture(t, { workspaceOnly: true });
  const replay = await fixture.handshake({ gameSessionId: 'replay-game', simulation: { runId: runA } });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ roomId: replay.roomId, streams: [], events: [], totals: {}, lastCursor: '0' })));
  const current = await fixture.call('/api/live-test/current?roomId=' + replay.roomId, undefined, { method: 'GET' });
  const dev = await fixture.call('/api/live-test/dev', undefined, { method: 'GET' });
  assert.deepEqual(current.simulation, replay.matchSummary.simulation);
  assert.deepEqual(current.history.find(item => item.roomId === replay.roomId).simulation, current.simulation);
  assert.deepEqual(dev.simulation, current.simulation);
  assert.deepEqual(Object.keys(current.simulation).sort(), ['mode', 'runId', 'setupState', 'startedAt']);
});

test('a replay starts with eight unassigned seats and playback binds only after the idempotent owl assignment', async t => {
  const fixture = authorityFixture(t, { workspaceOnly: true });
  const live = await fixture.handshake({ gameSessionId: 'real-game' });
  const liveBefore = structuredClone(fixture.engine.getPrivateRoom(live.roomId));
  const seating = await fixture.handshake({ simulation: { runId: runA, setupOnly: true } });
  assert.equal(seating.status, 'ready');
  assert.equal(seating.simulationReady, false);
  assert.equal(seating.matchSummary.status, 'simulation_seating');
  assert.equal(seating.matchSummary.tournamentPhase, 'lobby');
  assert.equal(seating.matchSummary.participants.length, 8);
  assert.ok(seating.matchSummary.participants.every(player => player.roleId === undefined));
  assert.equal(seating.matchSummary.gameSessionId, null);
  assert.equal((await fixture.handshake({ simulation: { runId: runA, setupOnly: true } })).roomId, seating.roomId);
  const snapshots = () => ({ roomId: seating.roomId, streams: [], events: [], devices: [], totals: {}, lastCursor: '0' });
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(snapshots())));
  const current = await fixture.call('/api/live-test/current', undefined, { method: 'GET' });
  assert.equal(current.viewState, 'simulation_seating');
  assert.equal(current.canAssignSimulationAnimals, true);
  await assert.rejects(fixture.call('/internal/platform/v1/live-test-facts', {
    deliveryId: 'too-early', roomId: seating.roomId, facts: [], captureId: 'capture', runId: 'parser-run', playerId: seating.playerId,
  }), { status: 409, message: 'simulation_seating_required' });
  await assert.rejects(fixture.call('/api/live-test/simulation/assign-owls', { roomId: live.roomId }), { status: 404 });
  const ready = await fixture.call('/api/live-test/simulation/assign-owls', { roomId: seating.roomId });
  assert.equal(ready.simulation.setupState, 'ready');
  assert.equal(ready.tournamentPhase, 'playing');
  assert.ok(ready.participants.every(player => player.roleId === 23));
  const prepared = structuredClone(fixture.engine.getPrivateRoom(seating.roomId));
  assert.equal(prepared.current.skills.filter(skill => skill.roleId === 23 && skill.status === 'approved').length, 8);
  assert.deepEqual(await fixture.call('/api/live-test/simulation/assign-owls', { roomId: seating.roomId }), ready);
  assert.deepEqual(fixture.engine.getPrivateRoom(seating.roomId), prepared, 'repeated assignment creates no duplicate skills or animation');
  const readyPoll = await fixture.handshake({ simulation: { runId: runA, setupOnly: true } });
  assert.equal(readyPoll.simulationReady, true);
  assert.equal(readyPoll.roomId, seating.roomId);
  const firstGame = await fixture.handshake({ gameSessionId: 'replay-first', simulation: { runId: runA } });
  assert.equal(firstGame.roomId, seating.roomId);
  assert.equal(firstGame.simulationReady, true);
  const nextGame = await fixture.handshake({ gameSessionId: 'replay-next', simulation: { runId: runA } });
  assert.notEqual(nextGame.roomId, seating.roomId);
  assert.equal(nextGame.simulationReady, true, 'subsequent games inherit the confirmed run fixture');
  assert.ok(nextGame.matchSummary.participants.every(player => player.roleId === 23));
  const restart = await fixture.handshake({ simulation: { runId: runB, setupOnly: true } });
  assert.notEqual(restart.roomId, seating.roomId);
  assert.equal(restart.simulationReady, false);
  assert.equal(restart.matchSummary.tournamentPhase, 'lobby');
  assert.deepEqual(fixture.engine.getPrivateRoom(live.roomId), liveBefore);
  fixture.restart();
  assert.equal((await fixture.handshake({ simulation: { runId: runB, setupOnly: true } })).roomId, restart.roomId);
});

test('setup handshakes accept only the explicit workspace preparation envelope', async t => {
  const calls = [];
  const store = { epoch: 'test-epoch', limits: DEFAULT_LIMITS, async nativeHandshake(...args) {
    calls.push(args); return { status: 'ready', simulationReady: false };
  } };
  const options = { store, internalToken: secret, pairingSecret: secret };
  const app = await createPlatformApp({ ...options, workspaceOnly: true });
  const normal = await createPlatformApp(options);
  t.after(async () => { await app.close(); await normal.close(); });
  const post = (target, payload) => target.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', headers: { authorization: 'Bearer zsession_fixture' }, payload });
  const body = { accountId: identity.id, gameActive: false, simulation: { runId: runA, setupOnly: true } };
  assert.equal((await post(app, body)).statusCode, 200);
  assert.deepEqual(calls[0][4], { gameActive: false, simulation: { runId: runA, setupOnly: true } });
  for (const extra of [{ gameSessionId: 'forbidden' }, { previousGameSessionId: 'forbidden' }, { restoredGameSnapshot: true }, { gameActive: true },
    { simulation: { runId: runA, setupOnly: false } }, { simulation: { runId: runA, setupOnly: 'true' } }]) {
    assert.equal((await post(app, { ...body, ...extra })).statusCode, 400);
  }
  assert.equal((await post(normal, body)).statusCode, 403);
  assert.equal(calls.length, 1);
});

test('native handshake HTTP accepts only minimal simulation context with an actual game session', async t => {
  const calls = [];
  const app = await createPlatformApp({ internalToken: secret, pairingSecret: secret,
    store: { epoch: 'test-epoch', limits: DEFAULT_LIMITS, async nativeHandshake(...args) { calls.push(args); return { status: 'waiting_room' }; } },
  });
  t.after(() => app.close());
  const post = payload => app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', headers: { authorization: 'Bearer zsession_fixture' }, payload });
  const body = { accountId: identity.id, gameSessionId: 'replay-game', simulation: { runId: runA } };
  assert.equal((await post(body)).statusCode, 200);
  assert.deepEqual(calls[0][4], { simulation: { runId: runA } });
  for (const simulation of [null, [], {}, { runId: 'invalid' }, { runId: runA, path: 'private.log' }, { runId: runA, fileName: 'Power.log' }]) assert.equal((await post({ ...body, simulation })).statusCode, 400);
  assert.equal((await post({ accountId: identity.id, simulation: { runId: runA } })).statusCode, 400);
  assert.equal((await post({ ...body, gameSessionId: '' })).statusCode, 400);
  assert.equal((await post({ accountId: identity.id, gameSessionId: 'live-game' })).statusCode, 200);
  assert.deepEqual(calls[1][4], {});
  assert.equal(calls.length, 2);
});

test('PostgreSQL cached native bindings preserve replay isolation and reject relabel attempts before capture reuse',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const fixture = authorityFixture(t, { workspaceOnly: true });
  const actions = [];
  const app = await createPlatformApp({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret, workspaceOnly: true,
    bridge: async (action, body) => { actions.push(action); return fixture.resolve(action, body); },
  });
  t.after(() => app.close());
  const login = await app.inject({ method: 'POST', url: '/collector/v1/sessions/login', payload: { name: identity.name, password: 'fixture-only', deviceName: 'simulation tests', privacyVersion: '2026-10-16' } });
  assert.equal(login.statusCode, 200);
  const post = extra => app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', headers: { authorization: 'Bearer ' + login.json().sessionToken }, payload: { accountId: identity.id, ...extra } });
  const liveResponse = await post({ gameSessionId: 'live-' + randomUUID() });
  assert.equal(liveResponse.statusCode, 200);
  const live = liveResponse.json(), liveBefore = structuredClone(fixture.engine.getPrivateRoom(live.binding.roomId));
  const liveSession = (await app.platformStore.pool.query('SELECT game_session_id FROM platform_native_game_bindings WHERE device_id=(SELECT id FROM platform_devices WHERE room_id=$1)', [live.binding.roomId])).rows[0].game_session_id;
  const liveRetry = await post({ gameSessionId: liveSession }); assert.deepEqual(liveRetry.json().binding, live.binding);
  assert.equal(actions.filter(action => action === 'native-handshake').length, 1, 'ordinary pinned heartbeats retain their existing authority path');
  const relabel = await post({ gameSessionId: liveSession, simulation: { runId: runA } });
  assert.equal(relabel.statusCode, 409); assert.equal(relabel.json().code, 'simulation_binding_conflict');
  const gameA = 'same-log-run-a-' + randomUUID(), gameB = 'same-log-run-b-' + randomUUID();
  const setup = await post({ gameActive: false, simulation: { runId: runA, setupOnly: true } });
  assert.equal(setup.statusCode, 200);
  assert.equal(setup.json().simulationReady, false);
  assert.ok(setup.json().binding.deviceToken.startsWith('zdev_'));
  assert.equal(setup.json().matchSummary.tournamentPhase, 'lobby');
  await fixture.call('/api/live-test/simulation/assign-owls', { roomId: setup.json().binding.roomId });
  const setupReady = await post({ gameActive: false, simulation: { runId: runA, setupOnly: true } });
  assert.equal(setupReady.json().simulationReady, true);
  assert.deepEqual(setupReady.json().binding, setup.json().binding, 'setup polling reuses its empty capture until a real replay game arrives');
  const first = (await post({ gameSessionId: gameA, simulation: { runId: runA } })).json();
  assert.equal(first.status, 'ready'); assert.notEqual(first.binding.roomId, live.binding.roomId);
  assert.deepEqual(first.binding, setup.json().binding, 'the first CREATE_GAME binds the prepared capture and seated room');
  const retry = await post({ gameSessionId: gameA, simulation: { runId: runA } }); assert.equal(retry.statusCode, 200); assert.deepEqual(retry.json().binding, first.binding);
  const conflict = await post({ gameSessionId: gameA, simulation: { runId: runB } }); assert.equal(conflict.statusCode, 409);
  assert.deepEqual((await post({ gameSessionId: gameA })).json().binding, first.binding);
  const second = (await post({ gameSessionId: gameB, simulation: { runId: runB } })).json();
  assert.notEqual(second.binding.roomId, first.binding.roomId); assert.notEqual(second.binding.captureId, first.binding.captureId);
  assert.deepEqual(fixture.engine.getPrivateRoom(live.binding.roomId), liveBefore);
  const counts = (await app.platformStore.pool.query('SELECT COUNT(*)::int AS count FROM platform_devices WHERE native_session_id=(SELECT id FROM platform_native_sessions WHERE account_id=$1 ORDER BY created_at DESC LIMIT 1)', [identity.id])).rows[0];
  assert.equal(counts.count, 3, 'only the real game and two independent replay runs create captures');
});
