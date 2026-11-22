import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, runPipeline, bindExecutionPenalty, reviewExecutionPenalty,
  assessExecutionPenalties, derive } from '#server/engine/rules/index.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Production declaration/fact handlers author inputs; penalty-generation checks remain pure.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const initial = () => scenario({ matchRound: 2, ruleSet: productionRuleSet() }).players(ids).pick('A', 'cat').pick('B', 'skunk')
  .pick('C', 'turtle').rankings(ids).record('game.terminal', { kind: 'rules' }, { gameRound: 12 })
  .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
const penalty = () => ({ id: 'penalty:D', playerId: 'D', gameRound: 2,
  requirement: 'do_not_upgrade_tavern', delta: -3, active: true, sourceRequestIds: ['use:A'] });
const run = (builder, penalties = [], recordedObligations = {}, penaltyReviews = []) => {
  const room = resolvedObservationRoom(builder.productRoom(), builder.observationRepository);
  const input = derive(productionRuleSet(), room);
  return runPipeline({ ruleSet: productionRuleSet(), ...input,
    records: { ...input.records, decisions: { ...input.records.decisions, executionPenaltyReviews: penaltyReviews } },
    observations: { ...input.observations, penalties }, recordedObligations });
};
const row = result => result.settlement.preview.find(row => row.playerId === 'D');
function legacyWithdrawn(builder, penalties, recordedObligations, penaltyReviews = []) {
  // During-play declarations cannot be withdrawn through withdraw_skill. This is
  // explicit old-storage corruption for the reader/retirement guard, not a command.
  const room = structuredClone(builder.productRoom());
  stored(room).declarations.uses.find(use => use.id === 'use:A').withdrawal = { active: true, at: 'old-storage' };
  stored(room).decisions.declarationReviews.find(use => use.id === 'use:A').status = 'rejected';
  const input = derive(productionRuleSet(), room);
  return runPipeline({ ruleSet: productionRuleSet(), ...input,
    records: { ...input.records, decisions: { ...input.records.decisions, executionPenaltyReviews: penaltyReviews } },
    observations: { ...input.observations, penalties }, recordedObligations });
}

test('checklist4.4: bound current execution penalty → after sharing, separate from animal skill score', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, productionRuleSet().constraints);
  const result = run(s, [bound], first.obligationState);
  assert.equal(row(result).penaltyScore, penalty().delta);
  assert.equal(row(result).skillScore, row(first).skillScore);
  assert.equal(row(result).finalScore, row(first).finalScore + penalty().delta);
  assert.ok(bound.obligationBindings.length); assert.deepEqual(first.penalties, []);
});

test('checklist4.4: reflected instruction supersedes source → old active penalty is suppressed despite old reviewedAt', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty({ ...penalty(), reviewedAt: 'old-review' }, first.obligationState, productionRuleSet().constraints);
  const reflected = s.clone().request('B', { targetId: 'D' }, { stage: 'pre' });
  const changed = run(reflected, [bound], first.obligationState);
  assert.equal(row(changed).penaltyScore, 0);
  assert.equal(changed.penalties[0].suppression, 'source_obligation_changed');
  assert.equal(bound.active, true);
  assert.throws(() => bindExecutionPenalty(penalty(), changed.obligationState, productionRuleSet().constraints), RangeError);
});

test('checklist4.4: old withdrawn source then original content → retired generation never revives its penalty', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, productionRuleSet().constraints);
  const withdrawn = legacyWithdrawn(s, [bound], first.obligationState);
  assert.equal(row(withdrawn).penaltyScore, 0);
  const restored = run(s, [bound], withdrawn.obligationState);
  assert.equal(row(restored).penaltyScore, 0);
  const binding = bound.obligationBindings[0], current = restored.obligationState[binding.key];
  assert.equal(current.digest, binding.digest); assert.ok(current.generation > binding.generation);
});

test('checklist4.4: judge explicitly reviews current retired source → penalty retained only for that reviewed state', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, productionRuleSet().constraints);
  const reflected = s.clone().request('B', { targetId: 'D' }, { stage: 'pre' });
  const changed = run(reflected, [bound], first.obligationState);
  const review = { id: 'review', at: 'review-time', actorRole: 'judge', active: true, note: 'confirmed violation' };
  const reviewed = reviewExecutionPenalty(bound, changed.obligationState, review);
  assert.deepEqual(reviewExecutionPenalty(bound, changed.obligationState, review, reviewed), reviewed);
  assert.equal(row(run(reflected, [bound], changed.obligationState, [reviewed])).penaltyScore, penalty().delta);
  const further = legacyWithdrawn(s, [bound], changed.obligationState, [reviewed]);
  assert.equal(row(further).penaltyScore, 0);
  assert.throws(() => reviewExecutionPenalty(bound, further.obligationState, review, reviewed), /replay conflicts/);
  assert.throws(() => reviewExecutionPenalty(bound, changed.obligationState, { ...review, actorRole: 'player' }), TypeError);
});

test('checklist4.4: unbound legacy record → explicit shadow compatibility only; wrong requirement or amount → rejected', () => {
  const record = penalty();
  assert.equal(assessExecutionPenalties([record], {}, productionRuleSet().constraints)[0].active, false);
  assert.equal(assessExecutionPenalties([record], {}, productionRuleSet().constraints, { allowUnbound: true })[0].active, true);
  for (const invalid of [{ ...record, delta: -1 }, { ...record, requirement: 'absent' }])
    assert.equal(assessExecutionPenalties([invalid], {}, productionRuleSet().constraints, { allowUnbound: true })[0].active, false);
});

test('fox checklist4.4: redirect changes audience key → retirement review expires for an old withdrawn source', () => {
  const s = scenario({ matchRound: 2, ruleSet: productionRuleSet() }).players(ids).pick('A', 'fox').pick('B', 'skunk').rankings(ids)
    .record('game.terminal', { kind: 'rules' }, { gameRound: 12 })
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false });
  const first = run(s), record = { ...penalty(), requirement: 'maximum_six_minions' };
  const bound = bindExecutionPenalty(record, first.obligationState, productionRuleSet().constraints);
  const reflected = s.clone().request('B', { targetId: 'D' }, { stage: 'pre' });
  const redirected = run(reflected, [bound], first.obligationState);
  const reviewed = reviewExecutionPenalty(bound, redirected.obligationState,
    { id: 'redirect-review', at: 'review-time', actorRole: 'judge', active: true, note: 'retained after redirect' });
  assert.equal(row(run(reflected, [bound], redirected.obligationState, [reviewed])).penaltyScore, record.delta);
  const withdrawn = legacyWithdrawn(reflected, [bound], redirected.obligationState, [reviewed]);
  assert.equal(row(withdrawn).penaltyScore, 0);
});
