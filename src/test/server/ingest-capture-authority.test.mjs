import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolveIngestCapture } from '#server/ingest/integration/ingest-authority.mjs';
import { createIngestGateway } from '#server/ingest/service/gateway.mjs';
import { createIngestStore } from '#server/ingest/service/store.mjs';
import { loadIngestConfig } from '#server/ingest/service/config.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '#server/ingest/service/source-reducer.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { secondRound, declare } from '#test/server/support/room.mjs';

// Retired display caches are not authoritative. Only the command layer's current
// terminal and complete placements may end capture work (user agreement 2026-11-10).
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const room = { id: 'live-capture-room', meta: { gameNumber: 2 }, phase: 'playing',
  players: [{ id: 'p1', name: 'Live#1234', seat: 1, membership: 'active', accountId: 'account-live' }],
  current: { records: { observations: { ...createObservationRecords(), attempt: { id: 'attempt-live' } }, decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() }, pufferfishPreRankings: [...ids], pufferfishAutomaticEliminations: { p2: 1 },
    rankings: [...ids] } };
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
  const created = await post('/ingest/v2/captures', { captureId, gameUuid, context: {
    gameUuid, localRole: 'player', localPlayerId: 2, perspectiveOwner: 2,
  } }, token);
  assert.equal(created.status, 201);
  assert.notEqual(created.body.webState.uploadRequired, false);
  const status = () => post('/ingest/v2/status', { captureId, gameState: { gameActive: true } }, token);
  const upload = seq => post(`/ingest/v2/captures/${captureId}/frames`, {
    schema: 2, captureId, firstSeq: seq, lastSeq: seq, events: [{ seq, kind: 'game_state', gameRound: 13,
      phase: 'recruit', visibility: 'public', payload: { round: 13 }, evidence: { eventId: `${captureId}:${seq}` } }],
  }, token);
  return { status, upload, store, captureId };
}

// Production commands create the blast; real HTTP authentication, resolution,
// frame ACKs and heartbeat carry it to the companion's existing uploadRequired gate.
// No terminal, placement, or capture decision is injected into the fixture.
test('pufferfish derived terminal → companion heartbeat stops uploads; correction resumes without stale cached permission', async t => {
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
  assert.notEqual(s.privateRoom().current.ruleProjection.terminal.state, 'known');
  s.act('record_rule_fact', { operationId: 'capture-authority-board', kind: 'board.recruitStart', key: { gameRound: 13 },
    value: { players: [1, 2, 3, 4, 5, 6, 7, 0].map((seat, index) => ({
      playerId: s.id(seat), place: index + 1, health: seat === 0 ? 0 : 30,
    })) } });
  assert.equal(s.room.phase, 'playing');
  assert.equal(s.privateRoom().current.ruleProjection.terminal.state, 'known');
  assert.equal(s.privateRoom().current.ruleProjection.terminal.value, 12);
  const stopped = await f.status();
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.webState.uploadRequired, false);
  assert.equal(stopped.body.webState.uploadReason, 'game_finished');
  assert.equal(stopped.body.webState.state, 'in_room');
  assert.equal(stopped.body.webState.roomId, s.room.id);
  assert.equal(stopped.body.webState.roomRound, s.room.roundNumber);
  assert.equal(stopped.body.webState.attemptId, stopped.body.context.attemptId ?? null);
  assert.equal(stopped.body.ack, 1);
  const rejected = await f.upload(2);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error, 'upload_not_required');
  assert.equal(rejected.body.webState.uploadRequired, false);
  assert.equal(rejected.body.ack, 1);
  assert.equal(f.store.getCapture(f.captureId).ack, 1);
  assert.equal(f.store.readRoundEvents(f.captureId, 13).length, 1);
  const death = s.privateRoom().current.records.facts.entries.find(row => row.kind === 'eliminationRound' && row.key.playerId === s.id(0));
  s.act('withdraw_rule_fact', { operationId: 'capture-authority-correction', factId: death.id,
    version: death.version, note: '撤回死亡误记，恢复本局采集' });
  const resumed = await f.status();
  assert.equal(resumed.status, 200);
  assert.notEqual(resumed.body.webState.uploadRequired, false);
  const next = await f.upload(2);
  assert.equal(next.status, 200);
  assert.equal(next.body.ack, 2);
  assert.equal(f.store.readRoundEvents(f.captureId, 13).length, 2);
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
  assert.equal(s.privateRoom().current.ruleProjection.terminal.state, 'unknown');
  assert.equal(s.privateRoom().current.rankings.filter(Boolean).length, 6);
  const status = await f.status();
  assert.equal(status.status, 200);
  assert.notEqual(status.body.webState.uploadRequired, false);
  const accepted = await f.upload(1);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.ack, 1);
});
