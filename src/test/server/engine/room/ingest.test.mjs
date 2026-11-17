import { selectedCompanionSnapshot } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runIngestCommand } from '#server/engine/room/command.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture({ viper = false } = {}) {
  const input = room();
  if (viper) {
    stored(input).draft.picks.A = 'viper';
    stored(input).declarations.uses.push(submittedUse({ id: 'viper-use', playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'viper', kind: 'use', payload: { gameRound: 4, targetRank: 2 }, submittedAt: at }));
  stored(input).decisions.declarationReviews.push({ id: 'viper-use', status: 'approved', reviewAuthority: 'human', payload: { }, approvedAt: at });
  }
  let calls = 0, counter = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    derive(set, value) { calls++; return deriveScores(set, value); }, now: () => at, id: () => `ingest-server-${++counter}` });
  const raw = () => engine.getPrivateRoom('room');
  const act = (type, payload = {}, token = 'judge', capability = null) => engine.action('room', token,
    { type, revision: engine.roomRevision('room'), ...payload }, capability);
  if (viper) for (const [index, playerId] of ids.entries()) act('record_rule_fact', {
    kind: 'placement.final', key: { playerId }, value: { rank: index + 1 },
    operationId: `ingest-score-placement-${playerId}-0001` });
  return { engine, raw, act, calls: () => calls };
}
const boardSnapshot = (f, order = ids, seq = 1) => sealedBoard(f.raw(), order, seq);
const ingestFacts = (f, snapshot = boardSnapshot(f)) => f.engine.reconcileRules('room', snapshot);
function unchanged(f, action, status = 403) {
  const state = f.engine.serialize(), calls = f.calls(); assert.throws(action, { status });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), calls);
}

test('private ingest entry: sealed observations → one derivation, exact replay and stale source do not mutate or derive', () => {
  const f = fixture(), snapshot = boardSnapshot(f), before = f.calls();
  assert.deepEqual(ingestFacts(f, snapshot), { changed: true });
  assert.equal(f.calls() - before, 1);
  assert.equal(createRoomFacts(f.raw()).get('board.recruitStart', { gameRound: 4 }).state, 'known');
  assert.equal(selectedCompanionSnapshot(f.raw()).digest, snapshot.digest);
  assert.equal(stored(f.raw()).observations.admissions.at(-1).kind, 'reconcile');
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
  unchanged(f, () => f.act('reconcile_rules', { snapshot }, null, Symbol('reconcile')));
  unchanged(f, () => runIngestCommand(f.engine, 'room', { type: 'reconcile_rules', snapshot }, 'companion'));
  assert.throws(() => new RoomEngine({}, { capabilities: { reconcile: Symbol('forged') } }), /private/);
  assert.throws(() => new RoomEngine({}, { capabilities: { companion: Symbol('forged') } }), /private/);
});

test('reconcile entry: the ingest capability only admits the fixed raw snapshot, never skill verdicts or fake receipts', () => {
  const admitted = fixture(), sealed = boardSnapshot(admitted), before = admitted.calls();
  assert.deepEqual(ingestFacts(admitted, sealed), { changed: true });
  assert.equal(admitted.calls() - before, 1);
  assert.deepEqual(stored(admitted.raw()).decisions.declarationReviews, []); assert.deepEqual(stored(admitted.raw()).receipts.executionConfirmations ?? [], []);
  assert.equal(selectedCompanionSnapshot(admitted.raw()).digest, sealed.digest);
  const f = fixture(), snapshot = boardSnapshot(f);
  unchanged(f, () => runIngestCommand(f.engine, 'room', { type: 'reconcile_rules', snapshot, verdict: 'satisfied' }, 'reconcile'), 400);
  for (const type of ['finish_game', 'complete_skill_collaboration', 'resolve_skill', 'bind_god', 'record_pufferfish_order'])
    unchanged(f, () => f.engine.applyCompanionAction('room', { type }));
});

test('manual physical facts survive new source evidence and direct companion observations retain source without rewriting human records', () => {
  const f = fixture(); f.act('rank', { rank: 4, playerId: 'B' });
  const manual = structuredClone(stored(f.raw()).facts.settlementOwnership);
  ingestFacts(f);
  f.engine.applyCompanionAction('room', { type: 'rank', playerId: 'B', rank: 2 });
  assert.equal(createRoomFacts(f.raw()).get('placement.final', { playerId: 'B' }).value, 4);
  for (const group of ['placements', 'slots', 'eliminations'])
    assert.deepEqual(stored(f.raw()).facts.settlementOwnership[group], manual[group]);
  assert.equal(stored(f.raw()).facts.physicalPlacements[3], 'B');
  const count = f.calls(), state = f.engine.serialize();
  for (const token of ['judge', 'player-A', 'observer']) f.engine.getRoom('room', token);
  assert.equal(f.calls(), count); assert.deepEqual(f.engine.serialize(), state);
});

test('viper pending target: complete physical source board resolves transiently, human board and explicit clearing retain priority', () => {
  const f = fixture({ viper: true });
  ingestFacts(f);
  assert.equal(stored(f.raw()).decisions.declarationReviews[0].payload.targetId, undefined);
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'B').skillScore, -2);
  f.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 4 }, value: {
    players: ['A', 'C', 'B', 'D', 'E', 'F', 'G', 'H'].map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) },
  operationId: 'ingest-manual-board-priority-0001' });
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'C').skillScore, -2);
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'B').skillScore, 0);
  const saved = f.engine.serialize(); stored(saved.rooms.room).decisions.declarationReviews[0].payload.targetId = null;
  f.engine.restore(saved);
  assert.equal(stored(f.raw()).live.ruleProjection.needs.some(row => row.kind === 'viper.target'), true);
});

test('viper consistent board: judge confirmation counts normally, no mismatch marker appears', () => {
  const f = fixture({ viper: true }); ingestFacts(f);
  f.act('confirm_viper_target', { requestId: 'viper-use', payload: { targetId: 'B' } });
  assert.deepEqual(f.engine.getRoom('room', 'judge').current.viperTargetConflicts, []);
  const score = stored(f.raw()).live.skillResults.find(row => row.playerId === 'B'); assert.equal(score.skillScore, -2);
});

test('viper conflicting board: judge B still loses two, source says rank-two A, only the judge sees the current mismatch', () => {
  const f = fixture({ viper: true });
  ingestFacts(f, boardSnapshot(f, ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H']));
  f.act('confirm_viper_target', { requestId: 'viper-use', payload: { targetId: 'B' } });
  const judge = f.engine.getRoom('room', 'judge'), [conflict] = judge.current.viperTargetConflicts;
  assert.equal(conflict.confirmedTargetId, 'B'); assert.equal(conflict.observedTargetId, 'A');
  assert.equal(conflict.state, 'mismatch'); assert.equal(conflict.gameRound, 4);
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'B').skillScore, -2);
  assert.equal(createRoomFacts(f.raw()).get('board.recruitStart', { gameRound: 4 }).value.players.find(row => row.place === 2).playerId, 'A');
  for (const token of ['player-A', 'player-B', 'observer', null]) {
    const view = f.engine.getRoom('room', token);
    assert.equal(view.current.viperTargetConflicts, undefined); assert.equal(view.current.ingestReviews, undefined);
    assert.equal(view.current.ingestEvidence, undefined); assert.equal(view.current.ingestReviewDecisions, undefined);
    assert.equal(view.current.ingestFactPool, undefined);
  }
});
