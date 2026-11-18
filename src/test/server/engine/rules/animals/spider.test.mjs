import { stored } from '#test/server/support/room-builder.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import spider from '#server/engine/rules/animals/spider.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Declarations, judge facts and combat registrations all use production validation.
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(spider);
const declarationRules = scoringRuleSet(spider, { opponents: [parrot, bear] });
const rulesFor = (opponents = []) => scoringRuleSet(spider, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ id: 'spider-score', matchRound,
  ruleSet: declarationRules, commandDefinitions: PLAYING_COMBAT_COMMANDS }).players(roster).rankings(roster);
const poison = (targetId = 'B') => base().pick('A', 'spider')
  .request('A', { targetId }, { id: 'poison', stage: 'pre' });
const terminal = (builder, value = 20) => builder.record('game.terminal', { kind: 'rules' }, { gameRound: value }, { id: 'terminal' });
const death = (builder, { id = 'death:B', killerId = 'C', victimId = 'B', gameRound = 10 } = {}) =>
  builder.record('kill', { victimId, gameRound }, { killerId, lethal: true }, { id });
const closure = (builder, { requestId = 'poison', playerId = 'B', fromRound = 1, throughRound = 20,
  complete = true } = {}) => builder.record('kill.coverage', { playerId, metric: 'kills', fromRound, throughRound },
  { closed: true, complete, noTrigger: false }, { id: `closure:${requestId}` });
const noKills = () => closure(terminal(poison()));
const native = () => death(terminal(poison()));
const borrowed = (gameRound, matchRound = 1) => closure(death(terminal(base(matchRound).god('spider', { bind: 'D' })
  .request('god', { targetId: 'B' }, { id: 'god-poison', stage: 'pre' })), { gameRound }),
{ requestId: 'god-poison', fromRound: matchRound === 1 ? 9 : 1 });
const copied = () => native().pick('D', 'parrot')
  .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy', stage: 'pre' })
  .request('D', { mode: 'use', targetId: 'B' }, { id: 'copy-poison', stage: 'pre' });
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const own = result => result.effects.filter(row => row.source.animalKey === 'spider');
const delta = (result, recipient, origin) => own(result).filter(row => row.recipient === recipient
  && (!origin || row.source.origin === origin)).reduce((sum, row) => sum + row.delta, 0);
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'spider', baseline: native,
  recipient: 'C', deltas: [spider.params.otherKillerPenalty] });

describeAnimal(spider, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { C: { skillScore: spider.params.otherKillerPenalty } } },
  dependencies: [{ kind: 'kill.cause', evidenceKinds: ['kill'], expected: result => assert.ok(result.needs.length) },
    { kind: 'kill', evidenceKinds: ['kill.coverage'], baseline: noKills }, { kind: 'game.terminal', baseline: noKills },
    { kind: 'eliminationRound', baseline: () => terminal(base(1).god('spider', { bind: 'D' })
      .request('god', { targetId: 'B' }, { id: 'god-poison', stage: 'pre' }))
      .record('eliminationRound', { playerId: 'B' }, { gameRound: 8 }, { id: 'early-death' }),
    baselineExpected: { state: 'ready' }, expected: result => {
      assert.equal(result.settlement.state, 'blocked');
      assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
    } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: copied, expected: result => {
      assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'C'), 2 * spider.params.otherKillerPenalty);
      assert.deepEqual(new Set(own(result).map(row => row.source.useId)), new Set(['poison', 'copy-poison']));
    } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => {
      assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'C'), 0);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(9),
      expected: result => assert.equal(delta(result, 'C'), spider.params.otherKillerPenalty) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2),
      expected: result => assert.equal(delta(result, 'C'), spider.params.otherKillerPenalty) },
  },
  privacy: [{ project: projectRoom, viewer: { playerId: 'C' },
    baseline: () => base().pick('A', 'spider').request('A', { targetId: 'B' }, { id: 'private-poison', stage: 'pre' }),
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }],
  withdrawal: [{ opponents: [parrot], baseline: copied, recordId: 'copy',
    expected: result => assert.equal(delta(result, 'C'), spider.params.otherKillerPenalty) },
  { recordId: 'poison', expected: result => { assert.equal(result.settlement.state, 'ready'); assert.deepEqual(own(result), []); } },
  { recordId: 'death:B', expected: result => { assert.equal(result.settlement.state, 'blocked');
    assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage')); } }],
});

test('spider 投毒: exactly one actual player including self → invalid targets reject without imposing a self-target ban', () => {
  assert.equal(spider.declare.targets.count, spider.params.targetCount); assert.equal(spider.declare.targets.allowSelf, true);
  for (const targetId of [undefined, null, '', 'outside', ['B']]) assert.throws(() => base().pick('A', 'spider')
    .request('A', { targetId }, { stage: 'pre' }), error => error.status === 400);
  const self = evaluate(death(terminal(poison('A')), { victimId: 'A', killerId: 'C' }));
  assert.equal(delta(self, 'C'), spider.params.otherKillerPenalty); assert.equal(delta(self, 'A'), 0);
});

test('spider 投毒: subject personally kills target → only its positive reward at the actual round', () => {
  const result = evaluate(death(terminal(poison()), { killerId: 'A' })), effect = own(result)[0];
  assert.equal(delta(result, 'A'), spider.params.selfKillReward); assert.equal(effect.round, 10);
  assert.equal(effect.source.useId, 'poison'); assert.equal(effect.key.includes(JSON.stringify(JSON.stringify(['kill', 'B', 10]))), true);
  const trace = result.settlement.trace.find(row => row.animalKey === 'spider');
  assert.equal(Object.hasOwn(trace, 'combatEventId'), false); assert.equal(Object.hasOwn(trace, 'battleReportId'), false);
});

test('spider 投毒: unrelated death, absent cause or another request closure → require actual window proof', () => {
  for (const builder of [terminal(poison()),
    death(terminal(poison()), { victimId: 'F' }), closure(terminal(poison()), { requestId: 'another-poison', playerId: 'F' })]) {
    const result = evaluate(builder); assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(own(result), []);
    assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  }
});

test('spider 投毒: complete own-window coverage → zero note; partial or incomplete proof remains unresolved', () => {
  const result = evaluate(noKills()); assert.equal(result.settlement.state, 'ready'); assert.equal(own(result)[0].kind, 'note');
  for (const fields of [{ throughRound: 19 }, { fromRound: 2 }, { complete: false }]) {
    const missing = evaluate(closure(terminal(poison()), fields)); assert.equal(missing.settlement.state, 'blocked');
    assert.deepEqual(own(missing), []); assert.ok(missing.needs.some(row => row.query.op === 'coverage'));
  }
});

test('spider 投毒: known true kill with unknown terminal → score at actual time without fabricating a final round', () => {
  const result = evaluate(native().withoutFacts('game.terminal'));
  assert.equal(result.settlement.state, 'ready'); assert.equal(delta(result, 'C'), spider.params.otherKillerPenalty);
  assert.equal(own(result)[0].round, 10);
});

test('spider 投毒: true target kill after the corrected terminal → no score until the terminal is extended', () => {
  const builder = closure(death(terminal(poison(), 9)));
  const before = builder.persisted(), clipped = evaluate(builder);
  assert.equal(clipped.settlement.state, 'ready'); assert.equal(delta(clipped, 'C'), 0);
  assert.equal(own(clipped)[0].kind, 'note'); assert.deepEqual(builder.persisted(), before);
  const extended = evaluate(builder.withoutFacts('game.terminal')
    .record('game.terminal', { kind: 'rules' }, { gameRound: 20 }, { id: 'corrected-terminal' }));
  assert.equal(delta(extended, 'C'), spider.params.otherKillerPenalty);
  assert.equal(own(extended)[0].round, 10);
});

test('spider 投毒: real target protection at the kill round → no poison score; earlier kills and other recipients remain independent', () => {
  const protectedTarget = evaluate(native().pick('B', 'bear'), [bear]);
  assert.equal(protectedTarget.settlement.state, 'ready'); assert.equal(delta(protectedTarget, 'C'), 0);
  assert.equal(own(protectedTarget)[0].kind, 'note');
  const firstGame = () => base(1).pick('A', 'spider').request('A', { targetId: 'B' }, { id: 'poison', stage: 'pre' })
    .god('bear', { bind: 'B' });
  const early = evaluate(death(terminal(firstGame()), { gameRound: 8 }), [bear]);
  const late = evaluate(death(terminal(firstGame()), { gameRound: 9 }), [bear]);
  assert.equal(delta(early, 'C'), spider.params.otherKillerPenalty); assert.equal(delta(late, 'C'), 0);
});

test('spider production registrations: two independent approved kill sources → conflicting attribution retains both references', () => {
  const builder = terminal(poison());
  for (const killerId of ['C', 'D']) builder.command('record_combat', { killerId, victimId: 'B', gameRound: 10, lethal: true });
  const room = builder.productRoom(), before = structuredClone(room), result = deriveScores(ruleSet, room);
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(own(result), []);
  const disputed = result.needs.find(row => row.state === 'conflict' && row.query.kind === 'kill.cause');
  assert.ok(disputed);
  assert.deepEqual(new Set(disputed.refs.map(ref => ref.identity.eventId)), new Set(stored(room).facts.combatEvents.map(row => row.id)));
  assert.equal(disputed.refs.length, 2);
  assert.deepEqual(room, before);
});

test('spider review inputs: current declared victim and projected obligation target remain separate read-only coordinates', () => {
  const use = { payload: { targetId: 'B' } }, content = { targetId: 'C' };
  const before = structuredClone({ use, content });
  assert.deepEqual(spider.records.reviewInputs({}, use, { content }), { killKey: { victimId: 'B' }, targetId: 'C' });
  assert.deepEqual({ use, content }, before);
});

// 原公共来源表的三种来源：保留原标题、真实声明与该动物实际积分断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score spider/${source}: validated declarations and facts → settlement`, () => {
    const rules = scoringRuleSet(spider, { opponents: source === 'copy' ? [parrot] : [] });
    const s = sourceScoreFixture('spider', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...{ targetId: 'D' }, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:spider', stage: 'pre' });
    // 公共原例中 D 在第 12 回合真实死亡；更正夹具基础时点后写同一物理击杀。
    s.revise('fact:eliminationRound:{"playerId":"D"}', { playerId: 'D' }, { gameRound: 12 });
    s.record('kill', { victimId: 'D', gameRound: 12 },
      { killerId: 'A', lethal: true, alivePlayerIds: ids.filter(id => id !== 'D') });
    s.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: false }, { id: 'coverage:A:kills' });
    s.record('kill.coverage', { playerId: 'D', metric: 'kills', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: true }, { id: 'coverage:D:kills' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 6, `spider/${source} final score`);
  });
}
