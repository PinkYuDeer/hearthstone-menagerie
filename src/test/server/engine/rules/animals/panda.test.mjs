import { stored, withStored } from '#test/server/support/room-builder.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import panda from '#server/engine/rules/animals/panda.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import { runPipeline, SETTLEMENT_PARAMS } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix, terminalForMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure adapter inputs establish arithmetic. Explicit resolutions below represent
// detached human decisions at that boundary; public adjudication is tested separately.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const order = ['B', 'C', 'D', 'A', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(panda);
const rulesFor = (opponents = []) => scoringRuleSet(panda, { opponents, facts: ruleSet.facts });
const native = (opponents = []) => scenario({ id: 'panda-score', ruleSet: rulesFor(opponents) })
  .players(roster).pick('A', 'panda').rankings(order);
const borrowed = (terminal = 9, matchRound = 1, deaths = {}) => {
  const builder = scenario({ id: 'panda-god', matchRound, ruleSet }).players(roster).god('panda', { bind: 'A' }).rankings(order)
    .record('game.terminal', { kind: 'rules' }, { gameRound: terminal }, { id: 'terminal' });
  for (const playerId of roster.filter(id => id !== order[0])) builder.record('eliminationRound', { playerId }, { gameRound: deaths[playerId] ?? terminal },
    { id: `death:${playerId}` });
  return builder;
};
const copy = () => native([parrot]).pick('D', 'parrot')
  .request('D', { mode: 'copy', targetId: 'A' }, { id: 'panda-grant', stage: 'pre' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const delta = (result, id, origin = null) => result.effects.filter(row => row.recipient === id
  && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'panda', baseline: () => terminalForMatrix(native())
    .record('eliminationRound', { playerId: 'E' }, { gameRound: 12 }, { id: 'matrix:death:E' }),
  recipient: 'E', deltas: [panda.params.reward], others: { A: [0], B: [-1], C: [-1], D: [-1], F: [1], G: [1], H: [1] } });
// Canonical J and typed O inputs below are authored explicitly; the real Panda owner resolves them.

describeAnimal(panda, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: -1 }, E: { skillScore: 1 } } },
  dependencies: [{ kind: 'placement.final' }, { kind: 'eliminationRound', baseline: () => borrowed() },
    { kind: 'game.terminal', opponents: [skunk], baseline: () => scenario({
       ruleSet: rulesFor([skunk]), matchRound: 1 }).players(roster)
       .pick('A', 'panda').rankings(order).god('skunk', { bind: 'C' })
       .request('god', { targetId: order[0] }, { id: 'terminal-skunk', stage: 'pre' })
       .record('game.terminal', { kind: 'rules' }, { gameRound: 12 }, { id: 'terminal' }),
       baselineExpected: { state: 'ready', results: { B: { skillScore: 1 } } } }],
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
    baseline: () => native([mouse]).pick('B', 'mouse').request('B', { targetId: 'E' }, { id: 'private-other', stage: 'pre' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copy, recordId: 'panda-grant',
    expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: -1 }, E: { skillScore: 1 } } } },
  { baseline: () => borrowed(), recordId: 'death:E', expected: result => {
    assert.equal(result.settlement.state, 'blocked');
    assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === 'E'));
  } }],
});

test('panda 图鉴: same actual death round without a human simultaneous ruling → placement order determines both scores', () => {
  const builder = native().record('eliminationRound', { playerId: 'A' }, { gameRound: 10 })
    .record('eliminationRound', { playerId: 'E' }, { gameRound: 10 }).record('eliminationRound', { playerId: 'D' }, { gameRound: 10 });
  const result = evaluate(builder);
  assert.equal(delta(result, 'D'), panda.params.penalty); assert.equal(delta(result, 'E'), panda.params.reward);
});

test('panda 图鉴: explicit simultaneous and override decisions → only named participants change', () => {
  const input = native().build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  const ruling = { id: 'panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge', role: 'judge' }, scope: input.game.scope,
    simultaneousPlayerIds: ['D', 'E'], overrides: [{ playerId: 'D', delta: panda.params.reward }] };
  const result = runPipeline({ ...input, records: { ...input.records,
    decisions: { ...input.records.decisions, ruleHistory: [ruling] } } });
  assert.equal(delta(result, 'D'), panda.params.reward); assert.equal(delta(result, 'E'), 0);
  assert.equal(delta(result, 'B'), panda.params.penalty); assert.equal(delta(result, 'F'), panda.params.reward);
  assert.equal(result.effects.find(row => row.recipient === 'E').kind, 'note');
});

test('panda 图鉴: empty human ruling after a previous decision → normal placement scoring resumes', () => {
  const input = native().build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  const ruling = { id: 'panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge', role: 'judge' }, scope: input.game.scope, overrides: [], simultaneousPlayerIds: [] };
  const result = runPipeline({ ...input, records: { ...input.records,
    decisions: { ...input.records.decisions, ruleHistory: [ruling] } } });
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
  assert.equal(delta(result, 'E'), panda.params.reward);
});

test('panda 图鉴: withdrawn ruling → old override is audit only and cannot modify default placement', () => {
  const input = native().build(ruleSet);
  const review = { id: 'panda-ruling', status: 'approved', reviewAuthority: 'human',
    abilityRef: { playerId: 'A', actorType: 'player', animalKey: 'panda' } };
  const registration = { kind: 'panda', useId: review.id, registrationKey: 'panda:panda-ruling',
    withdrawn: true, sourceWithdrawal: 'withdrawn',
    proof: { recordType: 'settlementRegistration', recordId: 'panda:panda-ruling' },
    input: { source: 'recorded-human', overrides: [{ playerId: 'D', delta: panda.params.reward }], simultaneousPlayerIds: [] } };
  const records = { ...input.records, decisions: { ...input.records.decisions, declarationReviews: [review] } };
  const room = withStored(input.room, {});
  stored(room).live.records = records;
  const links = linkDeclarations(room, input.instances, { animals: ruleSet.animals });
  assert.equal(records.declarations.uses.length, 0);
  assert.equal(links.abilityReferences[0].useId, review.id);
  const result = runPipeline({ ...input, records, links,
    observations: { ...input.observations, registrations: [registration] } });
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
});

test('panda 图鉴: stale optional ruling → default placement remains available without a ruling need', () => {
  const input = native().build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  const ruling = { id: 'panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge', role: 'judge' }, scope: { ...input.game.scope, attemptId: 'previous-attempt' },
    overrides: [{ playerId: 'D', delta: panda.params.reward }], simultaneousPlayerIds: [] };
  const result = runPipeline({ ...input, records: { ...input.records,
    decisions: { ...input.records.decisions, ruleHistory: [ruling] } } });
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'D'), panda.params.penalty);
  assert.deepEqual(result.needs, []);
});

test('panda 图鉴: two scoped judge rulings → the last original ruling supersedes the earlier ruling', () => {
  const input = native().build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  const first = { id: 'first-panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge-one', role: 'judge' }, scope: input.game.scope,
    overrides: [{ playerId: 'D', delta: panda.params.reward }], simultaneousPlayerIds: [] };
  const second = { id: 'second-panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge-two', role: 'judge' }, scope: input.game.scope,
    overrides: [{ playerId: 'D', delta: panda.params.penalty }], simultaneousPlayerIds: [] };
  const result = runPipeline({ ...input, records: { ...input.records,
    decisions: { ...input.records.decisions, ruleHistory: [first, second] } } });
  assert.equal(result.settlement.state, 'ready');
  const effect = result.effects.find(row => row.recipient === 'D');
  assert.equal(effect.delta, second.overrides[0].delta);
  assert.ok(effect.refs.some(row => row.kind === 'panda.ruling' && row.identity.recordId === second.id));
  assert.equal(effect.refs.some(row => row.kind === 'panda.ruling' && row.identity.recordId === first.id), false);
  assert.deepEqual(result.records.decisions.ruleHistory, [first, second]);
});

test('panda 图鉴: champion subject → only its own fixed winner reward and lower-ranked participants gain', () => {
  const builder = scenario({ ruleSet }).players(roster).pick('A', 'panda').rankings(roster);
  const result = evaluate(builder);
  assert.equal(delta(result, 'A'), panda.params.reward);
  assert.equal(result.effects.every(row => row.delta === panda.params.reward), true);
});

test('panda 图鉴: a judge ruling attempts to overwrite the subject → reject the invalid input', () => {
  const input = native().build(ruleSet), instanceId = instanceIdFor('native', 'A', 'panda');
  const ruling = { id: 'panda-ruling', kind: 'panda_adjudication', instanceId,
    actor: { id: 'judge', role: 'judge' }, scope: input.game.scope,
    overrides: [{ playerId: 'A', delta: panda.params.penalty }], simultaneousPlayerIds: [] };
  assert.throws(() => runPipeline({ ...input, records: { ...input.records,
    decisions: { ...input.records.decisions, ruleHistory: [ruling] } } }), TypeError);
});

test('panda 图鉴: native score without death timings → complete result needs no unrelated per-player facts', () => {
  const result = evaluate(native());
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
  assert.equal(result.effects.every(row => row.round === null), true);
});

test('panda 图鉴: explicit early death after a borrowed entry snapshot → pre-window recipient receives only an inactive note', () => {
  const result = evaluate(borrowed(9, 1, { F: 8, G: 8, H: 8 }));
  assert.equal(delta(result, 'F'), 0); assert.equal(result.effects.find(row => row.recipient === 'F').kind, 'note');
});

// The winner is never eliminated, so its placement is timed at the game end. A reflection that
// only covers the winner from round 9 (first-game God skunk) must not leave that time undecidable.
test('panda 图鉴: winner under a God reflection from round 9 → placement timed at the game end, no interceptor-time need', () => {
  const builder = scenario({ id: 'panda-winner-reflection', matchRound: 1, ruleSet: rulesFor([skunk]) })
    .players(roster).pick('A', 'panda').rankings(order)
    .god('skunk', { bind: 'C' }).request('god', { targetId: order[0] }, { id: 'skunk-god', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: 12 }, { id: 'terminal' });
  for (const playerId of order.slice(1)) builder.record('eliminationRound', { playerId }, { gameRound: 12 }, { id: `death:${playerId}` });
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

// 成就沿旧归档证明，不把当前提示或单纯冠军名次当作已触发。
test('panda achievement: winner plus original saved trigger label earns the award; placement alone or new wording does not', () => {
  const context = { result: { rank: 1 }, trace: [{ label: '熊猫·团宠：自己第 1 名' }], ownerName: 'Panda#1' };
  assert.deepEqual(panda.achievements.forUse(context), [{ name: 'Panda#1', id: 'panda_savior' }]);
  assert.deepEqual(panda.achievements.forUse({ ...context, result: { rank: 2 } }), []);
  assert.deepEqual(panda.achievements.forUse({ ...context, trace: [] }), []);
  assert.deepEqual(panda.achievements.forUse({ ...context, trace: [{ label: '团宠：自己夺冠' }] }), []);
  assert.deepEqual(panda.achievements.forUse({ ...context, trace: [{ label: '上帝共生 · 熊猫·团宠：自己第 1 名（已确认）' }] }),
    [{ name: 'Panda#1', id: 'panda_savior' }]);
});

function freezeProofInput(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeProofInput); Object.freeze(value); }
  return value;
}
function applyReviewProof(helper, review, update) {
  const before = structuredClone(update), bytes = JSON.stringify(update), prior = structuredClone(review);
  const patch = helper(freezeProofInput(structuredClone(review)), freezeProofInput(update));
  assert.deepEqual(review, prior);
  assert.deepEqual(update, before); assert.equal(JSON.stringify(update), bytes);
  Object.assign(review, patch);
}

// These helpers are authenticated write-time reducers, not score-time audit readers.
test('Panda proof points to the last identified adjudication/revision, including an explicitly empty ruling', () => {
  const review = { judgeUpdates: [{ id: 'unrelated-original-audit', payload: { untouched: null } }] };
  const original = JSON.stringify(review.judgeUpdates);
  applyReviewProof(panda.records.reviewProof, review, { id: 'first', kind: 'panda_adjudication', payload: { overrides: [{ playerId: 'B', delta: 1 }] } });
  assert.deepEqual(review.pandaRulingProof, { recordId: 'first' });
  applyReviewProof(panda.records.reviewProof, review, { id: 'empty', kind: 'request_revision', payload: { overrides: [], simultaneousPlayerIds: [] } });
  assert.deepEqual(review.pandaRulingProof, { recordId: 'empty' });
  for (const update of [{ kind: 'panda_adjudication' }, { id: null, kind: 'request_revision' },
    { id: 'withdrawal', kind: 'withdrawal' }, { id: 'confirmation', kind: 'viper_target_confirmation' }]) {
    applyReviewProof(panda.records.reviewProof, review, update);
    assert.deepEqual(review.pandaRulingProof, { recordId: 'empty' });
  }
  assert.equal(JSON.stringify(review.judgeUpdates), original);
});
