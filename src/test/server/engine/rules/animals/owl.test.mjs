import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import owl from '#server/engine/rules/animals/owl.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Authored snapshots exercise pure facts/score semantics, never a room workflow.
// Source: owl 梦呓, architecture §15.6, user D6; the final test uses real actions.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], boundary = owl.params.minBoundaryRound;
const ruleSet = scoringRuleSet(owl);
const rulesFor = (opponents = []) => scoringRuleSet(owl, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ id: 'owl-score', matchRound }).players(roster).rankings(roster);
function observation(builder, { requestId = 'dream', playerId = 'A', opponentId = 'C', gameRound = boundary + 1,
  outcome = 'win', id = `battle:${gameRound}`, state = 'known', ghost } = {}) {
  return builder.fact('battle.result', { id, requestId, playerId, gameRound },
    { id, playerId, opponentId, gameRound, outcome, ...(ghost === undefined ? {} : { ghost }) }, { id, state, op: 'list' });
}
function native(options = {}) {
  return observation(base().pick('A', 'owl').declare('A', { gameRound: boundary }, { id: 'dream', status: 'approved' })
    .fact('game.terminal', { kind: 'rules' }, options.terminal ?? boundary + 1, { id: 'terminal' }), options);
}
const god = (gameRound, matchRound = 1) => {
  const builder = observation(base(matchRound).god('owl', { bind: 'A' })
    .declare('god', { gameRound: boundary }, { id: 'god-dream', status: 'approved' })
    .fact('game.terminal', { kind: 'rules' }, matchRound === 1 && gameRound === 8 ? 9 : gameRound, { id: 'terminal' }),
  { gameRound, requestId: 'god-dream' });
  return matchRound === 1 && gameRound === 8
    ? observation(builder, { gameRound: 9, outcome: 'tie', requestId: 'god-dream', id: 'god-tie:9' }) : builder;
};
const copy = () => observation(native().pick('B', 'parrot').copy('B', 'A', { id: 'copy-dream', status: 'approved' })
  .declare('B', { gameRound: boundary }, { id: 'copied-dream', status: 'approved' }),
{ requestId: 'copied-dream', playerId: 'B', opponentId: 'D', id: 'copy-battle' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const effects = result => result.effects.filter(row => row.source.animalKey === 'owl');
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'owl', baseline: native,
  recipient: 'A', deltas: [owl.params.nightReward], others: { C: [owl.params.nightReward] } });
const reward = owl.params.nightReward, penalty = owl.params.dayPenalty;
test('owl 梦呓: observed ghost battles remain facts but never score for either player', () => {
  for (const options of [{ gameRound: boundary - 1, outcome: 'loss' }, { gameRound: boundary + 1, outcome: 'win' }]) {
    const builder = native({ ...options, ghost: true }), before = builder.persisted();
    const result = evaluate(builder);
    assert.equal(result.settlement.state, 'ready');
    assert.deepEqual(effects(result), []);
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, 0);
    assert.equal(result.settlement.results.find(row => row.playerId === 'C').skillScore, 0);
    assert.deepEqual(builder.persisted(), before);
  }
});
const suite = describeAnimal(owl, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: reward }, C: { skillScore: reward } } },
  dependencies: [{ kind: 'battle.result' }, { kind: 'game.terminal' }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copy, expected: { state: 'ready', results: { A: { skillScore: reward },
      B: { skillScore: reward }, C: { skillScore: reward }, D: { skillScore: reward } } } },
    god8: { status: 'enabled', baseline: () => god(8), expected: { state: 'ready', results: { A: { skillScore: 0 }, C: { skillScore: 0 } } } },
    god9: { status: 'enabled', baseline: () => god(9), expected: { state: 'ready', results: { A: { skillScore: reward }, C: { skillScore: reward } } } },
    godLater: { status: 'enabled', baseline: () => god(8, 2), expected: { state: 'ready', results: { A: { skillScore: reward }, C: { skillScore: reward } } } },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'B' },
    baseline: () => base().pick('A', 'owl').declare('A', { gameRound: boundary }, { id: 'pending-dream' }),
    forbiddenPaths: ['current.skills.*.payload.gameRound'] }],
  withdrawal: [{ recordId: 'dream', expected: { state: 'ready', results: { A: { skillScore: 0 }, C: { skillScore: 0 } } } },
    { recordId: `battle:${boundary + 1}`, expected: result => {
      assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
      assert.ok(result.needs.some(row => row.query.kind === 'battle.result')); assert.deepEqual(effects(result), []);
    } }],
});

for (const [gameRound, outcome, delta] of [[boundary - 1, 'loss', penalty], [boundary - 1, 'win', 0],
  [boundary + 1, 'win', reward], [boundary + 1, 'loss', 0], [boundary - 1, 'tie', 0], [boundary + 1, 'tie', 0]])
  test(`owl 梦呓: subject-relative ${outcome} at round ${gameRound} → both sides receive ${delta}`, () => {
    const result = evaluate(native({ gameRound, outcome }));
    assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, delta);
    assert.equal(result.settlement.results.find(row => row.playerId === 'C').skillScore, delta);
    assert.equal(effects(result).length, delta === 0 ? 0 : 2);
    for (const row of result.settlement.trace) {
      assert.equal(row.requestId, 'dream'); assert.equal(row.sourceId, 'A');
      assert.equal(row.effectRound, gameRound);
    }
  });

test('owl 梦呓: twilight audit plus a known non-triggering battle → every zero entry disappears', () => {
  const builder = observation(native({ gameRound: boundary - 1, outcome: 'win' }),
    { gameRound: boundary, outcome: 'win', id: 'twilight-audit' });
  const before = builder.persisted(), result = evaluate(builder);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(effects(result), []); assert.deepEqual(result.settlement.trace, []);
  assert.deepEqual(builder.persisted(), before);
  assert.ok(before.current.scenarioFacts.some(row => row.id === 'twilight-audit'));
});

test('owl 梦呓: nonzero and known zero battles coexist → zero provenance stays until the entire use is zero', () => {
  const builder = observation(native(), { gameRound: boundary - 1, outcome: 'win' });
  const result = evaluate(builder);
  assert.equal(effects(result).length, 4); assert.equal(effects(result).filter(row => row.delta === 0).length, 2);
  assert.equal(new Set(effects(result).map(row => row.key)).size, 4);
  assert.ok(effects(result).every(row => row.refs.some(ref => ref.kind === 'battle.result' && ref.key.gameRound === row.round)));
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, reward);
});

test('owl 梦呓: day loss and night victory cancel numerically → nonzero battle provenance is retained', () => {
  const result = evaluate(observation(native(), { gameRound: boundary - 1, outcome: 'loss' }));
  assert.equal(result.settlement.state, 'ready'); assert.equal(effects(result).length, 4);
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, penalty + reward);
  assert.ok(effects(result).every(row => row.delta !== 0));
});

test('owl 梦呓: copied use and God share no action identity → withdrawing a grant preserves the native score', () => {
  const builder = copy(), result = evaluate(builder, [parrot]), copied = effects(result).filter(row => row.source.origin === 'copy');
  assert.equal(copied.length, 2);
  assert.ok(copied.every(row => row.source.useId === 'copied-dream' && row.source.grantUseId === 'copy-dream'
    && row.source.ownerId === 'B' && row.source.subjectId === 'B'));
  builder.withdraw('copy-dream');
  const withdrawn = evaluate(builder, [parrot]);
  assert.equal(withdrawn.settlement.results.find(row => row.playerId === 'A').skillScore, reward);
  assert.equal(effects(withdrawn).some(row => row.source.origin === 'copy'), false);
  const borrowed = evaluate(god(9));
  assert.ok(effects(borrowed).every(row => row.source.origin === 'symbiosis' && row.source.ownerId === 'god'
    && row.source.subjectId === 'A' && row.source.useId === 'god-dream'));
  assert.ok(borrowed.settlement.trace.every(row => row.actorType === 'god' && row.ownerId === 'god'));
  assert.deepEqual(effects(evaluate(god(8))), []);
});

test('owl 梦呓: missing/conflicting battles → evidence need; only a closed empty window proves no trigger', () => {
  for (const state of ['unknown', 'conflict']) {
    const result = evaluate(native({ state }));
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(effects(result), []); assert.ok(result.needs.some(row => row.query.kind === 'battle.result' && row.state === state));
  }
  const absent = native().withoutFacts('battle.result');
  assert.equal(evaluate(absent).settlement.state, 'blocked');
  absent.fact('battle.result', { requestId: 'dream', playerId: 'A' },
    { closed: true, complete: true, fromRound: 1, throughRound: boundary + 1 }, { id: 'closed-battles', op: 'coverage' });
  const closed = evaluate(absent);
  assert.equal(closed.settlement.state, 'ready'); assert.deepEqual(effects(closed), []); assert.deepEqual(closed.needs, []);
});

test('owl D6: unknown or conflicting terminal blocks a nonzero outcome → known all-zero battles need no irrelevant endpoint', () => {
  for (const state of ['unknown', 'conflict']) {
    const builder = native().withoutFacts('game.terminal').fact('game.terminal', { kind: 'rules' }, null, { id: `terminal:${state}`, state });
    const result = evaluate(builder);
    assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(effects(result), []);
    assert.ok(result.needs.some(row => row.query.kind === 'game.terminal' && row.state === state));
  }
  const noEvent = evaluate(native({ outcome: 'tie' }).withoutFacts('game.terminal'));
  assert.equal(noEvent.settlement.state, 'ready'); assert.deepEqual(noEvent.needs, []); assert.deepEqual(effects(noEvent), []);
});

test('owl 梦呓: custom fractional amounts → full precision and declaration boundaries stay structural', () => {
  const custom = defineAnimal({ ...owl, params: { ...owl.params, dayPenalty: -0.125, nightReward: 0.375 } });
  const result = runPipeline(native().build(createRuleSet([custom], { facts: FACT_DEFINITIONS })));
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, custom.params.nightReward);
  assert.deepEqual(owl.declare.schema.required, ['gameRound']); assert.equal(owl.declare.schema.additionalProperties, false);
  assert.ok(owl.declare.stages.includes('pre')); assert.equal(owl.declare.charges, 1);
  for (const gameRound of [boundary - 1, 0, 6.5, null])
    assert.throws(() => evaluate(base().pick('A', 'owl').declare('A', { gameRound }, { status: 'approved' })), TypeError);
  assert.equal(owl.present.catalogKey, owl.key); assert.ok(owl.present.formKey); assert.equal(Object.keys(owl.interactions).length, 6);
  assert.deepEqual(new Set(suite.checks.map(row => row.category)), new Set(ANIMAL_CONTRACTS));
  assert.deepEqual(suite.pending, []);
  assert.equal(suite.checks.filter(row => row.category === 'interactions').length, 9);
});

test('owl D6 public actions: approved night victory → terminal correction removes all-zero trace; restoration and reload retain original audit', () => {
  const picks = Object.fromEntries(['owl', 'parrot', 'mouse', 'deer', 'cat', 'rabbit', 'fox', 'bear'].map((key, index) => [index, key]));
  const g = publicCombatGame({ picks }), useId = g.declare(0, { gameRound: boundary });
  g.start(); g.rankings();
  // A real earlier tie proves the observed list is known after the late victory is excluded.
  for (const [gameRound, outcome] of [[boundary - 2, 'tie'], [boundary + 1, 'win']]) {
    g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound, opponentId: g.ids[2], outcome });
    g.action(g.judge, 'resolve_skill_battle', { reportId: g.room().current.battleReports.at(-1).id, approved: true });
  }
  const correct = gameRound => g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound });
  const projected = room => deriveScores(ruleSet, room), audit = structuredClone(g.room().current.battleReports);
  correct(7); const original = projected(g.room());
  assert.equal(effects(original).filter(row => row.delta !== 0).length, 2);
  assert.deepEqual(effects(original).filter(row => row.delta !== 0).map(row => row.delta), [reward, reward]);
  assert.deepEqual(original.needs, []);
  correct(5); const excluded = projected(g.room());
  assert.deepEqual(effects(excluded), []); assert.deepEqual(excluded.needs, []);
  assert.deepEqual(g.room().current.battleReports, audit);
  correct(7); const restored = projected(g.room());
  assert.deepEqual(effects(restored), effects(original)); assert.deepEqual(g.room().current.battleReports, audit);
  assert.equal(restored.settlement.state, 'partial'); assert.equal(restored.settlement.results, null);
  assert.ok(restored.diagnostics.every(row => row.kind === 'unmigratedAnimal'));
  const reloaded = createTestEngine(g.engine.serialize());
  assert.deepEqual(effects(projected(reloaded.getPrivateRoom(g.room().id))), effects(original));
  assert.deepEqual(reloaded.getPrivateRoom(g.room().id).current.battleReports, audit);
  const victoryId = audit.find(row => row.outcome === 'win').id;
  g.action(g.judge, 'remove_skill_battle', { reportId: victoryId });
  assert.deepEqual(effects(projected(g.room())), []);
  const record = () => {
    g.action(g.actors[0], 'record_skill_battle', { skillRequestId: useId, gameRound: boundary + 1,
      opponentId: g.ids[2], outcome: 'win' });
    return g.room().current.battleReports.at(-1).id;
  };
  const rejectedId = record();
  assert.ok(projected(g.room()).needs.some(row => row.query.kind === 'battle.result'));
  g.action(g.judge, 'resolve_skill_battle', { reportId: rejectedId, approved: false });
  const replacementId = record();
  g.action(g.judge, 'resolve_skill_battle', { reportId: replacementId, approved: true });
  const replacement = projected(g.room());
  assert.deepEqual(replacement.needs, []);
  assert.deepEqual(effects(replacement).filter(row => row.delta !== 0).map(row => row.delta), [reward, reward]);
  assert.ok(effects(replacement).filter(row => row.delta !== 0)
    .every(row => row.refs.some(ref => ref.kind === 'battle.result' && ref.key.id === replacementId)));
  assert.deepEqual(g.room().current.battleReports.map(row => row.status), ['approved', 'withdrawn', 'rejected', 'approved']);
  const replacementReload = createTestEngine(g.engine.serialize());
  assert.deepEqual(effects(projected(replacementReload.getPrivateRoom(g.room().id))), effects(replacement));
});

// 原公共来源表三种来源归位，保留标题、物理事实与实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score owl/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('owl', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', { gameRound: 10, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:owl', stage: 'pre' });
    s.record('battle.result', { playerId: 'A', gameRound: 12 },
      { opponentId: 'D', outcome: 'win', ghost: false, lethal: false });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5.5, `owl/${source} final score`);
  });
}
