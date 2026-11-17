import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture({ doubled = false } = {}) {
  const input = room({ cat: true, phase: 'postgame' });
  stored(input).facts.physicalPlacements = [...ids];
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 12 }, 'terminal');
  if (doubled) {
    stored(input).draft.picks.C = 'cat';
    stored(input).declarations.uses.push(submittedUse({ id: 'cat-use-2', playerId: 'C', animalKey: 'cat', kind: 'use', payload: { gameRound: 1, effectiveRound: 2 }, submittedAt: at }));
  stored(input).decisions.declarationReviews.push({ id: 'cat-use-2', status: 'approved', reviewAuthority: 'human', approvedAt: at });
  }
  for (const id of ids) physicalFact(input, 'tavern.upgrade', { playerId: id, gameRound: 2 },
    { upgraded: id === 'B', fromTier: 2, toTier: id === 'B' ? 3 : 2, explicitEvent: id === 'B' }, `upgrade-${id}`);
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at });
  const raw = () => engine.getPrivateRoom('room');
  const act = (type, payload = {}) => engine.action('room', 'judge', { type, revision: engine.roomRevision('room'), ...payload });
  return { engine, raw, act };
}
const score = f => stored(f.raw()).live.skillResults.find(row => row.playerId === 'B');

test('complete actual cat violation automatically deducts catalog penalty after skills without persisting an invented source record', () => {
  const f = fixture();
  assert.equal(stored(f.raw()).live.ruleProjection.executionStates['cat-use'].executionStatus, 'violation');
  assert.equal(score(f).penaltyScore, -3); assert.equal(score(f).skillScore, 0);
  assert.deepEqual(stored(f.raw()).live.formalExecutionPenalties ?? [], []);
  const [candidate] = stored(f.raw()).live.ruleProjection.executionPenalties;
  assert.equal(candidate.playerId, 'B'); assert.equal(candidate.gameRound, 2);
  assert.equal(candidate.requirement, 'do_not_upgrade_tavern'); assert.ok(candidate.obligationBindings.length);
});

test('same player/turn/requirement from two genuine sources deducts once and retains both obligation sources', () => {
  const f = fixture({ doubled: true });
  assert.equal(score(f).penaltyScore, -3);
  const candidates = stored(f.raw()).live.ruleProjection.executionPenalties.filter(row => row.active);
  assert.equal(candidates.length, 1); assert.equal(candidates[0].sourceRequestIds.length, 2);
});

test('actual judge revocation applies only to the reviewed instruction; new factual source changes are evaluated rather than silently rebinding', () => {
  const f = fixture(), [candidate] = stored(f.raw()).live.ruleProjection.executionPenalties;
  f.act('review_formal_execution_penalty', { penaltyId: candidate.id, active: false, note: '真实裁判复核撤销' });
  assert.equal(score(f).penaltyScore, 0);
  const saved = f.engine.serialize(); f.engine.restore(saved); assert.equal(score(f).penaltyScore, 0);
  const fact = stored(f.raw()).facts.entries.find(row => row.id === 'upgrade-B');
  f.act('revise_rule_fact', { factId: fact.id, version: fact.version, key: fact.key,
    value: { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false }, note: '更正真实升级结果', operationId: 'penalty-physical-correction-01' });
  assert.equal(score(f).penaltyScore, 0);
  assert.equal(stored(f.raw()).live.ruleProjection.executionPenalties.some(row => row.active), false);
  const corrected = stored(f.raw()).facts.entries.find(row => row.id === 'upgrade-B');
  f.act('revise_rule_fact', { factId: corrected.id, version: corrected.version, key: corrected.key,
    value: { upgraded: true, fromTier: 2, toTier: 3, explicitEvent: true }, note: '新证据再次核实真实升级',
    operationId: 'penalty-new-physical-observation-01' });
  assert.equal(score(f).penaltyScore, -3);
  const active = stored(f.raw()).live.ruleProjection.executionPenalties.find(row => row.active);
  assert.notEqual(active.id, candidate.id);
});
