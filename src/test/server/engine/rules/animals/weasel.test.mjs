import { stored } from '#test/server/support/room-builder.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import weasel from '#server/engine/rules/animals/weasel.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Production fact/declaration handlers on an explicit scoring fixture, not a public room lifecycle.
// Deliberately malformed and private records remain separate reader/kernel contracts below.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(weasel);
const declarationRules = scoringRuleSet(weasel, { opponents: [parrot] });
const setup = (matchRound = 2) =>
  scenario({ id: 'weasel-score', matchRound, ruleSet: declarationRules }).players(roster).rankings(roster);
const base = matchRound => setup(matchRound).pick('A', 'weasel');
const native = () => base().request('A', { targetId: 'B' }, { id: 'steal', stage: 'post' });
const god = (terminal, matchRound = 1) => setup(matchRound).god('weasel', { bind: 'C' })
  .request('god', { targetId: 'B' }, { id: 'god-steal', stage: 'post' })
  .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
const amount = weasel.params.amount;
const byOrigin = (result, origin) => result.effects.filter(row => row.source.animalKey === 'weasel' && row.source.origin === origin);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'weasel', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: [weasel.params.amount], others: { B: [-weasel.params.amount] } });

describeAnimal(weasel, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: amount }, B: { skillScore: -amount } } },
  dependencies: [{ kind: 'game.terminal', baseline: () => god(9) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot')
      .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
      .request('D', { mode: 'use', targetId: 'C' }, { id: 'copied-steal', stage: 'post' }),
    expected: { state: 'ready', results: { A: { skillScore: amount }, B: { skillScore: -amount },
      C: { skillScore: -amount }, D: { skillScore: amount } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: result => assert.ok(byOrigin(result, 'symbiosis').every(row => row.delta === 0)) },
    god9: { status: 'enabled', baseline: () => god(9), expected: result => assert.deepEqual(byOrigin(result, 'symbiosis').map(row => row.delta).sort(), [-amount, amount]) },
    godLater: { status: 'enabled', baseline: () => god(3, 2), expected: result => assert.deepEqual(byOrigin(result, 'symbiosis').map(row => row.delta).sort(), [-amount, amount]) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { targetId: 'B' }, { id: 'private-steal' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ recordId: 'steal', expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: 0 } } } }],
});

test('weasel 窃取: native and copied declarations → paired full precision transfer conserves total', () => {
  const precise = defineAnimal({ ...weasel, params: { amount: 0.125 } });
  const definitions = createRuleSet([precise, parrot], { facts: FACT_DEFINITIONS });
  const result = runPipeline(native().build(definitions));
  assert.equal(result.effects.find(row => row.recipient === 'A').delta, precise.params.amount);
  assert.equal(result.effects.find(row => row.recipient === 'B').delta, -precise.params.amount);
  assert.equal(result.effects.reduce((sum, row) => sum + row.delta, 0), 0);
});

test('weasel 窃取: whole-game terminal unknown → no unrelated gate; delayed terminal unknown → no one-sided transfer', () => {
  const result = runPipeline(native().build(ruleSet));
  assert.equal(result.settlement.state, 'ready');
  assert.ok(result.effects.every(row => row.round === null));
  const missing = runPipeline(god(9).withoutFacts('game.terminal').build(ruleSet));
  assert.ok(missing.needs.some(row => row.query.kind === 'game.terminal'));
  assert.equal(byOrigin(missing, 'symbiosis').length, 0);
});

test('weasel 窃取: declaration metadata → postgame schema and previous-game target rule stay outside score emission', () => {
  assert.deepEqual(weasel.declare.stages, ['post']);
  assert.deepEqual(weasel.declare.schema.required, ['targetId']);
  assert.equal(weasel.declare.targets.allowSelf, false);
  // Stage 03 standardizes this policy; kernel declaration tests exercise the
  // same-owner, immediately previous-game target restriction through the API.
  assert.deepEqual(weasel.declare.crossGame, { noRepeatTarget: true });
});

test('weasel 窃取: authored self target → native and God postgame uses reject', () => {
  assert.throws(() => base().request('A', { targetId: 'A' }, { id: 'self-steal', stage: 'post' }), { status: 400 });
  assert.throws(() => setup(1).god('weasel', { bind: 'C' })
    .request('god', { targetId: 'C' }, { id: 'self-god-steal', stage: 'post' }), { status: 400 });
});

test('weasel 窃取: current persisted use and target withdrawal → deriveScores recomputes without rewriting history', () => {
  const builder = native(), before = builder.productRoom();
  const original = deriveScores(ruleSet, before);
  assert.equal(original.effects.find(row => row.recipient === 'A').delta, amount);
  builder.withdraw('steal');
  const corrected = deriveScores(ruleSet, builder.productRoom());
  assert.equal(corrected.effects.length, 0);
  assert.equal(stored(before).decisions.declarationReviews[0].status, 'approved');
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score weasel/${source}: validated declarations and facts → settlement`, () => {
    const rules = scoringRuleSet(weasel, { opponents: source === 'copy' ? [parrot] : [] });
    const s = sourceScoreFixture('weasel', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetId: 'D' }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:weasel', stage: 'post' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 6, `weasel/${source} final score`);
  });
}
