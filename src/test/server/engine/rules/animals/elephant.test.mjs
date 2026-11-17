import { stored } from '#test/server/support/room-builder.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import flamingo from '#server/engine/rules/animals/flamingo.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import elephant from '#server/engine/rules/animals/elephant.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/index.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS, INTERACTION_CASES } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure authored snapshot/adapter boundary (§N.1.3); no product lifecycle or HTTP claim.
// Rule source: elephant catalog 庇护, architecture §§5,10,15.6, 1013/v2.
// Public create/join/draw/copy/bind/finish/restart coverage remains in integration tests.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const orderFor = (rank, subject = 'A') => {
  const order = roster.filter(id => id !== subject); order.splice(rank - 1, 0, subject); return order;
};
const rules = scoringRuleSet(elephant);
const rulesFor = (opponents = []) => scoringRuleSet(elephant, { opponents, facts: rules.facts });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const playerResult = (result, playerId = 'A') => {
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.diagnostics, []);
  const row = result.settlement.results.find(item => item.playerId === playerId); assert.ok(row); return row;
};
const native = ({ rank = 8, matchRound = 2, timing = 12, baseScores, opponents = [] } = {}) => {
  const builder = scenario({ id: 'elephant-native', matchRound, ruleSet: rulesFor(opponents),
    ...(baseScores ? { baseScores } : {}) })
    .players(roster).pick('A', 'elephant').rankings(orderFor(rank));
  if (timing !== null && rank !== 1) builder.record('eliminationRound', { playerId: 'A' }, { gameRound: timing }, { id: 'death:A' });
  return builder;
};
const borrowed = ({ timing = 9, matchRound = 1 } = {}) => {
  const builder = scenario({ id: 'elephant-god', matchRound, ruleSet: rules }).players(roster)
    .god('elephant', { bind: 'A' }).rankings(orderFor(8));
  if (timing !== null) builder.record('eliminationRound', { playerId: 'A' }, { gameRound: timing }, { id: 'death:A' });
  return builder;
};
const copied = () => scenario({ id: 'elephant-copy', ruleSet: rulesFor([parrot]) }).players(roster)
  .pick('A', 'elephant').pick('B', 'parrot').request('B', { mode: 'copy', targetId: 'A' }, { id: 'elephant-grant', stage: 'pre' })
  .rankings(orderFor(8, 'B')).record('eliminationRound', { playerId: 'B' }, { gameRound: 10 }, { id: 'death:B' });
const doubled = timing => native({ matchRound: 1, timing, opponents: [parrot] }).god('parrot', { bind: 'A' })
  .request('god', { mode: 'copy', targetId: 'A' }, { id: 'god-elephant-grant', stage: 'pre' });
// Load the real declaration definitions; score projection below still isolates elephant.
const privateDeclarations = () => native({ opponents: [mouse, flamingo] }).pick('B', 'mouse').pick('C', 'flamingo')
  .declare('B', { targetId: 'D' }, { id: 'private-mouse' })
  .declare('C', { targetId: 'E' }, { id: 'private-flamingo' });
const projectPrivate = (room, viewer, result, options) => {
  // These unrelated abilities remain unmigrated in this isolated ruleSet. Keep
  // their diagnostic visible while exercising real persisted-record projection.
  assert.equal(result.settlement.state, 'partial');
  assert.deepEqual(result.diagnostics.filter(row => row.code === 'invalid_use_identity'), [
    { code: 'invalid_use_identity', useId: 'private-mouse' },
    { code: 'invalid_use_identity', useId: 'private-flamingo' },
  ]);
  assert.deepEqual(result.diagnostics.filter(row => row.kind === 'unmigratedAnimal').map(row => row.animalKey).sort(), ['flamingo', 'mouse']);
  return projectRoom(room, viewer, result, options);
};

const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'elephant', baseline: native,
  recipient: 'A', deltas: [2] });

const suite = describeAnimal(elephant, {
  ruleSet: rules, baseline: native,
  expected: { state: 'ready', results: { A: { rank: 8, baseScore: 1, skillScore: 2, finalScore: 3 } } },
  dependencies: [
    { kind: 'placement.final' },
    { kind: 'eliminationRound', baseline: borrowed,
      baselineExpected: { state: 'ready', results: { A: { skillScore: 2, finalScore: 3 } } } },
  ],
  matrix: {
    ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied,
      expected: { state: 'ready', results: { A: { rank: 1, skillScore: 0 }, B: { rank: 8, skillScore: 2, finalScore: 3 } } } },
    god8: { status: 'enabled', baseline: () => borrowed({ timing: 8 }),
      expected: { state: 'ready', results: { A: { skillScore: 0, finalScore: 1 } } } },
    god9: { status: 'enabled', baseline: () => borrowed({ timing: 9 }),
      expected: { state: 'ready', results: { A: { skillScore: 2, finalScore: 3 } } } },
    godLater: { status: 'enabled', baseline: () => borrowed({ timing: 8, matchRound: 2 }),
      expected: { state: 'ready', results: { A: { skillScore: 2, finalScore: 3 } } } },
  },
  privacy: [
    { id: 'other-targets-hidden', baseline: privateDeclarations, project: projectPrivate, viewer: { playerId: 'A' },
      forbiddenPaths: ['current.skills.*.payload.targetId'],
      assert: room => assert.deepEqual(room.current.skillResults, []) },
    { id: 'mouse-owner-only', baseline: privateDeclarations, project: projectPrivate, viewer: { playerId: 'B' },
      assert: room => {
        assert.equal(room.current.skills.find(row => row.id === 'private-mouse').payload.targetId, 'D');
        assert.equal(room.current.skills.find(row => row.id === 'private-flamingo').payload, undefined);
      } },
    { id: 'flamingo-owner-only', baseline: privateDeclarations, project: projectPrivate, viewer: { playerId: 'C' },
      assert: room => {
        assert.equal(room.current.skills.find(row => row.id === 'private-flamingo').payload.targetId, 'E');
        assert.equal(room.current.skills.find(row => row.id === 'private-mouse').payload, undefined);
      } },
    { id: 'judge-targets-visible', baseline: privateDeclarations, project: projectPrivate, viewer: { isJudge: true },
      assert: room => {
        assert.equal(room.current.skills.find(row => row.id === 'private-mouse').payload.targetId, 'D');
        assert.equal(room.current.skills.find(row => row.id === 'private-flamingo').payload.targetId, 'E');
      } },
  ],
  withdrawal: [
    { opponents: [parrot], id: 'copy-grant', baseline: copied, recordId: 'elephant-grant',
      expected: { state: 'ready', results: { A: { skillScore: 0 }, B: { skillScore: 0, finalScore: 1 } } },
      history: room => assert.equal(declarationUses(room).find(row => row.id === 'elephant-grant').withdrawal.active, true) },
    { opponents: [parrot], id: 'god-copy-retains-native', baseline: () => doubled(9), recordId: 'god-elephant-grant',
      expected: { state: 'ready', results: { A: { skillScore: 2, finalScore: 3 } } } },
    { id: 'required-timing', baseline: borrowed, recordId: 'death:A',
      expected: result => {
        assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
        assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === 'A'));
      } },
    { id: 'placement', baseline: native, recordId: 'placement:A',
      expected: result => {
        assert.equal(result.settlement.state, 'blocked');
        assert.ok(result.needs.some(row => row.query.kind === 'placement.final' && row.query.key.playerId === 'A'));
      } },
  ],
});

for (const rank of roster.map((_, index) => index + 1))
  test(`elephant 庇护: actual rank ${rank} → only skill difference changes, actual place and base stay intact`, () => {
    const builder = native({ rank }), before = builder.persisted(), result = evaluate(builder), actual = playerResult(result);
    const base = stored(before).baseScores[rank - 1];
    const delta = rank < elephant.params.minRank ? 0 : stored(before).baseScores[rank - elephant.params.promote - 1] - base;
    assert.equal(actual.rank, rank); assert.equal(actual.baseScore, base);
    assert.equal(actual.skillScore, delta); assert.equal(actual.skillDelta, delta); assert.equal(actual.finalScore, base + delta);
    assert.deepEqual(stored(builder.persisted()).live.rankings, stored(before).live.rankings);
    assert.deepEqual(result.needs, []);
  });

test('elephant 庇护: custom base table → promotion uses the configured table rather than a fixed increment', () => {
  const baseScores = [12, 8, 7, 4, 3, 2, 1, 0], rank = elephant.params.minRank;
  const actual = playerResult(evaluate(native({ rank, baseScores })));
  assert.equal(actual.baseScore, baseScores[rank - 1]);
  assert.equal(actual.skillScore, baseScores[rank - elephant.params.promote - 1] - baseScores[rank - 1]);
  assert.equal(actual.skillScore, 4); assert.equal(actual.finalScore, 8);
});

test('elephant 庇护: native ranking known but death timing absent → +2 without an unrelated settlement gate or invented round', () => {
  const result = evaluate(native({ timing: null })), actual = playerResult(result);
  assert.equal(actual.skillScore, 2); assert.equal(actual.finalScore, 3); assert.deepEqual(result.needs, []);
  const effect = result.effects.find(row => row.source.animalKey === 'elephant');
  assert.equal(effect.round, null); assert.equal(effect.source.useId, null);
});

test('elephant 庇护: first-game God death timing absent → explicit need, never a final zero', () => {
  const result = evaluate(borrowed({ timing: null }));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(result.settlement.results, null);
  assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound' && row.state === 'unknown'));
  assert.equal(result.effects.some(row => row.kind === 'score'), false);
});

for (const [timing, total] of [[8, 2], [9, 4]])
  test(`elephant 庇护: native and God parrot-copy share a host at ${timing} → independent sources total ${total}`, () => {
    const builder = doubled(timing), built = builder.build(rulesFor([parrot])), result = runPipeline(built), actual = playerResult(result);
    assert.equal(actual.skillScore, total); assert.equal(actual.finalScore, actual.baseScore + total);
    assert.equal(built.instances.filter(row => row.animalKey === 'elephant').length, 2);
    assert.equal(built.records.declarations.uses.length, 1); assert.equal(built.records.declarations.uses[0].kind, 'copy');
    assert.equal(result.activations.filter(row => row.instance.animalKey === 'elephant').every(row => row.use === null), true);
    const traces = actual.trace.filter(row => row.animalKey === 'elephant');
    assert.equal(traces.length, 2); assert.equal(new Set(traces.map(row => row.requestId)).size, 2);
    assert.equal(traces.find(row => row.actorType !== 'god').delta, 2);
    const godTrace = traces.find(row => row.actorType === 'god');
    assert.equal(godTrace.delta, total - 2); assert.equal(godTrace.ownerId, 'god'); assert.equal(godTrace.sourceId, 'A');
    assert.equal(result.effects.every(row => row.source.useId === null), true);
  });

test('elephant 庇护: native and copied instances → no passive request exists before or after calculation', () => {
  for (const [builder, opponents] of [[native(), []], [copied(), [parrot]], [borrowed(), []], [doubled(9), [parrot]]]) {
    const before = builder.persisted(), built = builder.build(rulesFor(opponents)); runPipeline(built);
    assert.equal(declarationUses(before).every(row => row.kind === 'copy'), true);
    assert.equal(built.records.declarations.uses.every(row => row.kind === 'copy'), true);
    assert.deepEqual(builder.persisted(), before);
  }
  assert.throws(() => native().request('A', {}, { stage: 'pre' }), { status: 409, message: '该动物自动生效，不接受人工技能申请' });
});

test('elephant 庇护: withdrawn copy is granted again → one current passive returns and no old use is resurrected', () => {
  const builder = copied().withdraw('elephant-grant');
  assert.equal(playerResult(evaluate(builder, [parrot]), 'B').skillScore, 0);
  builder.request('B', { mode: 'copy', targetId: 'A' }, { id: 'replacement-grant', stage: 'pre' });
  const built = builder.build(rulesFor([parrot])), result = runPipeline(built);
  assert.equal(playerResult(result, 'B').skillScore, 2);
  assert.equal(built.instances.filter(row => row.animalKey === 'elephant' && row.owner === 'B' && row.state === 'active').length, 1);
  assert.equal(built.records.declarations.uses.find(row => row.id === 'elephant-grant').withdrawal.active, true);
  assert.equal(built.records.declarations.uses.every(row => row.kind === 'copy'), true);
  assert.equal(new Set(result.effects.map(row => row.key)).size, result.effects.length);
});

test('elephant 庇护: timing is cleared then factual timing restored → stable instance returns without stale activation', () => {
  const builder = borrowed({ timing: 8 }), first = evaluate(builder), initial = first.effects[0];
  assert.equal(playerResult(first).skillScore, 0);
  builder.withdraw('death:A');
  assert.equal(evaluate(builder).settlement.state, 'blocked');
  builder.record('eliminationRound', { playerId: 'A' }, { gameRound: 9 }, { id: 'corrected-death:A' });
  const restored = evaluate(builder);
  assert.equal(playerResult(restored).skillScore, 2);
  assert.equal(restored.effects[0].source.instanceId, initial.source.instanceId);
  assert.equal(restored.effects[0].key, initial.key);
  assert.equal(stored(builder.persisted()).facts.entries.find(row => row.id === 'death:A').status, 'withdrawn');
  assert.equal(stored(builder.persisted()).receipts.declarationReceipts.length, 0);
});

test('elephant architecture §15.6: all eight contracts and nine interaction entries → real interceptor checks execute without pending', () => {
  assert.deepEqual(new Set(suite.checks.map(row => row.category)), new Set(ANIMAL_CONTRACTS));
  assert.deepEqual(suite.pending, []);
  assert.deepEqual(suite.checks.filter(row => row.category === 'interactions').map(row => row.id),
    INTERACTION_CASES.map(id => `interaction:${id}`));
});

// 原公共来源表的三种来源，保留标题、实际物理输入与分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score elephant/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('elephant', source, { ruleSet });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `elephant/${source} final score`);
  });
}
