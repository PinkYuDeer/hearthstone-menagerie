import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runIngestCommand } from '#server/engine/room/command.mjs';
import { INGEST_CAPABILITY_COMMANDS } from '#server/engine/room/authority.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';

function fixture({ viper = false } = {}) {
  const input = room(); input.workflowVersion = 2;
  if (viper) {
    input.current.picks.A = legacyIdFor('viper');
    input.current.skills.push({ id: 'viper-use', playerId: 'A', ownerId: 'A', actorType: 'player', roleId: legacyIdFor('viper'),
      kind: 'use', status: 'approved', payload: { gameRound: 4, targetRank: 2 }, createdAt: at, approvedAt: at });
  }
  let calls = 0, counter = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    derive(set, value) { calls++; return deriveScores(set, value); }, now: () => at, id: () => `ingest-server-${++counter}` });
  const raw = () => engine.getPrivateRoom('room');
  const act = (type, payload = {}, token = 'judge', capability = null) => engine.action('room', token,
    { type, revision: raw().revision, ...payload }, capability);
  if (viper) for (const [index, playerId] of ids.entries()) act('record_rule_fact', {
    kind: 'placement.final', key: { playerId }, value: { rank: index + 1 },
    operationId: `ingest-score-placement-${playerId}-0001` });
  return { engine, raw, act, calls: () => calls };
}
function boardSnapshot(f, order = ids, seq = 1) {
  const current = f.raw(), sourceId = 'ingest-source';
  const reducer = createSourceReducer({ captureId: sourceId, sourceContext: { gameUuid: 'ingest-game',
    gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'ingest-interval' }, verify: true });
  reducer.applyBatch(Array.from({ length: seq }, (_, index) => ({ seq: index + 1, kind: 'player_snapshot', gameRound: 4,
    phase: 'recruit', visibility: 'public', observedAt: at, evidence: { eventId: `physical-source-${index + 1}` },
    payload: { boundary: 'round_start', quality: 'observed_partial', players: order.map((playerId, place) => ({
      playerId: ids.indexOf(playerId) + 1, placement: place + 1, health: 30 })) } })));
  return createRuleSnapshot({ context: { roomId: current.id, roomRound: current.roundNumber, attemptId: null,
    gameUuid: 'ingest-game', revision: current.revision, players: current.players.map(player => ({ ...player,
      accountId: player.id === 'A' ? 'source-account' : `account-${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'source-account', summary: structuredClone(reducer.getSummary()) }] });
}
const ingestFacts = (f, snapshot = boardSnapshot(f)) => f.engine.reconcileRules('room', snapshot);
const RETIRED_INGEST_KINDS = ['facts', 'pangolin', 'tavern_upgrade', 'opening', 'settlement', 'coin_cap', 'hawk', 'lion', 'combat'];
function unchanged(f, action, status = 403) {
  const state = f.engine.serialize(), calls = f.calls(); assert.throws(action, { status });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), calls);
}

test('private ingest entry: sealed observations → one derivation, exact replay and stale source do not mutate or derive', () => {
  const f = fixture(), snapshot = boardSnapshot(f), before = f.calls();
  assert.deepEqual(ingestFacts(f, snapshot), { changed: true });
  assert.equal(f.calls() - before, 1);
  assert.equal(createRoomFacts(f.raw()).get('board.recruitStart', { gameRound: 4 }).state, 'known');
  assert.equal(f.raw().current.ingestEvidence.snapshot.digest, snapshot.digest);
  const state = f.engine.serialize();
  assert.deepEqual(ingestFacts(f, snapshot), { changed: false });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls() - before, 1);
  const next = boardSnapshot(f, ids, 2); ingestFacts(f, next);
  const after = f.engine.serialize(), count = f.calls();
  assert.deepEqual(ingestFacts(f, snapshot), { changed: false });
  assert.deepEqual(f.engine.serialize(), after); assert.equal(f.calls(), count);
});

test('capability table: browser identities and forged symbols cannot enter ingest or use one capability for another entry', () => {
  const f = fixture(), snapshot = boardSnapshot(f);
  for (const token of ['judge', 'player-A', 'observer', null])
    unchanged(f, () => f.act('reconcile_rules', { snapshot }, token));
  unchanged(f, () => f.act('reconcile_rules', { snapshot }, null, Symbol('ingest_reconcile')));
  unchanged(f, () => runIngestCommand(f.engine, 'room', { type: 'reconcile_rules', snapshot }, 'companion'));
  assert.throws(() => new RoomEngine({}, { capabilities: { ingest_reconcile: Symbol('forged') } }), /private/);
  assert.throws(() => new RoomEngine({}, { capabilities: { companion: Symbol('forged') } }), /private/);
});

test('G26 retired per-domain ingest entries: old capability and command names are refused with 403, without writing or deriving', () => {
  assert.deepEqual(Object.keys(INGEST_CAPABILITY_COMMANDS), ['companion', 'ingest_reconcile']);
  const f = fixture(), snapshot = boardSnapshot(f);
  for (const kind of RETIRED_INGEST_KINDS) {
    unchanged(f, () => runIngestCommand(f.engine, 'room', { type: `ingest_${kind}_evidence`, snapshot }, `ingest_${kind}`));
    unchanged(f, () => runIngestCommand(f.engine, 'room', { type: 'reconcile_rules', snapshot }, `ingest_${kind}`));
    unchanged(f, () => runIngestCommand(f.engine, 'room', { type: `ingest_${kind}_evidence`, snapshot }, 'ingest_reconcile'));
  }
});

test('reconcile entry: the ingest capability only admits the fixed raw snapshot, never skill verdicts or fake receipts', () => {
  {
    const f = fixture(), snapshot = boardSnapshot(f), before = f.calls();
    assert.deepEqual(ingestFacts(f, snapshot), { changed: true });
    assert.equal(f.calls() - before, 1);
    assert.deepEqual(f.raw().current.skills, []); assert.deepEqual(f.raw().current.executionConfirmations ?? [], []);
    assert.equal(f.raw().current.ingestEvidence.snapshot.digest, snapshot.digest);
  }
  const f = fixture(), snapshot = boardSnapshot(f);
  unchanged(f, () => runIngestCommand(f.engine, 'room', { type: 'reconcile_rules', snapshot, verdict: 'satisfied' }, 'ingest_reconcile'), 400);
  for (const type of ['finish_game', 'complete_skill_collaboration', 'resolve_skill', 'bind_god', 'record_pufferfish_order'])
    unchanged(f, () => f.engine.applyCompanionAction('room', { type }));
});

test('manual physical facts survive new source evidence and direct companion observations retain source without rewriting human records', () => {
  const f = fixture(); f.act('rank', { rank: 4, playerId: 'B' });
  const manual = structuredClone(f.raw().current.ingestSettlementLedger.ownership);
  ingestFacts(f);
  f.engine.applyCompanionAction('room', { type: 'rank', playerId: 'B', rank: 2 });
  assert.equal(createRoomFacts(f.raw()).get('placement.final', { playerId: 'B' }).value, 4);
  assert.deepEqual(f.raw().current.ingestSettlementLedger.ownership, manual);
  assert.equal(f.raw().current.physicalRankings[3], 'B');
  const count = f.calls(), state = f.engine.serialize();
  for (const token of ['judge', 'player-A', 'observer']) f.engine.getRoom('room', token);
  assert.equal(f.calls(), count); assert.deepEqual(f.engine.serialize(), state);
});

test('viper pending target: complete physical source board resolves transiently, human board and explicit clearing retain priority', () => {
  const f = fixture({ viper: true });
  ingestFacts(f);
  assert.equal(f.raw().current.skills[0].payload.targetId, undefined);
  assert.equal(f.raw().current.skillResults.find(row => row.playerId === 'B').skillScore, -2);
  f.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 4 }, value: {
    players: ['A', 'C', 'B', 'D', 'E', 'F', 'G', 'H'].map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) },
  operationId: 'ingest-manual-board-priority-0001' });
  assert.equal(f.raw().current.skillResults.find(row => row.playerId === 'C').skillScore, -2);
  assert.equal(f.raw().current.skillResults.find(row => row.playerId === 'B').skillScore, 0);
  const saved = f.engine.serialize(); saved.rooms.room.current.skills[0].payload.targetId = null;
  f.engine.restore(saved);
  assert.equal(f.raw().current.ruleProjection.needs.some(row => row.kind === 'viper.target'), true);
});

test('viper consistent board: judge confirmation counts normally, no mismatch marker appears', () => {
  const f = fixture({ viper: true }); ingestFacts(f);
  f.act('confirm_viper_target', { requestId: 'viper-use', payload: { targetId: 'B' } });
  assert.deepEqual(f.engine.getRoom('room', 'judge').current.viperTargetConflicts, []);
  const score = f.raw().current.skillResults.find(row => row.playerId === 'B'); assert.equal(score.skillScore, -2);
});

test('viper conflicting board: judge B still loses two, source says rank-two A, only the judge sees the current mismatch', () => {
  const f = fixture({ viper: true });
  ingestFacts(f, boardSnapshot(f, ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H']));
  f.act('confirm_viper_target', { requestId: 'viper-use', payload: { targetId: 'B' } });
  const judge = f.engine.getRoom('room', 'judge'), [conflict] = judge.current.viperTargetConflicts;
  assert.equal(conflict.confirmedTargetId, 'B'); assert.equal(conflict.observedTargetId, 'A');
  assert.equal(conflict.state, 'mismatch'); assert.equal(conflict.gameRound, 4);
  assert.equal(f.raw().current.skillResults.find(row => row.playerId === 'B').skillScore, -2);
  assert.equal(createRoomFacts(f.raw()).get('board.recruitStart', { gameRound: 4 }).value.players.find(row => row.place === 2).playerId, 'A');
  for (const token of ['player-A', 'player-B', 'observer', null]) {
    const view = f.engine.getRoom('room', token);
    assert.equal(view.current.viperTargetConflicts, undefined); assert.equal(view.current.ingestReviews, undefined);
    assert.equal(view.current.ingestEvidence, undefined); assert.equal(view.current.ingestReviewDecisions, undefined);
    assert.equal(view.current.ingestFactPool, undefined);
  }
});
