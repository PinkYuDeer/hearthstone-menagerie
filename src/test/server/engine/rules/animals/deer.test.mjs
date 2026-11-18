import { stored } from '#test/server/support/room-builder.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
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
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Production fact/declaration handlers on an explicit scoring fixture, not a public room lifecycle.
// Deliberately malformed and private records remain separate reader/kernel contracts below.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(deer);
const declarationRules = scoringRuleSet(deer, { opponents: [parrot] });
const rulesFor = (opponents = []) => scoringRuleSet(deer, { opponents, facts: ruleSet.facts });
const setup = (matchRound = 2, order = ['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H']) =>
  scenario({ id: 'deer-score', matchRound, ruleSet: declarationRules }).players(roster).rankings(order);
const base = (matchRound, order) => setup(matchRound, order).pick('A', 'deer');
const native = () => base().request('A', { targetId: 'B' }, { id: 'link', stage: 'pre' });
const god = (terminal, matchRound = 1) => setup(matchRound).god('deer', { bind: 'C' })
  .request('god', { targetId: 'B' }, { id: 'god-link', stage: 'pre' })
  .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
const scoreFor = (result, playerId, origin) => result.effects.filter(row => row.source.animalKey === 'deer'
  && row.recipient === playerId && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'deer', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: [4] });

describeAnimal(deer, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 4 }, B: { skillScore: 0 } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => god(9) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot')
      .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
      .request('D', { mode: 'use', targetId: 'B' }, { id: 'copied-link', stage: 'pre' }),
    expected: { state: 'ready', results: { A: { skillScore: 4 }, D: { skillScore: 3 } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 0) },
    god9: { status: 'enabled', baseline: () => god(9), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 2) },
    godLater: { status: 'enabled', baseline: () => god(3, 2), expected: result => assert.equal(scoreFor(result, 'C', 'symbiosis'), 2) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { targetId: 'B' }, { id: 'private-link' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ recordId: 'link', expected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
});

test('deer 联动: skill subject reaches disabled rank → target rank never grants a copied bonus', () => {
  const builder = base(2, ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A'])
    .request('A', { targetId: 'B' }, { id: 'last-link', stage: 'pre' });
  const result = runPipeline(builder.build(ruleSet));
  assert.equal(scoreFor(result, 'A'), 0);
  assert.equal(result.effects.find(row => row.source.animalKey === 'deer').kind, 'note');
  assert.equal(builder.build(ruleSet).facts.get('placement.final', { playerId: 'A' }).value, 8);
});

test('deer 联动: fractional placement table and immutable base → full precision difference survives', () => {
  const scores = [9.75, 7.1, 6.3, 5.125, 4, 3, 2, 1];
  const builder = scenario({ baseScores: scores, ruleSet: declarationRules }).players(roster).pick('A', 'deer')
    .rankings(['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H'])
    .request('A', { targetId: 'B' }, { id: 'fractional-link', stage: 'pre' });
  const result = runPipeline(builder.build(ruleSet));
  assert.equal(scoreFor(result, 'A'), scores[0] - scores[3]);
  assert.deepEqual(stored(builder.persisted()).baseScores, scores);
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
    .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
    .request('D', { mode: 'use', targetId: 'B' }, { id: 'copy-link', stage: 'pre' });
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

test('deer 联动: authored self target lacks a prebinding God provenance → invalid native and already-bound uses reject', () => {
  assert.throws(() => base().request('A', { targetId: 'A' }, { id: 'self-link', stage: 'pre' }), { status: 400 });
  assert.throws(() => setup(1).god('deer', { bind: 'C' })
    .request('god', { targetId: 'C' }, { id: 'self-god-link', stage: 'pre' }), { status: 400 });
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

// 成就最低层：手工构造已冻结结算DTO，只读已保存分/明细，不驱动或重算比赛。
test('deer归档成就：原2/3分成功采用7/9分才授予，免疫/末位/关联不符不授予', () => {
  const declaration = submittedUse({ id: 'archive-deer', playerId: 'A', animalKey: 'deer', payload: { targetId: 'B' } });
  const instance = { instanceId: 'native-deer', subject: 'A', origin: 'native' };
  const target = { playerId: 'B', baseScore: 9 };
  const entry = { requestId: declaration.id, animalKey: 'deer', playerId: 'A', sourceId: 'A',
    delta: 7, label: '小鹿·联动：采用 B 的初始名次积分' };
  const result = { playerId: 'A', rank: 7, baseScore: 2, trace: [entry] };
  const context = { round: { confirmedAt: '2026-11-13T00:00:00.000Z' }, results: new Map([['B', target]]),
    declaration, instance, review: { id: declaration.id, status: 'approved' }, result, data: declaration.payload, ownerName: 'ArchiveDeer',
    helpers: { positive: value => typeof value === 'number' && Number.isFinite(value) && value > 0 } };
  const before = structuredClone(context.result);
  assert.deepEqual(deer.achievements.forUse(context), [{ name: 'ArchiveDeer', id: 'deer_spirit_guardian' }]);
  for (const change of [{ rank: 8 }, { baseScore: 4 }, { trace: [{ ...entry, immune: true }] },
    { trace: [{ ...entry, requestId: 'another-use' }] }]) {
    assert.deepEqual(deer.achievements.forUse({ ...context, result: { ...result, ...change } }), []);
  }
  assert.deepEqual(context.result, before);
});
