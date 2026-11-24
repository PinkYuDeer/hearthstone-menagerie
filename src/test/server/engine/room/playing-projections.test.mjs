import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { publicSkillStates } from '#server/engine/room/ability-display.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

function create(input) {
  let calls = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { derive(set, value) {
    calls++; return deriveScores(set, value);
  } });
  const actions = (type, payload = {}) => engine.action('room', 'judge', { type, revision: engine.roomRevision('room'), ...payload });
  return { engine, actions, calls: () => calls, raw: () => engine.getPrivateRoom('room') };
}
function god(input, animal, host = 'D') {
  setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).draft.godAnimalKey = animal;
  stored(input).decisions.godBinding = {
    playerId: host, gameRound: 8, alivePlayerIds: [...ids], rankings: [...ids] };
}
function declare(input, animal, subject = 'A', payload = {}) {
  stored(input).draft.picks[subject] = animal;
  stored(input).declarations.uses.push(submittedUse({ id: `${animal}-use`, playerId: subject, animalKey: animal, kind: 'use', payload: payload, submittedAt: at }));
  stored(input).decisions.declarationReviews.push({ id: `${animal}-use`, status: 'approved', approvedAt: at, reviewAuthority: 'system' });
}

test('current projector supplies timing lists and a first-game God elephant label from the same known physical death', () => {
  const input = room(); god(input, 'elephant'); stored(input).facts.physicalPlacements = [...ids];
  stored(input).facts.eliminationRounds.D = 12; stored(input).draft.picks.D = 'elephant';
  const f = create(input), raw = f.raw();
  assert.ok(Array.isArray(stored(raw).live.timingRequiredPlayerIds));
  assert.ok(Array.isArray(stored(raw).live.timingMissingPlayerIds));
  assert.equal(publicSkillStates(raw, { isJudge: true }, false, productionRuleSet()).GOD.label, '已生效');
  assert.equal(stored(raw).binding.bindingNotRequired, false);
  const count = f.calls(), before = f.engine.serialize(); f.engine.getRoomPage('room'); f.engine.getPrivateRoom('room');
  assert.equal(f.calls(), count); assert.deepEqual(f.engine.serialize(), before);
});

test('unknown God bear window does not erase known native protection or expose God ownership to observers', () => {
  const input = room(); god(input, 'bear'); stored(input).draft.picks.A = 'bear';
  const f = create(input), judge = stored(f.raw()).live;
  assert.deepEqual(judge.skillTargetImmunity.map(({ playerId, fromRound }) => ({ playerId, fromRound })),
    [{ playerId: 'A', fromRound: 1 }]);
  assert.equal(judge.skillTargetImmunityState, 'unknown');
  assert.ok(judge.skillTargetImmunityOutcomes.some(row => row.origin === 'symbiosis' && row.state === 'unknown'));
  f.actions('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 }, operationId: 'projection-terminal-operation-0001' });
  const known = stored(f.raw()).live;
  assert.equal(known.skillTargetImmunityState, 'known');
  assert.ok(known.skillTargetImmunity.some(row => row.playerId === 'D' && row.fromRound === 9));
});

test('native duck binding is projected without a terminal score effect and remains private to its pair', () => {
  const input = room(); declare(input, 'mandarin-duck', 'A', { targetId: 'B' });
  const f = create(input), partners = token => f.engine.getRoomPage('room', token).display.playing.seats
    .filter(seat => seat.partners.length).map(seat => [seat.playerId, seat.partners]);
  assert.equal(stored(f.raw()).live.shareBindingsState, 'known');
  assert.deepEqual(partners('judge'), [['A', ['B']], ['B', ['A']]]);
  assert.deepEqual(partners('player-A'), partners('judge'));
  assert.deepEqual(partners('player-C'), []);
  assert.deepEqual(partners(null), []);
});

test('coverage requirements are projected on the command snapshot without rule re-derivation on public reads', () => {
  const input = room(); declare(input, 'spider', 'A', { targetId: 'B' });
  stored(input).facts.physicalPlacements = [...ids]; stored(input).facts.eliminationRounds.B = 12;
  const f = create(input), raw = f.raw(), count = f.calls();
  assert.equal(stored(raw).live.combatCoverageRequirements.length, 1);
  assert.equal(stored(raw).live.combatCoverageRequirements[0].requestId, 'spider-use');
  assert.equal(stored(raw).live.combatCoverageRequirements[0].throughRound, 12);
  const ranges = token => f.engine.getRoomPage('room', token).registrations.filter(row => row.id.startsWith('review:range:'));
  assert.deepEqual(ranges('judge').map(row => row.subject.useId), ['spider-use']);
  for (const token of ['player-A', 'player-C', null]) assert.deepEqual(ranges(token), []);
  f.engine.serialize(); assert.equal(f.calls(), count);
});

test('coverage confirmation requires the exact current physical scope, fingerprint and finite range', () => {
  const input = room(); declare(input, 'spider', 'A', { targetId: 'B' });
  stored(input).facts.physicalPlacements = [...ids]; stored(input).facts.eliminationRounds.B = 12;
  const f = create(input), candidate = stored(f.raw()).live.combatCoverageRequirements[0];
  const saved = f.engine.serialize();
  stored(saved.rooms.room).decisions.coverageDecisions = { current: { [JSON.stringify([candidate.requestId, candidate.slot])]: {
    ...candidate, id: 'coverage-confirmation', decision: 'confirm', reviewedBy: { role: 'judge', id: 'J' } } }, history: [] };
  f.engine.restore(saved);
  assert.equal(stored(f.raw()).live.combatCoverageRequirements[0].confirmed, true);
  for (const [field, value] of [['fingerprint', 'stale'], ['throughRound', 11], ['scope', { ...candidate.scope, attemptId: 'old' }]]) {
    const modified = structuredClone(saved);
    stored(modified.rooms.room).decisions.coverageDecisions.current[JSON.stringify([candidate.requestId, candidate.slot])][field] = value;
    f.engine.restore(modified);
    assert.equal(stored(f.raw()).live.combatCoverageRequirements[0].confirmed, false);
  }
});

test('true early terminal projects binding waiver while an old saved conclusion cannot provide it', () => {
  const input = room(); god(input, 'bear', null); stored(input).decisions.godBinding = null;
  stored(input).draft.picks.A = 'turtle';
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 8 });
  const f = create(input);
  assert.equal(stored(f.raw()).binding.bindingNotRequired, true);
  const current = f.engine.serialize(); stored(current.rooms.room).facts.entries[0].status = 'withdrawn';
  f.engine.restore(current);
  assert.equal(stored(f.raw()).binding.bindingNotRequired, false);
});
