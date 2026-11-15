import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

function create(input) {
  let calls = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { derive(set, value) {
    calls++; return deriveScores(set, value);
  } });
  const actions = (type, payload = {}) => engine.action('room', 'judge', { type, revision: engine.getPrivateRoom('room').revision, ...payload });
  return { engine, actions, calls: () => calls, raw: () => engine.getPrivateRoom('room') };
}
function god(input, animal, host = 'D') {
  input.god = { id: 'GOD', name: 'Judge' };
  input.current.records.draft.godAnimalKey = animal;
  input.current.god = { manualBinding: {
    playerId: host, gameRound: 8, alivePlayerIds: [...ids], rankings: [...ids] } };
}
function declare(input, animal, subject = 'A', payload = {}) {
  input.current.records.draft.picks[subject] = animal;
  input.current.records.declarations.uses.push(submittedUse({ id: `${animal}-use`, playerId: subject, animalKey: animal, kind: 'use', payload: payload, submittedAt: at }));
  input.current.skills.push({ id: `${animal}-use`, status: 'approved', approvedAt: at, autoAccepted: true });
}

test('current projector supplies timing lists and a first-game God elephant label from the same known physical death', () => {
  const input = room(); god(input, 'elephant'); input.current.records.facts.physicalPlacements = [...ids];
  input.current.records.facts.eliminationRounds.D = 12; input.current.records.draft.picks.D = 'elephant';
  const f = create(input), dto = f.engine.getRoom('room', 'judge');
  assert.ok(Array.isArray(dto.current.timingRequiredPlayerIds));
  assert.ok(Array.isArray(dto.current.timingMissingPlayerIds));
  assert.equal(dto.current.skillStates.GOD.label, '已生效');
  assert.equal(dto.current.god.bindingNotRequired, false);
  const count = f.calls(), before = f.engine.serialize(); f.engine.getRoom('room'); f.engine.getPrivateRoom('room');
  assert.equal(f.calls(), count); assert.deepEqual(f.engine.serialize(), before);
});

test('unknown God bear window does not erase known native protection or expose God ownership to observers', () => {
  const input = room(); god(input, 'bear'); input.current.records.draft.picks.A = 'bear';
  const f = create(input), judge = f.engine.getRoom('room', 'judge'), observer = f.engine.getRoom('room');
  assert.deepEqual(judge.current.skillTargetImmunity, [{ playerId: 'A', fromRound: 1 }]);
  assert.equal(judge.current.skillTargetImmunityState, 'unknown');
  assert.ok(judge.current.skillTargetImmunityOutcomes.some(row => row.origin === 'symbiosis' && row.state === 'unknown'));
  assert.deepEqual(observer.current.skillTargetImmunity, [{ playerId: 'A', fromRound: 1 }]);
  assert.equal(observer.current.skillTargetImmunityOutcomes, undefined);
  f.actions('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 }, operationId: 'projection-terminal-operation-0001' });
  const known = f.engine.getRoom('room', 'judge');
  assert.equal(known.current.skillTargetImmunityState, 'known');
  assert.ok(known.current.skillTargetImmunity.some(row => row.playerId === 'D' && row.fromRound === 9));
});

test('native duck binding is projected without a terminal score effect and remains private to its pair', () => {
  const input = room(); declare(input, 'mandarin-duck', 'A', { targetId: 'B' });
  const f = create(input), judge = f.engine.getRoom('room', 'judge'), owner = f.engine.getRoom('room', 'player-A');
  assert.deepEqual(judge.current.duckBindings, [{ playerIds: ['A', 'B'] }]);
  assert.equal(judge.current.duckBindingsState, 'known');
  assert.deepEqual(owner.current.duckBindings, judge.current.duckBindings);
  assert.deepEqual(f.engine.getRoom('room', 'player-C').current.duckBindings, []);
  assert.deepEqual(f.engine.getRoom('room').current.duckBindings, []);
});

test('coverage requirements are projected on the command snapshot without rule re-derivation on public reads', () => {
  const input = room(); declare(input, 'spider', 'A', { targetId: 'B' });
  input.current.records.facts.physicalPlacements = [...ids]; input.current.records.facts.eliminationRounds.B = 12;
  const f = create(input), raw = f.raw(), count = f.calls();
  assert.equal(raw.current.combatCoverageRequirements.length, 1);
  assert.equal(raw.current.combatCoverageRequirements[0].requestId, 'spider-use');
  assert.equal(raw.current.combatCoverageRequirements[0].throughRound, 12);
  const candidate = raw.current.combatCoverageRequirements[0];
  const expected = { requestId: candidate.requestId, slot: candidate.slot, metric: candidate.metric,
    animalKey: candidate.animalKey, fromRound: candidate.fromRound, throughRound: candidate.throughRound,
    noTrigger: candidate.noTrigger, reason: candidate.reason, canConfirm: false, confirmed: false };
  assert.deepEqual(f.engine.getRoom('room', 'player-A').current.combatCoverageRequirements, [expected]);
  assert.deepEqual(f.engine.getRoom('room', 'judge').current.combatCoverageRequirements,
    [{ ...expected, canConfirm: candidate.canConfirm, digest: candidate.digest }]);
  assert.deepEqual(f.engine.getRoom('room', 'player-C').current.combatCoverageRequirements, []);
  assert.deepEqual(f.engine.getRoom('room').current.combatCoverageRequirements, []);
  f.engine.serialize(); assert.equal(f.calls(), count);
});

test('coverage confirmation requires the exact current physical scope, fingerprint and finite range', () => {
  const input = room(); declare(input, 'spider', 'A', { targetId: 'B' });
  input.current.records.facts.physicalPlacements = [...ids]; input.current.records.facts.eliminationRounds.B = 12;
  const f = create(input), candidate = f.raw().current.combatCoverageRequirements[0];
  const saved = f.engine.serialize(), current = saved.rooms.room.current;
  current.combatCoverageLedger = { current: { records: { facts: { ...createFactRecords() } }, [JSON.stringify([candidate.requestId, candidate.slot])]: {
    ...candidate, id: 'coverage-confirmation', decision: 'confirm', reviewedBy: { role: 'judge', id: 'J' } } }, history: [] };
  f.engine.restore(saved);
  assert.equal(f.engine.getRoom('room', 'player-A').current.combatCoverageRequirements[0].confirmed, true);
  for (const [field, value] of [['fingerprint', 'stale'], ['throughRound', 11], ['scope', { ...candidate.scope, attemptId: 'old' }]]) {
    const modified = structuredClone(saved);
    modified.rooms.room.current.combatCoverageLedger.current[JSON.stringify([candidate.requestId, candidate.slot])][field] = value;
    f.engine.restore(modified);
    assert.equal(f.engine.getRoom('room', 'judge').current.combatCoverageRequirements[0].confirmed, false);
  }
});

test('true early terminal projects binding waiver while an old saved conclusion cannot provide it', () => {
  const input = room(); god(input, 'bear', null); input.current.god.manualBinding = null;
  input.current.records.draft.picks.A = 'turtle';
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  const f = create(input);
  assert.equal(f.engine.getRoom('room', 'judge').current.god.bindingNotRequired, true);
  const current = f.engine.serialize(); current.rooms.room.current.records.facts.entries[0].status = 'withdrawn';
  f.engine.restore(current);
  assert.equal(f.engine.getRoom('room', 'judge').current.god.bindingNotRequired, false);
});
