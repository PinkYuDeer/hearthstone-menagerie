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
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Pure authored adapter boundary; actual records and approval use public commands below.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = scoringRuleSet(flamingo);
const rulesFor = (opponents = []) => scoringRuleSet(flamingo, { opponents, facts: ruleSet.facts });
const base = (matchRound = 2) => scenario({ matchRound }).players(ids).rankings(ids);
const declaration = () => base().pick('A', 'flamingo').declare('A', { targetId: 'B' }, { id: 'flame', status: 'approved' });
const terminal = builder => builder.fact('game.terminal', { kind: 'rules' }, 20, { id: 'terminal' });
const kill = (builder, victimId = 'C', gameRound = 10, killerId = 'B') => builder.fact('kill',
  { id: `kill:${victimId}`, killerId, victimId, gameRound },
  { id: `kill:${victimId}`, killerId, victimId, gameRound, lethal: true }, { id: `kill:${victimId}`, op: 'list' });
const coverage = builder => builder.fact('kill', { playerId: 'B', metric: 'kills' },
  { closed: true, complete: true, fromRound: 1, throughRound: 20 }, { id: 'closed', op: 'coverage' });
const native = () => kill(terminal(declaration()));
const zero = () => coverage(terminal(declaration()));
const evaluate = (builder, opponents = []) => runPipeline(builder.build(rulesFor(opponents)));
const effects = result => result.effects.filter(row => row.source.animalKey === 'flamingo');
const delta = (result, id) => effects(result).filter(row => row.recipient === id).reduce((sum, row) => sum + row.delta, 0);
const borrowed = (gameRound, matchRound = 1) => kill(terminal(base(matchRound).god('flamingo', { bind: 'D' })
  .declare('god', { targetId: 'B' }, { id: 'god-flame', status: 'approved' })), 'C', gameRound)
  .fact('kill', { playerId: 'B', metric: 'kills' }, { closed: true, complete: true,
    fromRound: matchRound === 1 ? 9 : 1, throughRound: 20 }, { id: 'god-closed', op: 'coverage' });
const interactions = scoringInteractionMatrix({ opponents: { bear, turtle, skunk, parrot }, animalKey: 'flamingo', baseline: native,
  recipient: 'A', deltas: [flamingo.params.killReward] });

describeAnimal(flamingo, { ruleSet, baseline: native,
  expected: { state: 'ready', results: { A: { skillScore: flamingo.params.killReward } } },
  dependencies: [{ kind: 'kill' }, { kind: 'game.terminal', baseline: zero },
    { kind: 'eliminationRound', baseline: () => coverage(declaration()).fact('eliminationRound', { playerId: 'B' }, 10,
      { id: 'target-death' }), expected: result => {
      assert.equal(delta(result, 'A'), 0);
      assert.ok(result.needs.some(row => row.query.kind === 'game.terminal'));
    } }],
  matrix: { ...interactions,
    copy: { opponents: [parrot], status: 'enabled', baseline: () => native().pick('D', 'parrot').copy('D', 'A', { id: 'copy', status: 'approved' })
      .declare('D', { targetId: 'B' }, { id: 'copied-flame', status: 'approved' }), expected: result => {
      assert.equal(delta(result, 'A'), flamingo.params.killReward); assert.equal(delta(result, 'D'), flamingo.params.killReward);
    } },
    god8: { status: 'enabled', baseline: () => borrowed(8), expected: result => {
      assert.equal(delta(result, 'D'), flamingo.params.zeroKillPenalty);
    } },
    god9: { status: 'enabled', baseline: () => borrowed(9), expected: result => assert.equal(delta(result, 'D'), flamingo.params.killReward) },
    godLater: { status: 'enabled', baseline: () => borrowed(3, 2), expected: result => assert.equal(delta(result, 'D'), flamingo.params.killReward) },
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
  const builder = declaration().fact('eliminationRound', { playerId: 'B' }, 7, { id: 'death:B' });
  const blocked = evaluate(builder);
  assert.equal(blocked.settlement.state, 'blocked');
  assert.ok(blocked.needs.some(row => row.query.kind === 'kill' && row.query.op === 'coverage'));
  const kinds = new Set(builder.persisted().current.scenarioFacts.map(row => row.kind));
  for (const kind of ['kill', 'damage', 'battle.result']) assert.equal(kinds.has(kind), false, kind);
  assert.equal(kinds.has('eliminationRound'), true);
  const covered = builder.fact('kill', { playerId: 'B', metric: 'kills' },
    { closed: true, complete: true, fromRound: 1, throughRound: 7 }, { id: 'closed:7', op: 'coverage' });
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
  assert.deepEqual(new Set(result.settlement.trace.map(row => row.combatEventId)), new Set(['kill:C', 'kill:A', 'kill:E']));
  assert.equal(result.settlement.trace.every(row => row.flamingoShared === true), true);
});

test('flamingo 图鉴: known bear target protection → kills are excluded before reward and sharing', () => {
  const result = evaluate(coverage(native().pick('B', 'bear')), [bear]);
  assert.equal(delta(result, 'A'), flamingo.params.zeroKillPenalty);
  assert.equal(effects(result).some(row => row.combatEventId), false);
});

test('flamingo 图鉴: God predeclared target later becomes its host → preserve declaration with an inactive note', () => {
  const game = publicCombatGame({ godAnimal: 'flamingo', godHost: 2 });
  const requestId = game.declare(0, { targetId: game.ids[2] }, { god: true });
  game.start(); game.bind(); game.rankings();
  const result = deriveScores(ruleSet, game.room());
  const own = effects(result).filter(row => row.source.useId === requestId);
  assert.equal(game.room().current.skills.find(row => row.id === requestId).declaredBeforeBinding, true);
  assert.equal(own[0].kind, 'note');
  assert.equal(delta(result, game.ids[2]), 0);
  assert.equal(result.needs.some(row => row.source.useId === requestId), false);
});

test('flamingo public evidence: target kills source then another player → both participants share actual events after source death', () => {
  const game = publicCombatGame({ picks: { 0: 'flamingo' } });
  const requestId = game.declare(0, { targetId: game.ids[2] }); game.start();
  const first = game.combat(2, 0, 10), later = game.combat(2, 3, 12); game.rankings();
  const before = structuredClone(game.room()), result = deriveScores(ruleSet, game.room());
  const own = effects(result).filter(row => row.source.useId === requestId);
  assert.equal(own.length, 4); assert.deepEqual(new Set(own.map(row => row.combatEventId)), new Set([first, later]));
  assert.deepEqual(new Set(own.map(row => row.recipient)), new Set([game.ids[0], game.ids[2]]));
  assert.deepEqual(game.room(), before);
});

// 原公共来源表三种来源归位，保留标题、物理事实与实际分数断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score flamingo/${source}: validated declarations and facts → settlement`, () => {
    const rules = rulesFor(source === 'copy' ? [parrot] : []);
    const s = sourceScoreFixture('flamingo', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', { targetId: 'D', ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:flamingo', stage: 'pre' });
    // 原公共案例中E在第12回合出局；更正基础夹具的第20回合，避免制造矛盾死亡证据。
    const death = s.input.current.ruleFacts.find(row => row.kind === 'eliminationRound' && row.key.playerId === 'E');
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
