import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedGameRoundFor, runtimeSkillEffect, isPassiveKey, stagesFor, isReflectableKey,
  evaluateLionSurvivorBoard } from '#server/engine/record-readers.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';

// Archived achievement readers are frozen-record only. A live room must use the
// rule pipeline; these tests prove the boundary instead of silently reading it.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function archivedRoom() {
  return { id: 'archive-readers', roundNumber: 2, phase: 'playing',
    players: ids.map((id, index) => ({ id, name: id, number: index + 1 })),
    current: { number: 2, confirmedAt: '2026-11-08T00:00:00.000Z',
      records: { receipts: createReceiptRecords(), decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords({ rulesVersion: '1013' }), facts: { ...createFactRecords(), eliminationRounds: { B: 9 } } },
      rankings: [...ids], combatEvents: [], adjustments: {}, notes: {} } };
}
const liveRoom = () => { const room = archivedRoom(); delete room.current.confirmedAt; delete room.current.number; return room; };
const request = () => ({ id: 'archive-use', playerId: 'A', animalKey: 'elephant', kind: 'use',
  status: 'approved', payload: {} });

test('archive readers: live room is rejected instead of falling back to the old engine', () => {
  for (const read of [() => finishedGameRoundFor(liveRoom()), () => runtimeSkillEffect(liveRoom(), request())]) {
    assert.throws(read, { name: 'TypeError', message: /confirmed archive rounds only/ });
  }
});

test('archive readers: confirmed round keeps the saved final round and declaration projection', () => {
  const room = archivedRoom();
  assert.equal(finishedGameRoundFor(room), 9);
  const effect = runtimeSkillEffect(room, request());
  assert.equal(effect.animalKey, 'elephant');
  assert.deepEqual(effect.targetIds, []);
  assert.equal(effect.ineffective, false);
});

test('record policies: declaration/execution strategies supply stages without passive pretend requests', () => {
  assert.equal(isPassiveKey('turtle'), true);
  assert.deepEqual(stagesFor('turtle'), []);
  assert.equal(isReflectableKey('turtle'), false);
  assert.equal(isPassiveKey('lion'), false);
  assert.deepEqual(stagesFor('lion'), ['during']);
  assert.equal(isReflectableKey('lion'), true);
});

test('archive lion: real round-start target and copied request stay detached while the effect returns through reflection', () => {
  const room = archivedRoom();
  const use = submittedUse({ id: 'lion-archive', playerId: 'A', animalKey: 'lion', payload: { gameRound: 10, effectiveRound: 11 } });
  const players = ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 }));
  const proof = evaluateLionSurvivorBoard({ room, gameRound: 11, players });
  assert.equal(proof.targetId, 'H');
  applyProductionFact(room, { type: 'record_rule_fact', operationId: 'archive-lion-round-start',
    kind: 'board.recruitStart', key: { gameRound: 11 },
    value: { players } },
  { isJudge: true, name: 'Judge' }, { now: () => '2026-11-08T00:00:00.000Z', id: () => 'archive-lion-board' });
  setDeclarations(room, { uses: [use, submittedUse({ id: 'reverse', playerId: 'C', animalKey: 'skunk', payload: { targetId: 'H' } })], reviews: [{ id: use.id, status: 'approved' }, { id: 'reverse', status: 'approved' }] });
  const before = structuredClone({ room, use });
  const effect = runtimeSkillEffect(room, use);
  assert.equal(effect.originalTargetId, 'H');
  assert.deepEqual(effect.targetIds, ['A']);
  assert.equal(effect.effectRound, 11);
  assert.equal(effect.reflected, true);
  assert.deepEqual({ room, use }, before);
});

test('archive fox and hawk: deferred target, window closure and original armor aggregation remain local read-only projections', () => {
  const room = archivedRoom();
  const fox = submittedUse({ id: 'fox-archive', playerId: 'A', animalKey: 'fox', payload: { gameRound: 3, effectiveRound: 4 } });
  setDeclarations(room, { uses: [fox], reviews: [{ id: fox.id, status: 'approved' }] });
  assert.equal(runtimeSkillEffect(room, fox).awaitingTarget, true);
  for (const [id, kind, key, value] of [
    ['fox-opponent', 'opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'D', ghost: false }],
    ['fox-clock', 'game.clock', {}, { gameRound: 5, phase: 'recruit' }],
  ]) applyProductionFact(room, { type: 'record_rule_fact', operationId: `archive-reader-${id}`, kind, key, value },
    { isJudge: true, name: 'Judge' }, { now: () => '2026-11-08T01:00:00.000Z', id: () => id });
  const closed = runtimeSkillEffect(room, fox);
  assert.deepEqual(closed.targetIds, ['D']);
  assert.deepEqual(closed.activeTargetIds, []);
  assert.equal(closed.windowClosed, true);
  const hawk = submittedUse({ id: 'hawk-archive', playerId: 'A', animalKey: 'goshawk' });
  room.current.records.declarations.uses.push(hawk);
  room.current.records.decisions.declarationReviews.push({ id: hawk.id, status: 'approved' });
  room.current.records.facts.abilityArmorInputs.push({ useId: hawk.id,
    initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'A' ? 0 : id === 'D' ? 5 : 0])) });
  const before = structuredClone({ room, fox, hawk });
  const effect = runtimeSkillEffect(room, hawk);
  assert.deepEqual(effect.originalTargetIds, ['D']);
  assert.deepEqual(effect.targetIds, ['D']);
  assert.equal(effect.executionEffects.length, 1);
  assert.deepEqual({ room, fox, hawk }, before);
});

test('archive pufferfish: saved proof closes only its real blast round and leaves records untouched', () => {
  const room = archivedRoom();
  room.current.records.draft.picks.A = 'pufferfish';
  setDeclarations(room, { uses: [], reviews: [{ id: "puffer-archive", status: 'approved', abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'pufferfish' } }] });
  room.current.records.facts.combatEvents.push({ id: 'puffer-death', killerId: 'C', victimId: 'A', gameRound: 8, lethal: true });
  authorAutomaticField(room, 'combatEvents', [{ id: 'puffer-death', ingestPufferfishTrigger: { alivePlayerIds: ['B'] } }],
    { roomId: room.id, roomRound: room.roundNumber, attemptId: null, gameUuid: null });
  const before = structuredClone(room);
  assert.equal(finishedGameRoundFor(room), 8);
  assert.deepEqual(room, before);
});

test('archive timing: blast-derived authority is ignored on live rooms', () => {
  const archived = archivedRoom();
  archived.current.pufferfishAutomaticEliminations = { B: 9 };
  assert.equal(combatEliminationTiming(archived, 'B').authority, 'derived');
  const live = structuredClone(archived);
  delete live.current.confirmedAt;
  delete live.current.number;
  assert.equal(combatEliminationTiming(live, 'B').authority, 'human');
});
