import { buildRoom } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolveIngestCapture } from '#server/ingest/integration/ingest-authority.mjs';
import { createIngestGateway } from '#server/ingest/service/gateway.mjs';
import { createIngestStore } from '#server/ingest/service/store.mjs';
import { loadIngestConfig } from '#server/ingest/service/config.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '#server/ingest/service/source-reducer.mjs';
import { secondRound, declare } from '#test/server/support/room.mjs';

// Retired display caches are not authoritative. Late data is judged by the round it happened in, and only an
// archived game stops capture work (user agreement 2026-11-14).
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const liveRoom = (options = {}) => buildRoom({ id: 'live-capture-room', game: 2,
  players: [{ id: 'p1', name: 'Live#1234', seat: 1, membership: 'active', accountId: 'account-live' }],
  observations: { attempt: { id: 'attempt-live' } },
  live: { pufferfishPreRankings: [...ids], pufferfishAutomaticEliminations: { p2: 1 }, rankings: [...ids] }, ...options });
const room = liveRoom();
const archivedRound = { records: { observations: { scope: { gameUuid: 'game-live' } } } };
const account = { id: 'account-live', name: 'Live#1234' };
const capture = { captureId: 'capture-live', context: { gameUuid: 'game-live', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 } };

test('live capture authority: retired pufferfish fields never stop uploads', () => {
  const result = resolveIngestCapture({ rooms: { [room.id]: room }, account, capture });
  assert.equal(result.webState.state, 'in_room');
  assert.equal(result.webState.roomId, room.id);
  assert.equal(Object.hasOwn(result.webState, 'uploadRequired'), false);
  assert.equal(Object.hasOwn(result.webState, 'uploadReason'), false);
});

test('capture of an archived game → the companion is told to stop; the current game keeps uploading', () => {
  const archived = liveRoom({ games: [archivedRound] });
  const stopped = resolveIngestCapture({ rooms: { [room.id]: archived }, account, capture });
  assert.equal(stopped.webState.uploadRequired, false);
  assert.equal(stopped.webState.uploadReason, 'game_archived');
  const discarded = liveRoom({ discardedAttempts: [{ current: archivedRound }] });
  assert.equal(resolveIngestCapture({ rooms: { [room.id]: discarded }, account, capture }).webState.uploadReason, 'game_archived');
  const other = resolveIngestCapture({ rooms: { [room.id]: archived }, account,
    capture: { ...capture, context: { ...capture.context, gameUuid: 'game-next' } } });
  assert.equal(Object.hasOwn(other.webState, 'uploadRequired'), false);
});

async function captureGateway(t, s) {
  const clock = Date.parse('2026-11-11T12:00:00Z');
  const config = loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'synthetic-capture-authority-token' });
  const account = { id: 'capture-authority-account', name: s.player(1).name };
  const captureId = 'capture-authority-physical-game', gameUuid = 'capture-authority-game';
  const store = createIngestStore({ sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now: () => clock });
  const server = createIngestGateway({ store, config, now: () => clock,
    resolveCapture: input => resolveIngestCapture({ rooms: s.engine.roomStates(), account, capture: input }) });
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(path, body, token = null) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const pairing = await post('/ingest/v2/pairings', {});
  assert.equal(pairing.status, 201);
  const paired = await post('/internal/v2/pairings/confirm', { code: pairing.body.code, accountId: account.id }, config.internalToken);
  assert.equal(paired.status, 200);
  const login = await post('/ingest/v2/sessions', { deviceToken: pairing.body.deviceToken });
  assert.equal(login.status, 201);
  const token = login.body.sessionToken;
  const created = await post('/ingest/v2/captures', { protocol: 1, captureId, gameUuid, context: {
    gameUuid, localRole: 'player', localPlayerId: 2, perspectiveOwner: 2,
  } }, token);
  assert.equal(created.status, 201);
  assert.notEqual(created.body.webState.uploadRequired, false);
  const status = () => post('/ingest/v2/status', { captureId, gameState: { gameActive: true } }, token);
  const upload = (seq, gameRound = 13) => post(`/ingest/v2/captures/${captureId}/frames`, {
    protocol: 1, captureId, firstSeq: seq, lastSeq: seq, events: [{ seq, eventId: `event-${seq}`, sessionId: 'session',
      kind: 'combat_started', gameRound, phase: 'recruit', observedAt: '2026-11-18T00:00:00.000Z', visibility: 'public',
      payload: { round: gameRound }, evidence: { eventId: `${captureId}:${seq}` } }],
  }, token);
  return { status, upload, store, captureId };
}

// Production commands create the blast; real HTTP authentication, resolution,
// frame ACKs and heartbeat carry it to the companion's existing uploadRequired gate.
// No terminal, placement, or capture decision is injected into the fixture.
test('pufferfish derived terminal → uploads continue; after-terminal combat is named, earlier rounds are accepted', async t => {
  const s = secondRound(['pufferfish', 'bear', 'deer', 'mouse', 'monkey', 'mandarin-duck', 'flamingo', 'cat'], 'weasel');
  s.start();
  const f = await captureGateway(t, s);
  const first = await f.upload(1);
  assert.equal(first.status, 200);
  assert.equal(first.body.ack, 1);
  s.act('record_rule_fact', { operationId: 'capture-authority-death', kind: 'eliminationRound',
    key: { playerId: s.id(0) }, value: { gameRound: 12 } });
  const waiting = await f.status();
  assert.equal(waiting.status, 200);
  assert.notEqual(waiting.body.webState.uploadRequired, false);
  assert.equal(Object.hasOwn(waiting.body.webState, 'terminalRound'), false);
  s.act('record_rule_fact', { operationId: 'capture-authority-board', kind: 'board.recruitStart', key: { gameRound: 13 },
    value: { players: [1, 2, 3, 4, 5, 6, 7, 0].map((seat, index) => ({
      playerId: s.id(seat), place: index + 1, health: seat === 0 ? 0 : 30,
    })) } });
  assert.equal(s.stored().live.ruleProjection.terminal.state, 'known');
  assert.equal(s.stored().live.ruleProjection.terminal.value, 12);
  const finished = await f.status();
  assert.equal(finished.status, 200);
  assert.notEqual(finished.body.webState.uploadRequired, false);
  assert.equal(finished.body.webState.terminalRound, 12);
  const late = await f.upload(2);
  assert.equal(late.status, 200);
  assert.equal(late.body.ack, 2);
  assert.deepEqual(late.body.rejected, { reason: 'after_terminal_round', terminalRound: 12, seqs: [2] });
  const earlier = await f.upload(3, 12);
  assert.equal(earlier.status, 200);
  assert.equal(earlier.body.ack, 3);
  assert.equal(Object.hasOwn(earlier.body, 'rejected'), false);
  assert.equal(f.store.readRoundEvents(f.captureId, 12).length, 1);
  const death = s.stored().facts.entries.find(row => row.kind === 'eliminationRound' && row.key.playerId === s.id(0));
  s.act('withdraw_rule_fact', { operationId: 'capture-authority-correction', factId: death.id,
    version: death.version, note: '撤回死亡误记，恢复本局采集' });
  const resumed = await f.status();
  assert.equal(Object.hasOwn(resumed.body.webState, 'terminalRound'), false);
  const next = await f.upload(4);
  assert.equal(next.status, 200);
  assert.equal(Object.hasOwn(next.body, 'rejected'), false);
  assert.equal(f.store.readRoundEvents(f.captureId, 13).length, 3);
});

test('pufferfish multiple protected survivors without final order → capture remains enabled for later evidence', async t => {
  const s = secondRound(['pufferfish', 'bear', 'skunk', 'deer', 'mouse', 'monkey', 'mandarin-duck', 'flamingo'], 'weasel');
  declare(s, { targetId: s.id(2) }, 'native', 2);
  s.start();
  const f = await captureGateway(t, s);
  s.act('record_rule_fact', { operationId: 'capture-authority-multi-death', kind: 'eliminationRound',
    key: { playerId: s.id(0) }, value: { gameRound: 12 } });
  s.act('record_rule_fact', { operationId: 'capture-authority-multi-board', kind: 'board.recruitStart', key: { gameRound: 13 },
    value: { players: [1, 2, 3, 4, 5, 6, 7, 0].map((seat, index) => ({
      playerId: s.id(seat), place: index + 1, health: seat === 0 ? 0 : 30,
    })) } });
  assert.equal(s.stored().live.ruleProjection.terminal.state, 'unknown');
  assert.equal(s.stored().live.rankings.filter(Boolean).length, 6);
  const status = await f.status();
  assert.equal(status.status, 200);
  assert.notEqual(status.body.webState.uploadRequired, false);
  const accepted = await f.upload(1);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.ack, 1);
});
