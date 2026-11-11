import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import panda from '#server/engine/rules/animals/panda.mjs';
import { runPipeline, SETTLEMENT_PARAMS } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure adapter inputs establish arithmetic. Explicit resolutions below represent
// detached human decisions at that boundary; public adjudication is tested separately.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const order = ['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(panda);
const rulesFor = (opponents = []) => scoringRuleSet(panda, { opponents, facts: ruleSet.facts });
const native = () => scenario({ id: 'panda-score' }).players(roster).pick('A', 'panda').rankings(order);
const borrowed = (terminal = 9, matchRound = 1, deaths = {}) => {
  const builder = scenario({ id: 'panda-god', matchRound }).players(roster).god('panda', { bind: 'A' }).rankings(order)
    .fact('game.terminal', { kind: 'rules' }, terminal, { id: 'terminal' });
  for (const playerId of roster.filter(id => id !== order[0])) builder.fact('eliminationRound', { playerId }, deaths[playerId] ?? terminal,
    { id: `death:${playerId}` });
  return builder;
};
const copy = () => native().pick('D', 'parrot').copy('D', 'A', { id: 'panda-grant', status: 'approved' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const delta = (result, id, origin = null) => result.effects.filter(row => row.recipient === id
  && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'panda', baseline: () => terminalForMatrix(native()).fact('eliminationRound', { playerId: 'E' }, 12, { id: 'matrix:death:E' }),
  recipient: 'E', deltas: [panda.params.reward], others: { A: [0], B: [-1], C: [-1], D: [-1], F: [1], G: [1], H: [1] } });
const rulingInput = (builder, ruling) => {
  const input = builder.build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  return { ...input, scoreInputs: { ...input.scoreInputs, resolutions: [{ kind: 'pandaRuling', instanceId,
    useId: null, state: 'known', overrides: [], simultaneousPlayerIds: [],
    refs: [{ kind: 'panda.ruling', identity: { recordId: 'panda-ruling' }, key: { instanceId }, source: 'human', visibility: 'judge' }],
    ...ruling }] } };
};

describeAnimal(panda, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: -1 }, E: { skillScore: 1 } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'eliminationRound', baseline: () => borrowed() },
    { kind: 'game.terminal', baseline: () => borrowed() }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copy,
      expected: { state: 'ready', results: { A: { skillScore: 1 }, B: { skillScore: -2 }, D: { skillScore: -1 }, E: { skillScore: 2 } } } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => assert.equal(delta(result, 'E'), 0) },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => {
      assert.equal(delta(result, 'E'), panda.params.reward);
      assert.equal(result.effects.find(row => row.recipient === 'B').round, 9);
      assert.equal(result.settlement.trace.find(row => row.playerId === 'B').effectRound, SETTLEMENT_PARAMS.untimedLegacyRound);
    } },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(delta(result, 'E'), panda.params.reward) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => native().pick('B', 'mouse').declare('B', { targetId: 'E' }, { id: 'private-other' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copy, recordId: 'panda-grant',
    expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: -1 }, E: { skillScore: 1 } } } },
  { baseline: () => borrowed(), recordId: 'death:E', expected: result => {
    assert.equal(result.settlement.state, 'blocked');
    assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === 'E'));
  } }],
});

test('panda 图鉴: same actual death round without a human simultaneous ruling → placement order determines both scores', () => {
  const builder = native().fact('eliminationRound', { playerId: 'A' }, 10)
    .fact('eliminationRound', { playerId: 'E' }, 10).fact('eliminationRound', { playerId: 'D' }, 10);
  const result = evaluate(builder);
  assert.equal(delta(result, 'D'), panda.params.penalty); assert.equal(delta(result, 'E'), panda.params.reward);
});

test('panda 图鉴: explicit simultaneous and override decisions → only named participants change', () => {
  const builder = native(), result = runPipeline(rulingInput(builder,
    { simultaneousPlayerIds: ['D', 'E'], overrides: [{ playerId: 'D', delta: panda.params.reward }] }));
  assert.equal(delta(result, 'D'), panda.params.reward); assert.equal(delta(result, 'E'), 0);
  assert.equal(delta(result, 'B'), panda.params.penalty); assert.equal(delta(result, 'F'), panda.params.reward);
  assert.equal(result.effects.find(row => row.recipient === 'E').kind, 'note');
});

test('panda 图鉴: empty human ruling after a previous decision → normal placement scoring resumes', () => {
  const builder = native(), result = runPipeline(rulingInput(builder, { overrides: [], simultaneousPlayerIds: [] }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
  assert.equal(delta(result, 'E'), panda.params.reward);
});

test('panda 图鉴: withdrawn ruling → old override is audit only and cannot modify default placement', () => {
  const result = runPipeline(rulingInput(native(), { state: 'unknown', withdrawn: true,
    overrides: [{ playerId: 'D', delta: panda.params.reward }] }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
});

test('panda 图鉴: stale optional ruling → default placement remains available without a ruling need', () => {
  const result = runPipeline(rulingInput(native(), { state: 'unknown', reason: 'stale_scope',
    overrides: [{ playerId: 'D', delta: panda.params.reward }] }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
  assert.deepEqual(result.needs, []);
});

test('panda 图鉴: active conflicting ruling → preserve conflict instead of choosing an override', () => {
  const result = runPipeline(rulingInput(native(), { state: 'conflict', reason: 'independent_rulings' }));
  assert.equal(result.settlement.state, 'blocked');
  assert.ok(result.needs.some(row => row.query.kind === 'panda.ruling' && row.state === 'conflict'));
});

test('panda 图鉴: champion subject → only its own fixed winner reward and lower-ranked participants gain', () => {
  const builder = scenario().players(roster).pick('A', 'panda').rankings(roster), result = evaluate(builder);
  assert.equal(delta(result, 'A'), panda.params.reward);
  assert.equal(result.effects.every(row => row.delta === panda.params.reward), true);
});

test('panda 图鉴: a judge ruling attempts to overwrite the subject → reject the invalid input', () => {
  assert.throws(() => runPipeline(rulingInput(native(), { overrides: [{ playerId: 'A', delta: panda.params.penalty }] })), TypeError);
});

test('panda 图鉴: native score without death timings → complete result needs no unrelated per-player facts', () => {
  const result = evaluate(native());
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
  assert.equal(result.effects.every(row => row.round === null), true);
});

test('panda 图鉴: explicit early death after a borrowed entry snapshot → pre-window recipient receives only an inactive note', () => {
  const result = evaluate(borrowed(9, 1, { F: 8 }));
  assert.equal(delta(result, 'F'), 0); assert.equal(result.effects.find(row => row.recipient === 'F').kind, 'note');
});

test('panda 图鉴: public adjudicate and clear → adapter supplies current rulings without changing the native identity', () => {
  const game = publicCombatGame({ picks: { 0: 'panda' } }); game.start(); game.rankings();
  // A passive grant has no skills[] row; the adjudication names the projected instance.
  const grant = Object.values(game.room().current.ruleProjection?.executionStates ?? {}).find(row => row.animalKey === 'panda');
  const before = grant.useId;
  game.action(game.judge, 'adjudicate_panda', { instanceId: before,
    payload: { simultaneousPlayerIds: [game.ids[3]], overrides: [{ playerId: game.ids[2], delta: -panda.params.reward }] } });
  const adjusted = deriveScores(ruleSet, game.room());
  const nativeEffects = adjusted.effects.filter(row => row.source.animalKey === 'panda' && row.source.origin === 'native');
  assert.equal(nativeEffects.find(row => row.recipient === game.ids[2]).delta, panda.params.penalty);
  assert.equal(nativeEffects.find(row => row.recipient === game.ids[3]).delta, 0);
  game.action(game.judge, 'adjudicate_panda', { instanceId: before, payload: { simultaneousPlayerIds: [], overrides: [] } });
  const cleared = deriveScores(ruleSet, game.room()).effects.filter(row => row.source.animalKey === 'panda');
  assert.equal(cleared.find(row => row.recipient === game.ids[2]).delta, panda.params.reward);
  assert.equal(cleared.find(row => row.recipient === game.ids[3]).delta, panda.params.reward);
  assert.equal(cleared.every(row => row.source.useId === null && row.source.legacyRequestId === null
    && row.source.instanceId === grant.instanceId), true);
});

// The winner is never eliminated, so its placement is timed at the game end. A reflection that
// only covers the winner from round 9 (first-game God skunk) must not leave that time undecidable.
test('panda 图鉴: winner under a God reflection from round 9 → placement timed at the game end, no interceptor-time need', () => {
  const builder = scenario({ id: 'panda-winner-reflection', matchRound: 1 }).players(roster).pick('A', 'panda').rankings(order)
    .god('skunk', { bind: 'C' }).declare('god', { targetId: order[0] }, { id: 'skunk-god', status: 'approved' })
    .fact('game.terminal', { kind: 'rules' }, 12, { id: 'terminal' });
  for (const playerId of order.slice(1)) builder.fact('eliminationRound', { playerId }, 12, { id: `death:${playerId}` });
  const result = runPipeline(builder.build(rulesFor([skunk])));
  assert.deepEqual(result.needs.filter(row => row.reason === 'interceptor_time_unknown'), []);
  const winner = result.effects.find(row => row.recipient === order[0] && row.source.animalKey === 'panda' && row.key.includes(':placement:'));
  assert.equal(winner?.round, 12);
});

// 原公共来源表的三种来源，保留复制叠加分支和每个实际接收者的分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score panda/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('panda', source, { ruleSet });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore,
      source === 'copy' ? 6 : 5, `panda/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, source === 'copy' ? 7 : 6);
    assert.equal(result.settlement.results.find(row => row.playerId === 'H').finalScore, source === 'copy' ? 3 : 2);
  });
}
