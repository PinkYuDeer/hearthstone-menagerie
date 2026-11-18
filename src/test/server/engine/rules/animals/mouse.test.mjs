import { stored, withStored } from '#test/server/support/room-builder.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTLEMENT_COMMANDS } from '#server/engine/room/commands/settlement.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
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
const order = ['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(mouse);
const declarationRules = scoringRuleSet(mouse, { opponents: [parrot] });
const RULE_SET = ruleSet;
const rulesFor = (opponents = []) => scoringRuleSet(mouse, { opponents, facts: ruleSet.facts });
const setup = (matchRound = 2, rankings = order) =>
  scenario({ id: 'mouse-score', matchRound, ruleSet: declarationRules }).players(roster).rankings(rankings);
const base = (matchRound, rankings) => setup(matchRound, rankings).pick('A', 'mouse');
const native = () => base().request('A', { targetId: 'E' }, { id: 'swap', stage: 'pre' });
const copy = () => native().pick('D', 'parrot').request('D', { mode: 'copy', targetId: 'A' }, { id: 'grant', stage: 'pre' })
  .request('D', { mode: 'use', targetId: 'E' }, { id: 'copy-swap', stage: 'pre' });
const borrowed = (terminal = 9, matchRound = 1) => setup(matchRound).god('mouse', { bind: 'C' })
  .request('god', { targetId: 'E' }, { id: 'god-swap', stage: 'pre' })
  .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const sourceEffects = (result, useId) => result.effects.filter(row => row.source.useId === useId);
const delta = (result, id) => result.effects.filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'mouse', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: [-1], others: { E: [1] } });

describeAnimal(mouse, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: -1 }, E: { skillScore: 1 } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => borrowed() }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copy,
      expected: { state: 'ready', results: { A: { skillScore: -1 }, D: { skillScore: -2 }, E: { skillScore: 1 } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => assert.equal(delta(result, 'C'), 0) },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => assert.equal(delta(result, 'C'), -3) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(delta(result, 'C'), -3) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { targetId: 'E' }, { id: 'private-swap' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copy, recordId: 'grant',
    expected: { state: 'ready', results: { A: { skillScore: -1 }, D: { skillScore: 0 }, E: { skillScore: 1 } } } },
  { opponents: [parrot], baseline: copy, recordId: 'swap', expected: { state: 'ready',
    results: { A: { skillScore: 0 }, D: { skillScore: -2 }, E: { skillScore: 2 } } } }],
});

for (const [title, rankings, targetId] of [
  ['champion target', order, 'B'],
  ['subject at disabled rank', [...order.filter(id => id !== 'A'), 'A'], 'E'],
]) test(`mouse 图鉴: ${title} → both sides retain their initial placement scores`, () => {
  const result = evaluate(base(2, rankings).request('A', { targetId }, { id: 'zero-swap', stage: 'pre' }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), 0); assert.equal(delta(result, targetId), 0);
  assert.equal(sourceEffects(result, 'zero-swap').every(row => row.kind === 'note'), true);
});

test('mouse 图鉴: native rejected → copied swap retains its complete target-side effect', () => {
  const builder = base().request('A', { targetId: 'E' }, { id: 'unused-native', stage: 'pre' }).withdraw('unused-native')
    .pick('D', 'parrot').request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
    .request('D', { mode: 'use', targetId: 'E' }, { id: 'copied', stage: 'pre' });
  const result = evaluate(builder, [parrot]);
  assert.equal(delta(result, 'D'), -2); assert.equal(delta(result, 'E'), 2);
});

test('mouse 图鉴: target at disabled rank → valid source and target still exchange initial scores', () => {
  const result = evaluate(base().request('A', { targetId: 'H' }, { id: 'last-target', stage: 'pre' }));
  assert.equal(delta(result, 'A'), -4); assert.equal(delta(result, 'H'), 4);
});

test('mouse 图鉴: copied disabled source → valid native target priority survives', () => {
  const rankings = [...order.filter(id => id !== 'D'), 'D'];
  const builder = base(2, rankings).request('A', { targetId: 'E' }, { id: 'native', stage: 'pre' })
    .pick('D', 'parrot').request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
    .request('D', { mode: 'use', targetId: 'E' }, { id: 'copied', stage: 'pre' });
  const result = evaluate(builder, [parrot]);
  assert.equal(sourceEffects(result, 'copied').every(row => row.delta === 0), true);
  assert.equal(sourceEffects(result, 'native').find(row => row.recipient === 'E').delta, 1);
});

test('mouse 图鉴: God parrot copies the same native target → only the native target-side swap applies', () => {
  const builder = native().god('parrot', { bind: 'D' }).request('god', { mode: 'copy', targetId: 'A' }, { id: 'god-grant', stage: 'pre' })
    .request('god', { mode: 'use', targetId: 'E' }, { id: 'god-copied', stage: 'pre' });
  const result = evaluate(builder, [parrot]), effects = sourceEffects(result, 'god-copied');
  assert.equal(effects.find(row => row.recipient === 'D').delta, -2);
  assert.equal(effects.find(row => row.recipient === 'E').delta, 0);
  assert.equal(effects.every(row => row.source.origin === 'symbiosis' && row.source.grantUseId === 'god-grant'), true);
});

test('mouse 图鉴: fractional custom placement scores → exchange retains full precision and adjustments stay independent', () => {
  const scores = [9.75, 7.1, 6.3, 5.125, 4.2, 3, 2, 1];
  const builder = scenario({ baseScores: scores, ruleSet: declarationRules })
    .players(roster).pick('A', 'mouse').rankings(order)
    .request('A', { targetId: 'E' }, { id: 'fractional', stage: 'pre' });
  const source = builder.productRoom();
  const room = withStored(source, { phase: 'settlement' });
  const command = SETTLEMENT_COMMANDS.find(row => row.type === 'adjust');
  const payload = { playerId: 'A', value: 2, note: 'judge-adjustment' };
  command.validate(room, payload);
  stored(builder.input).decisions.scoreAdjustments = command.write(room, payload).patch['current.records.decisions.scoreAdjustments'];
  const result = evaluate(builder), own = result.settlement.results.find(row => row.playerId === 'A');
  assert.equal(own.skillScore, scores[4] - scores[3]); assert.equal(own.finalScore, scores[4] + 2);
  assert.deepEqual(stored(builder.persisted()).baseScores, scores);
});

test('mouse 图鉴: production record adapter → authored native and copy arithmetic is preserved', () => {
  const builder = copy(), result = deriveScores(rulesFor([parrot]), builder.productRoom());
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'A'), -1);
  assert.equal(delta(result, 'D'), -2); assert.equal(delta(result, 'E'), 1);
  const registered = deriveScores(RULE_SET, native().productRoom());
  assert.equal(registered.settlement.state, 'ready');
  assert.equal(delta(registered, 'A'), -1); assert.equal(delta(registered, 'E'), 1);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score mouse/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('mouse', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetId: 'D' }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:mouse', stage: 'pre' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `mouse/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, 5);
  });
}
