import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline, bindExecutionPenalty, reviewExecutionPenalty,
  assessExecutionPenalties } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Kernel scenarios exercise instruction generations without production writes.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const initial = () => scenario({ matchRound: 2 }).players(ids).pick('A', 'cat').pick('B', 'skunk')
  .pick('C', 'turtle').rankings(ids).fact('game.terminal', { kind: 'rules' }, 12)
  .declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' });
const penalty = () => ({ id: 'penalty:D', playerId: 'D', gameRound: 2,
  requirement: 'do_not_upgrade_tavern', delta: -3, active: true, sourceRequestIds: ['use:A'] });
const run = (builder, penalties = [], recordedObligations = {}) => {
  const input = builder.build(RULE_SET);
  return runPipeline({ ...input, records: { ...input.records, penalties }, recordedObligations });
};
const row = result => result.settlement.preview.find(row => row.playerId === 'D');

test('checklist4.4: bound current execution penalty → after sharing, separate from animal skill score', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, RULE_SET.constraints);
  const result = run(s, [bound], first.obligationState);
  assert.equal(row(result).penaltyScore, penalty().delta);
  assert.equal(row(result).skillScore, row(first).skillScore);
  assert.equal(row(result).finalScore, row(first).finalScore + penalty().delta);
  assert.ok(bound.obligationBindings.length); assert.deepEqual(first.penalties, []);
});

test('checklist4.4: reflected instruction supersedes source → old active penalty is suppressed despite old reviewedAt', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty({ ...penalty(), reviewedAt: 'old-review' }, first.obligationState, RULE_SET.constraints);
  const reflected = s.clone().declare('B', { targetId: 'D' }, { status: 'approved' });
  const changed = run(reflected, [bound], first.obligationState);
  assert.equal(row(changed).penaltyScore, 0);
  assert.equal(changed.penalties[0].suppression, 'source_obligation_changed');
  assert.equal(bound.active, true);
  assert.throws(() => bindExecutionPenalty(penalty(), changed.obligationState, RULE_SET.constraints), RangeError);
});

test('checklist4.4: source withdraws then original content reappears → retired generation never revives its penalty', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, RULE_SET.constraints);
  const withdrawn = run(s.clone().withdraw('use:A'), [bound], first.obligationState);
  assert.equal(row(withdrawn).penaltyScore, 0);
  const restored = run(s, [bound], withdrawn.obligationState);
  assert.equal(row(restored).penaltyScore, 0);
  const binding = bound.obligationBindings[0], current = restored.obligationState[binding.key];
  assert.equal(current.digest, binding.digest); assert.ok(current.generation > binding.generation);
});

test('checklist4.4: judge explicitly reviews current retired source → penalty retained only for that reviewed state', () => {
  const s = initial(), first = run(s);
  const bound = bindExecutionPenalty(penalty(), first.obligationState, RULE_SET.constraints);
  const reflected = s.clone().declare('B', { targetId: 'D' }, { status: 'approved' });
  const changed = run(reflected, [bound], first.obligationState);
  const review = { id: 'review', at: 'review-time', actorRole: 'judge', active: true, note: 'confirmed violation' };
  const reviewed = reviewExecutionPenalty(bound, changed.obligationState, review);
  assert.deepEqual(reviewExecutionPenalty(reviewed, changed.obligationState, review), reviewed);
  assert.equal(row(run(reflected, [reviewed], changed.obligationState)).penaltyScore, penalty().delta);
  const further = run(s.clone().withdraw('use:A'), [reviewed], changed.obligationState);
  assert.equal(row(further).penaltyScore, 0);
  assert.throws(() => reviewExecutionPenalty(reviewed, further.obligationState, review), /replay conflicts/);
  assert.throws(() => reviewExecutionPenalty(bound, changed.obligationState, { ...review, actorRole: 'player' }), TypeError);
});

test('checklist4.4: unbound legacy record → explicit shadow compatibility only; wrong requirement or amount → rejected', () => {
  const record = penalty();
  assert.equal(assessExecutionPenalties([record], {}, RULE_SET.constraints)[0].active, false);
  assert.equal(assessExecutionPenalties([record], {}, RULE_SET.constraints, { allowUnbound: true })[0].active, true);
  for (const invalid of [{ ...record, delta: -1 }, { ...record, requirement: 'absent' }])
    assert.equal(assessExecutionPenalties([invalid], {}, RULE_SET.constraints, { allowUnbound: true })[0].active, false);
});

test('fox checklist4.4: redirect changes audience key → retirement review expires when the same logical source later withdraws', () => {
  const s = scenario({ matchRound: 2 }).players(ids).pick('A', 'fox').pick('B', 'skunk').rankings(ids)
    .fact('game.terminal', { kind: 'rules' }, 12)
    .declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D' });
  const first = run(s), record = { ...penalty(), requirement: 'maximum_six_minions' };
  const bound = bindExecutionPenalty(record, first.obligationState, RULE_SET.constraints);
  const reflected = s.clone().declare('B', { targetId: 'D' }, { status: 'approved' });
  const redirected = run(reflected, [bound], first.obligationState);
  const reviewed = reviewExecutionPenalty(bound, redirected.obligationState,
    { id: 'redirect-review', at: 'review-time', actorRole: 'judge', active: true, note: 'retained after redirect' });
  assert.equal(row(run(reflected, [reviewed], redirected.obligationState)).penaltyScore, record.delta);
  const withdrawn = run(reflected.clone().withdraw('use:A'), [reviewed], redirected.obligationState);
  assert.equal(row(withdrawn).penaltyScore, 0);
});
