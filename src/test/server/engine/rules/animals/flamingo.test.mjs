import { stored } from '#test/server/support/room-builder.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { sourceScoreFixture, ids as sourceIds } from '#test/server/engine/rules/support/source-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import flamingo from '#server/engine/rules/animals/flamingo.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { describeAnimal } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Production fact/declaration handlers on explicit scoring fixtures, not a public-room lifecycle.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(flamingo);
const rulesFor = (opponents = []) => scoringRuleSet(flamingo, { opponents, facts: ruleSet.facts });
const declarationRules = scoringRuleSet(flamingo, { opponents: [parrot] });
const base = (matchRound = 2) => scenario({ matchRound, ruleSet: declarationRules })
  .players(ids).rankings(ids);
const declaration = () => base().pick('A', 'flamingo').request('A', { targetId: 'B' }, { id: 'flame', stage: 'pre' });
const terminal = builder => builder.record('game.terminal', { kind: 'rules' }, { gameRound: 20 }, { id: 'terminal' });
const eventId = (victimId, gameRound) => JSON.stringify(['kill', victimId, gameRound]);
const kill = (builder, victimId = 'C', gameRound = 10, killerId = 'B') => builder.record('kill',
  { victimId, gameRound }, { killerId, lethal: true }, { id: `kill:${victimId}` });
const coverage = (builder, first = 1, last = 20, id = 'closed') => builder.record('kill.coverage',
  { playerId: 'B', metric: 'kills', fromRound: first, throughRound: last },
  { closed: true, complete: true, noTrigger: false }, { id });
const native = () => kill(terminal(declaration()));
const zero = () => coverage(terminal(declaration()));
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const effects = result => result.effects.filter(row => row.source.animalKey === 'flamingo');
const delta = (result, id) => effects(result).filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);
const borrowed = (gameRound, matchRound = 1) => coverage(kill(terminal(base(matchRound).god('flamingo', { bind: 'D' })
  .request('god', { targetId: 'B' }, { id: 'god-flame', stage: 'pre' })), 'C', gameRound),
matchRound === 1 ? 9 : 1, 20, 'god-closed');
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'flamingo', baseline: native,
  recipient: 'A', deltas: [flamingo.params.killReward] });

describeAnimal(flamingo, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: flamingo.params.killReward } } },
  dependencies: [{ kind: 'kill' }, { kind: 'game.terminal', baseline: zero },
    { kind: 'eliminationRound', baseline: () => coverage(declaration()).record('eliminationRound', { playerId: 'B' }, { gameRound: 10 },
      { id: 'target-death' }), expected: result => {
      assert.equal(delta(result, 'A'), 0);
      assert.ok(result.needs.some(row => row.query.kind === 'game.terminal'));
    } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot')
      .request('D', { mode: 'copy', targetId: 'A' }, { id: 'copy', stage: 'pre' })
      .request('D', { mode: 'use', targetId: 'B' }, { id: 'copied-flame', stage: 'pre' }), expected: result => {
      assert.equal(delta(result, 'A'), flamingo.params.killReward); assert.equal(delta(result, 'D'), flamingo.params.killReward);
    } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => {
      assert.equal(delta(result, 'D'), flamingo.params.zeroKillPenalty);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(9),
      expected: result => assert.equal(delta(result, 'D'), flamingo.params.killReward) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2),
      expected: result => assert.equal(delta(result, 'D'), flamingo.params.killReward) },
  }, privacy: [{ project: projectRoom, viewer: { playerId: 'C' }, assert: value => {
    assert.equal(JSON.stringify(value).includes('"targetId":"B"'), false);
  } }], withdrawal: [{ recordId: 'flame', expected: result => assert.equal(effects(result).length, 0) }],
});

test('flamingo D7: rankings without complete kill evidence → no penalty and an explicit coverage need', () => {
  const result = evaluate(terminal(declaration()));
  assert.equal(result.settlement.state, 'blocked'); assert.equal(delta(result, 'A'), 0);
  assert.ok(result.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  assert.equal(evaluate(zero()).settlement.state, 'ready');
  assert.equal(delta(evaluate(zero()), 'A'), flamingo.params.zeroKillPenalty);
});

test('flamingo 无战斗回合：招募阶段死亡由本局记录淘汰，不生成战斗类事实；登记通用击杀范围后得出结果', () => {
  const builder = declaration().record('eliminationRound', { playerId: 'B' }, { gameRound: 7 }, { id: 'death:B' });
  const blocked = evaluate(builder);
  assert.equal(blocked.settlement.state, 'blocked');
  assert.ok(blocked.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  const kinds = new Set(stored(builder.persisted()).facts.entries.filter(row => row.status === 'accepted').map(row => row.kind));
  for (const kind of ['kill', 'damage', 'battle.result']) assert.equal(kinds.has(kind), false, kind);
  assert.equal(kinds.has('eliminationRound'), true);
  const covered = coverage(builder, 1, 7, 'closed:7');
  const result = evaluate(covered);
  assert.equal(result.settlement.state, 'ready');
  assert.equal(delta(result, 'A'), flamingo.params.zeroKillPenalty);
  assert.equal(effects(result).length, 1);
});

test('flamingo 图鉴: target kills the manipulator → all eligible kill rewards are shared including later kills', () => {
  const input = kill(kill(native(), 'A', 12), 'E', 15), result = evaluate(input);
  const share = 3 * flamingo.params.killReward / flamingo.params.shareDivisor;
  assert.equal(delta(result, 'A'), share); assert.equal(delta(result, 'B'), share);
  assert.equal(effects(result).length, 6); assert.equal(effects(result).every(row => row.flamingoShared), true);
  assert.deepEqual(new Set(result.settlement.trace.map(row => row.combatEventId)),
    new Set([eventId('C', 10), eventId('A', 12), eventId('E', 15)]));
  assert.equal(result.settlement.trace.every(row => row.flamingoShared === true), true);
});

test('flamingo 图鉴: known bear target protection → kills are excluded before reward and sharing', () => {
  const result = evaluate(coverage(native().pick('B', 'bear')), [bear]);
  assert.equal(delta(result, 'A'), flamingo.params.zeroKillPenalty);
  assert.equal(effects(result).some(row => row.combatEventId), false);
});

// 原公共来源表三种来源归位，保留标题、物理事实与实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score flamingo/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('flamingo', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', { targetId: 'D', ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:flamingo', stage: 'pre' });
    // 原公共案例中E在第12回合出局；更正基础夹具的第20回合，避免制造矛盾死亡证据。
    const death = stored(s.input).facts.entries.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'E');
    s.revise(death.id, death.key, { gameRound: 12 });
    s.record('kill', { victimId: 'E', gameRound: 12 },
      { killerId: 'D', lethal: true, alivePlayerIds: sourceIds.filter(id => id !== 'E') });
    s.record('kill.coverage', { playerId: 'D', metric: 'kills', fromRound: 1, throughRound: 20 },
      { closed: true, complete: true, noTrigger: false }, { id: 'coverage:D:kills' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 6.5, `flamingo/${source} final score`);
  });
}

// 成就最低层：归档击杀必须join同次操纵明细，不从总分推测来源。
test('flamingo归档成就：三名实际被目标击杀者均关联有效明细才授予', () => {
  const events = ['C', 'D', 'E'].map((victimId, index) => ({ id: `archive-flame-${index}`, killerId: 'B',
    victimId, gameRound: 9 + index, lethal: true }));
  const trace = events.map(event => ({ combatEventId: event.id, effectRound: event.gameRound,
    label: `火烈鸟·操纵：第 ${event.gameRound}回合目标真正击杀` }));
  const declaration = submittedUse({ id: 'archive-flamingo', playerId: 'A', animalKey: 'flamingo', payload: { targetId: 'B' } });
  const context = { results: new Map(ids.map(playerId => [playerId, { playerId }])), declaration,
    instance: { instanceId: 'native-flamingo', subject: 'A', origin: 'native' }, review: { id: declaration.id, status: 'approved' },
    data: declaration.payload, trace, fromRound: 9, finalRound: 11, ownerName: 'ArchiveFlamingo',
    helpers: { combatEvents: events } };
  assert.deepEqual(flamingo.achievements.forUse(context), [{ name: 'ArchiveFlamingo', id: 'mastermind_flamingo' }]);
  assert.deepEqual(flamingo.achievements.forUse({ ...context, trace: trace.slice(0, 2) }), []);
  assert.deepEqual(flamingo.achievements.forUse({ ...context, finalRound: 10 }), []);
  assert.deepEqual(flamingo.achievements.forUse({ ...context, helpers: {
    combatEvents: events.map((event, index) => index ? event : { ...event, victimId: 'D' }),
  } }), []);
});
