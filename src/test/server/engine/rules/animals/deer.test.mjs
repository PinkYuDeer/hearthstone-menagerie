import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import deer from '#server/engine/rules/animals/deer.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure scoring/adapter boundary: authored facts certify arithmetic and grants,
// not public approval reachability or command permission enforcement.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(deer);
const rulesFor = (opponents = []) => scoringRuleSet(deer, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2, order = ['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H']) =>
  scenario({ id: 'deer-score', matchRound }).players(roster).pick('A', 'deer').rankings(order);
const native = () => base().declare('A', { targetId: 'B' }, { id: 'link', status: 'approved' });
const god = (terminal, matchRound = 1) => base(matchRound).god('deer', { bind: 'C' })
  .declare('god', { targetId: 'B' }, { id: 'god-link', status: 'approved' })
  .fact('game.terminal', { kind: 'rules' }, terminal, { id: 'terminal' });
const scoreFor = (result, playerId, origin) => result.effects.filter(row => row.source.animalKey === 'deer'
  && row.recipient === playerId && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'deer', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: [4] });

describeAnimal(deer, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 4 }, B: { skillScore: 0 } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => god(9) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot').copy('D', 'A', { status: 'approved' })
      .declare('D', { targetId: 'B' }, { id: 'copied-link', status: 'approved' }),
    expected: { state: 'ready', results: { A: { skillScore: 4 }, D: { skillScore: 3 } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 0) },
    god9: { status: 'enabled', baseline: () => god(9), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 2) },
    godLater: { status: 'enabled', baseline: () => god(3, 2), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 2) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { targetId: 'B' }, { id: 'private-link' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }],
  withdrawal: [{ recordId: 'link', expected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
});

test('deer 联动: skill subject reaches disabled rank → target rank never grants a copied bonus', () => {
  const builder = base(2, ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A'])
    .declare('A', { targetId: 'B' }, { id: 'last-link', status: 'approved' });
  const result = runPipeline(builder.build(ruleSet));
  assert.equal(scoreFor(result, 'A'), 0);
  assert.equal(result.effects.find(row => row.source.animalKey === 'deer').kind, 'note');
  assert.equal(builder.persisted().current.rankings.at(-1), 'A');
});

test('deer 联动: fractional placement table and immutable base → full precision difference survives', () => {
  const scores = [9.75, 7.1, 6.3, 5.125, 4, 3, 2, 1];
  const builder = scenario({ baseScores: scores }).players(roster).pick('A', 'deer')
    .rankings(['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H'])
    .declare('A', { targetId: 'B' }, { id: 'fractional-link', status: 'approved' });
  const result = runPipeline(builder.build(ruleSet));
  assert.equal(scoreFor(result, 'A'), scores[0] - scores[3]);
  assert.deepEqual(builder.persisted().baseScores, scores);
});

test('deer 联动: whole-game terminal unknown → no unrelated gate; delayed God terminal unknown → need', () => {
  const result = runPipeline(native().build(ruleSet));
  assert.equal(result.settlement.state, 'ready');
  assert.equal(result.effects[0].round, null);
  const missing = runPipeline(god(9).withoutFacts('game.terminal').build(ruleSet));
  assert.ok(missing.needs.some(row => row.query.kind === 'game.terminal'));
  assert.equal(missing.effects.some(row => row.source.origin === 'symbiosis'), false);
});

test('deer 联动: copied subject keeps its own placement → copied target cannot disable the parrot subject', () => {
  const builder = base(2, ['B', 'D', 'C', 'E', 'F', 'G', 'H', 'A']).pick('D', 'parrot')
    .copy('D', 'A', { status: 'approved' }).declare('D', { targetId: 'B' }, { id: 'copy-link', status: 'approved' });
  const result = runPipeline(builder.build(rulesFor([parrot])));
  assert.equal(scoreFor(result, 'D', 'copy'), 2);
  assert.equal(result.effects[0].source.grantUseId, 'copy:D');
});

test('deer 联动: production read adapter receives a saved declaration → deriveScores matches authored-fact arithmetic', () => {
  const builder = native(), room = builder.productRoom();
  const result = deriveScores(ruleSet, room);
  assert.equal(scoreFor(result, 'A'), 4);
  assert.equal(result.effects[0].source.useId, 'link');
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').baseScore, 5);
});

test('deer 联动: public God declaration targets the future host → bound self link remains valid with zero delta', () => {
  const game = publicCombatGame({ godAnimal: 'deer', godHost: 3 });
  const requestId = game.declare(null, { targetId: game.subject }, { god: true });
  const beforeBinding = game.room().current.skills.find(use => use.id === requestId);
  assert.equal(beforeBinding.declaredBeforeBinding, true);
  assert.equal(beforeBinding.playerId, null);
  assert.equal(beforeBinding.status, 'approved');
  game.start(); game.bind(); game.rankings([game.subject, ...game.ids.filter(id => id !== game.subject)]);
  // The record keeps the declaration unbound; the executor projection carries the
  // effective subject and effect status (table B: playerId/effectStatus are projections).
  const bound = game.room().current.ruleProjection?.executionStates?.[requestId];
  assert.equal(bound.subjectId, game.subject);
  assert.equal(bound.effectStatus, 'active');
  // The legacy calcSettlement reads the old bound playerId record; the new layer
  // keeps that field as a projection, so only the current derivation is asserted.
  const current = deriveScores(ruleSet, game.room()).effects.filter(row => row.source.useId === requestId);
  assert.equal(current.length, 1);
  assert.equal(current[0].kind, 'score');
  assert.equal(current[0].delta, 0);
  assert.equal(current[0].source.origin, 'symbiosis');
  assert.equal(current[0].recipient, game.subject);
});

test('deer 联动: authored self target lacks a prebinding God provenance → invalid native and already-bound uses reject', () => {
  const invalidNative = base().declare('A', { targetId: 'A' }, { id: 'self-link', status: 'approved' });
  const invalidGod = base(1).god('deer', { bind: 'C' })
    .declare('god', { targetId: 'C' }, { id: 'self-god-link', status: 'approved' });
  assert.throws(() => runPipeline(invalidNative.build(ruleSet)), /Invalid deer target/);
  assert.throws(() => runPipeline(invalidGod.build(ruleSet)), /Invalid deer target/);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score deer/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('deer', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetId: 'D' }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:deer', stage: 'pre' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `deer/${source} final score`);
  });
}
