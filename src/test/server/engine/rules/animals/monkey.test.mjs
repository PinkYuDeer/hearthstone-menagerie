import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import monkey from '#server/engine/rules/animals/monkey.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Production fact/declaration handlers on an explicit scoring fixture, not a public room lifecycle.
// Deliberately malformed and private records remain separate reader/kernel contracts below.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const predictions = roster.map((playerId, index) => ({ playerId, rank: index + 1 }));
const ruleSet = scoringRuleSet(monkey);
const declarationRules = scoringRuleSet(monkey, { opponents: [parrot] });
const setup = (matchRound = 2) =>
  scenario({ id: 'monkey-score', matchRound, ruleSet: declarationRules }).players(roster).rankings(roster);
const base = matchRound => setup(matchRound).pick('A', 'monkey');
const native = () => base().request('A', { predictions }, { id: 'predict', stage: 'pre' });
const god = (terminal, matchRound = 1) => setup(matchRound).god('monkey', { bind: 'C' })
  .request('god', { predictions }, { id: 'god-predict', stage: 'pre' })
  .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
const fullReward = monkey.params.predictionCount * monkey.params.hitReward;
const byOrigin = (result, origin) => result.effects.filter(row => row.source.animalKey === 'monkey' && row.source.origin === origin);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'monkey', baseline: () => terminalForMatrix(native()),
  recipient: 'A', deltas: Array(monkey.params.predictionCount).fill(monkey.params.hitReward) });

describeAnimal(monkey, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: fullReward } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'game.terminal', baseline: () => god(9) }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot')
      .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy:D', stage: 'pre' })
      .request('D', { mode: 'use', predictions }, { id: 'copy-predict', stage: 'pre' }),
    expected: { state: 'ready', results: { A: { skillScore: fullReward }, D: { skillScore: fullReward } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: result => assert.ok(byOrigin(result, 'symbiosis').every(row => row.delta === 0)) },
    god9: { status: 'enabled', baseline: () => god(9), expected: result => assert.equal(byOrigin(result, 'symbiosis').reduce((sum, row) => sum + row.delta, 0), fullReward) },
    godLater: { status: 'enabled', baseline: () => god(3, 2), expected: result => assert.equal(byOrigin(result, 'symbiosis').reduce((sum, row) => sum + row.delta, 0), fullReward) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().declare('A', { predictions }, { id: 'private-predict' }),
    forbiddenPaths: ['registrations.*.values.payload.predictions'] }],
  withdrawal: [{ recordId: 'predict', expected: { state: 'ready', results: { A: { skillScore: 0 } } } }],
});

test('monkey 火眼金睛 D3: missing duplicated foreign or legacy predictions → invalid authored declaration never guesses a result', () => {
  for (const payload of [{ winnerId: 'A', lastId: 'H' }, { predictions: predictions.slice(1) },
    { predictions: predictions.map(row => ({ ...row, rank: 1 })) },
    { predictions: predictions.map((row, index) => index === 0 ? { ...row, playerId: 'foreign' } : row) }]) {
    assert.throws(() => monkey.declare.validate(payload, { players: roster.map(id => ({ id })), params: monkey.params }), TypeError);
    assert.throws(() => base().request('A', payload, { id: 'invalid', stage: 'pre' }), { status: 400 });
  }
});

test('monkey 火眼金睛: zero correct ranks → eight identified zero effects, not missing evidence', () => {
  const guesses = predictions.map(row => ({ ...row, rank: row.rank % monkey.params.predictionCount + 1 }));
  const result = runPipeline(base().request('A', { predictions: guesses }, { id: 'missed', stage: 'pre' }).build(ruleSet));
  assert.equal(result.needs.length, 0);
  assert.equal(result.effects.length, monkey.params.predictionCount);
  assert.ok(result.effects.every(row => row.kind === 'score' && row.delta === 0));
});

test('monkey 火眼金睛: correct then corrected placements → deterministic keys and recomputed exact per-hit score', () => {
  const precise = defineAnimal({ ...monkey, params: { ...monkey.params, hitReward: 0.125 } });
  const definitions = createRuleSet([precise], { facts: FACT_DEFINITIONS });
  const builder = native(), original = deriveScores(definitions, builder.productRoom());
  const updated = builder.clone().rankings(['B', 'A', ...roster.slice(2)], { operationId: 'corrected-ranks' });
  const corrected = deriveScores(definitions, updated.productRoom());
  assert.equal(original.effects.reduce((sum, row) => sum + row.delta, 0), precise.params.predictionCount * precise.params.hitReward);
  assert.equal(corrected.effects.reduce((sum, row) => sum + row.delta, 0), (precise.params.predictionCount - 2) * precise.params.hitReward);
  assert.deepEqual(corrected.effects.map(row => row.key), original.effects.map(row => row.key));
  assert.deepEqual(declarationUses(builder.persisted())[0].payload.predictions, predictions);
});

test('monkey 火眼金睛: predictions arrive in different order → effect keys and arithmetic remain stable', () => {
  const left = runPipeline(native().build(ruleSet));
  const right = runPipeline(base().request('A', { predictions: [...predictions].reverse() }, { id: 'predict', stage: 'pre' }).build(ruleSet));
  assert.deepEqual(right.effects, left.effects);
  assert.equal(left.effects[0].round, null);
});

test('monkey achievements: complete archived guesses retain hit outcomes, reject partial groups and keep original God ownership', () => {
  const results = roster.map((playerId, index) => ({ playerId, rank: index + 1, trace: [] }));
  const traces = Array.from({ length: 8 }, (_, index) => ({ animalKey: 'monkey', requestId: 'guess',
    playerId: 'A', sourceId: 'A', actorType: 'player', label: `猴子·火眼金睛：竞猜 P 为第 ${index + 1} 名，猜中 +1`, delta: -1 }));
  results[0].trace = traces;
  const round = { results, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(), picks: { A: 'monkey' } } } };
  const players = new Map([['A', { name: ' Monkey#1001 ' }]]);
  const helpers = { nameOf: value => typeof value === 'string' ? value.trim().normalize('NFC') : '',
    rawTrace: result => result.trace, traceEntryAllowed: entry => entry.actorType !== 'god' || !round.automatic,
    definition: key => key === 'carrier' ? { grants() {} } : undefined };
  const read = () => monkey.achievements.perRound({ round, players, helpers });
  assert.deepEqual(read(), [{ name: 'Monkey#1001', id: 'great_sage_monkey' }]);
  results[0].trace = traces.slice(0, 7);
  assert.deepEqual(read(), []);
  results[0].trace = traces.map(entry => ({ ...entry, actorType: 'god', ownerId: 'old-god' }));
  round.records.draft.godAnimalKey = 'monkey';
  round.godResult = { boundPlayerId: 'A', playerId: 'old-god', borrowedAnimalKey: 'monkey', judgeName: 'OldJudge#1001' };
  assert.deepEqual(read(), [{ name: 'OldJudge#1001', id: 'great_sage_monkey' }]);
  round.godResult.playerId = 'new-god';
  assert.deepEqual(read(), []);
  round.godResult.playerId = 'old-god'; round.automatic = true;
  assert.deepEqual(read(), []);
  round.automatic = false; round.records.draft.picks.A = 'carrier';
  results[0].trace = traces.map(entry => ({ ...entry, label: entry.label.replace('猜中 +1', '未猜中') }));
  assert.deepEqual(read(), [{ name: 'Monkey#1001', id: 'stone_monkey' }]);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score monkey/${source}: validated declarations and facts → settlement`, () => {
    const rules = scoringRuleSet(monkey, { opponents: source === 'copy' ? [parrot] : [] });
    const s = sourceScoreFixture('monkey', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ predictions: order.map((seat, index) => ({ playerId: ids[seat], rank: index + 1 })) }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:monkey', stage: 'pre' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 13, `monkey/${source} final score`);
  });
}
