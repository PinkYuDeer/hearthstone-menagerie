import { stored, setStored } from '#test/server/support/room-builder.mjs';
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
import { DeclarationError } from '#server/engine/rules/kernel/declarations.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Authored snapshots exercise pure facts/score semantics, never a room workflow.
// Source: owl 梦呓, architecture §15.6, user D6; real actions live in the room partition.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], boundary = owl.params.minBoundaryRound;
const ruleSet = scoringRuleSet(owl);
const rulesFor = (opponents = []) => scoringRuleSet(owl, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ id: 'owl-score', matchRound,
  ruleSet: rulesFor([bear, turtle, skunk, parrot]) }).players(roster).rankings(roster);
function observation(builder, { playerId = 'A', opponentId = 'C', gameRound = boundary + 1,
  outcome = 'win', id = `battle:${gameRound}`, ghost = false } = {}) {
  return builder.record('battle.result', { playerId, gameRound }, { opponentId, outcome, ghost, lethal: false }, { id });
}
function native(options = {}) {
  return observation(base().pick('A', 'owl').request('A', { gameRound: boundary }, { id: 'dream', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' }, { gameRound: options.terminal ?? boundary + 1 }, { id: 'terminal' }), options);
}
const god = (gameRound, matchRound = 1) => {
  const builder = observation(base(matchRound).god('owl', { bind: 'A' })
    .request('god', { gameRound: boundary }, { id: 'god-dream', stage: 'pre' })
    .record('game.terminal', { kind: 'rules' },
      { gameRound: matchRound === 1 && gameRound === 8 ? 9 : gameRound }, { id: 'terminal' }), { gameRound });
  return matchRound === 1 && gameRound === 8
    ? observation(builder, { gameRound: 9, outcome: 'tie', id: 'god-tie:9' }) : builder;
};
const copy = () => observation(native().pick('B', 'parrot')
  .request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy-dream', stage: 'pre' })
  .request('B', { mode: 'use', gameRound: boundary }, { id: 'copied-dream', stage: 'pre' }),
{ playerId: 'B', opponentId: 'D', id: 'copy-battle' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const effects = result => result.effects.filter(row => row.source.animalKey === 'owl');
function companionObservations(builder, observations) {
  const room = structuredClone(builder.productRoom()); let sequence = 0;
  setStored(room, 'players', stored(room).players.map((player, index) => ({ ...player, seat: index + 1, membership: 'active' })));
  const engine = new RoomEngine({ rooms: { [room.id]: room } }, {
    ruleSet: rulesFor([bear, turtle, skunk, parrot]), id: () => `owl-companion-${++sequence}`, now: () => builder.at,
  });
  engine.reconcileRules(room.id, createRuleSnapshot({ context: { roomId: room.id,
    roomRound: stored(room).game, revision: stored(room).revision, gameUuid: 'owl-observed-game',
    players: stored(room).players }, sources: [] }));
  for (const observation of observations) engine.applyCompanionAction(room.id, observation);
  return engine.getPrivateRoom(room.id);
}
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
    god8: { status: 'enabled', baseline: () => god(8),
      expected: { state: 'ready', results: { A: { skillScore: 0 }, C: { skillScore: 0 } } } },
    god9: { status: 'enabled', baseline: () => god(9),
      expected: { state: 'ready', results: { A: { skillScore: reward }, C: { skillScore: reward } } } },
    godLater: { status: 'enabled', baseline: () => god(8, 2),
      expected: { state: 'ready', results: { A: { skillScore: reward }, C: { skillScore: reward } } } },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'B' },
    baseline: () => base().pick('A', 'owl').request('A', { gameRound: boundary }, { id: 'private-dream', stage: 'pre' }),
    assert: projection => assert.equal(projection.current.skills.length, 1),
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
  assert.ok(stored(before).facts.entries.some(row => row.id === 'twilight-audit' && row.status === 'accepted'));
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
  const absent = native().withoutFacts('battle.result');
  const conflicted = companionObservations(absent, ['win', 'loss'].map(outcome => ({
    type: 'record_skill_battle', skillRequestId: 'dream', playerId: 'A', opponentId: 'C',
    gameRound: boundary + 1, outcome, ghost: false, lethal: false,
  })));
  for (const [room, state] of [[absent.productRoom(), 'unknown'], [conflicted, 'conflict']]) {
    const before = structuredClone(room), result = deriveScores(ruleSet, room);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(effects(result), []);
    const unresolved = result.needs.find(row => row.query.kind === 'battle.result' && row.state === state);
    assert.ok(unresolved);
    if (state === 'conflict') assert.equal(new Set(unresolved.refs.map(ref => ref.identity.recordId)).size, 2);
    assert.deepEqual(room, before);
  }
  absent.record('kill.coverage', { playerId: 'A', metric: 'battles', fromRound: 1, throughRound: boundary + 1 },
    { closed: true, complete: true, noTrigger: true }, { id: 'closed-battles' });
  const closed = evaluate(absent);
  assert.equal(closed.settlement.state, 'ready');
  assert.deepEqual(effects(closed), []);
  assert.deepEqual(closed.needs, []);
});

test('owl D6: unknown or conflicting terminal blocks a nonzero outcome → known all-zero battles need no irrelevant endpoint', () => {
  const absent = native().withoutFacts('game.terminal');
  const conflicted = companionObservations(absent, [boundary + 1, boundary + 2].map(gameRound => ({
    type: 'set_elimination_round', playerId: 'B', gameRound,
  })));
  for (const [room, state] of [[absent.productRoom(), 'unknown'], [conflicted, 'conflict']]) {
    const before = structuredClone(room), result = deriveScores(ruleSet, room);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
    assert.deepEqual(effects(result), []);
    assert.ok(result.needs.some(row => row.query.kind === 'game.terminal' && row.state === state));
    assert.deepEqual(room, before);
  }
  const noEvent = evaluate(native({ outcome: 'tie' }).withoutFacts('game.terminal'));
  assert.equal(noEvent.settlement.state, 'ready');
  assert.deepEqual(noEvent.needs, []);
  assert.deepEqual(effects(noEvent), []);
});

test('owl 梦呓: custom fractional amounts → full precision and declaration boundaries stay structural', () => {
  const custom = defineAnimal({ ...owl, params: { ...owl.params, dayPenalty: -0.125, nightReward: 0.375 } });
  const result = runPipeline(native().build(createRuleSet([custom], { facts: FACT_DEFINITIONS })));
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').skillScore, custom.params.nightReward);
  assert.deepEqual(owl.declare.schema.required, ['gameRound']); assert.equal(owl.declare.schema.additionalProperties, false);
  assert.ok(owl.declare.stages.includes('pre')); assert.equal(owl.declare.charges, 1);
  for (const gameRound of [boundary - 1, 0, 6.5, null])
    assert.throws(() => base().pick('A', 'owl').request('A', { gameRound }, { stage: 'pre' }), DeclarationError);
  assert.equal(owl.present.catalogKey, owl.key); assert.ok(owl.present.formKey); assert.equal(Object.keys(owl.interactions).length, 6);
  assert.deepEqual(new Set(suite.checks.map(row => row.category)), new Set(ANIMAL_CONTRACTS));
  assert.deepEqual(suite.pending, []);
  assert.equal(suite.checks.filter(row => row.category === 'interactions').length, 9);
});

test('owl judge facts: invalid battle and terminal corrections leave stored evidence untouched', () => {
  const builder = native(), before = builder.persisted();
  const record = stored(before).facts.entries.find(row => row.id === `battle:${boundary + 1}`);
  assert.throws(() => builder.revise(record.id, record.key, { ...record.value, outcome: 'broken' }), /请核对/);
  assert.throws(() => builder.revise('terminal', { kind: 'rules' }, { gameRound: null }), /请核对/);
  assert.deepEqual(builder.persisted(), before);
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
