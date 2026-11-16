import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedGameRoundFor, godSkillEffectState, runtimeSkillEffect } from '#server/engine/rules/adapters/archived-effects.mjs';
import { evaluateLionSurvivorBoard } from '#server/engine/rules/animals/lion.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';

// Archived achievement readers are frozen-record only. A live room must use the
// rule pipeline; these tests prove the boundary instead of silently reading it.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function archivedRoom() {
  return { id: 'archive-readers', meta: { gameNumber: 2 }, phase: 'playing',
    players: ids.map((id, index) => ({ id, name: id, number: index + 1 })),
    current: { number: 2, confirmedAt: '2026-11-08T00:00:00.000Z',
      records: { receipts: createReceiptRecords(), decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords({ rulesVersion: '1013' }), facts: { ...createFactRecords(), eliminationRounds: { B: 9 } } },
      rankings: [...ids], combatEvents: [], adjustments: {}, notes: {} } };
}
const liveRoom = () => { const room = archivedRoom(); delete room.current.confirmedAt; delete room.current.number; return room; };
const request = () => ({ id: 'archive-use', playerId: 'A', animalKey: 'elephant', kind: 'use',
  status: 'approved', payload: {} });

test('archive readers: live room is rejected instead of falling back to the old engine', () => {
  for (const read of [() => finishedGameRoundFor(liveRoom()), () => godSkillEffectState(liveRoom(), request()), () => runtimeSkillEffect(liveRoom(), request())]) {
    assert.throws(read, { name: 'TypeError', message: /confirmed archive rounds only/ });
  }
});

test('archive readers: confirmed round keeps the saved final round and declaration projection', () => {
  const room = archivedRoom();
  assert.equal(finishedGameRoundFor(room), 9);
  const use = submittedUse(request());
  setDeclarations(room, { uses: [use], reviews: [{ id: use.id, status: 'approved' }] });
  const effect = runtimeSkillEffect(room, use);
  assert.equal(effect.animalKey, 'elephant');
  assert.deepEqual(effect.targetIds, []);
  assert.equal(effect.ineffective, false);
});

test('record policies: declaration/execution strategies supply stages without passive pretend requests', () => {
  const turtle = loadAnimal('turtle'), lion = loadAnimal('lion');
  assert.equal(turtle.declare.stages.length === 0, true);
  assert.deepEqual(turtle.declare.stages, []);
  assert.equal(Boolean(turtle.execution) && turtle.interactions.reflection === 'constraint', false);
  assert.equal(lion.declare.stages.length === 0, false);
  assert.deepEqual(lion.declare.stages, ['during']);
  assert.equal(Boolean(lion.execution) && lion.interactions.reflection === 'constraint', true);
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
  room.current.records.facts.combatEvents.push({ id: 'puffer-death', killerId: 'C', victimId: 'A', gameRound: 8, lethal: true,
    triggerEvidence: { manual: false, trigger: { alivePlayerIds: ['B'] } } });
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


test('archive God windows require canonical integers and never copy the old numeric-string alias', () => {
  const room = archivedRoom(); (room.roster ??= {}).god = { id: 'J' };
  room.current.records.draft.godAnimalKey = 'lion'; room.current.god = { boundPlayerId: 'A', effectStartRound: 1 };
  const use = submittedUse({ id: 'god-window-use', playerId: 'A', ownerId: 'J', actorType: 'god',
    animalKey: 'lion', payload: { gameRound: 3, effectiveRound: 4 } });
  setDeclarations(room, { uses: [use], reviews: [{ id: use.id, status: 'approved' }] });
  assert.equal(godSkillEffectState(room, use).effectStartRound, 1);
  for (const value of ['9', 0, 101, 1.5, NaN]) {
    room.current.god.effectStartRound = value;
    for (const read of [() => finishedGameRoundFor(room), () => godSkillEffectState(room, use),
      () => runtimeSkillEffect(room, use)]) assert.throws(read,
      { name: 'TypeError', message: 'Archive God effectStartRound must be an integer from 1 to 100' });
  }
});


test('archive effect source is the exact original J reference, without manufacturing a passive S', () => {
  const room = archivedRoom(); room.current.records.draft.picks.A = 'parrot';
  const original = submittedUse({ id: 'retired-copy', playerId: 'A', animalKey: 'parrot', kind: 'copy',
    payload: { copiedAnimalKey: 'koi' }, withdrawal: { active: true, at: room.current.confirmedAt } });
  const replacement = submittedUse({ id: 'new-copy', playerId: 'A', animalKey: 'parrot', kind: 'copy',
    payload: { copiedAnimalKey: 'lion' } });
  const review = { id: 'reference-only', status: 'approved', abilityRef: { playerId: 'A', animalKey: 'parrot',
    actorType: 'player', sourceUseId: original.id } };
  setDeclarations(room, { uses: [original, replacement], reviews: [review,
    { id: original.id, status: 'rejected' }, { id: replacement.id, status: 'approved' }] });
  const before = structuredClone(room), effect = runtimeSkillEffect(room, review);
  assert.equal(effect.animalKey, 'koi'); assert.equal(effect.sourceId, 'A');
  assert.deepEqual(room, before);
  room.current.records.declarations.uses.shift();
  assert.throws(() => runtimeSkillEffect(room, review), /exact historical S or J identity/);
});
