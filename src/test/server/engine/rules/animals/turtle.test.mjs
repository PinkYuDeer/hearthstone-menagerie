import test from 'node:test';
import assert from 'node:assert/strict';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import weasel from '#server/engine/rules/animals/weasel.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';

// 图鉴「玄甲回响」：原公共来源表三种来源，保留实际分数与归零 trace 断言。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score turtle/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = createRuleSet([turtle, weasel, ...(source === 'copy' ? [parrot] : [])], { facts: FACT_DEFINITIONS });
    const s = sourceScoreFixture('turtle', source, { ruleSet }).pick('C', 'weasel');
    s.request('C', { targetId: 'A' }, { id: 'use:weasel-C', stage: 'post' });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `turtle/${source} final score`);
    assert.ok(result.settlement.results.find(row => row.playerId === 'A').trace.some(entry => entry.turtleAdjusted && entry.delta === 0));
  });
}

// 冻结归档成就：直接测试本体回调，不加载其他成就或重算评分。
test('turtle achievement: reflection parity saves actual negative scores once, immunity and a later protection cannot claim them', () => {
  const instance = { instanceId: 'native-protection', subject: 'A', origin: 'native' };
  const trace = [
    { turtleAdjusted: true, delta: 0, attemptedDelta: -1, effectRound: 9 },
    { turtleAdjusted: true, delta: 0, attemptedDelta: 2, originalDelta: 2,
      reflected: true, reflectedByRequestIds: ['one'], effectRound: 10 },
  ];
  const context = { declaration: null, instance, review: null, data: {}, result: {}, fromRound: 9, finalRound: 20,
    activeUses: [{ declaration: null, instance, review: null, animalKey: 'turtle', state: { effectStartRound: 1 } }], ownerName: 'Turtle#1',
    helpers: { finite: value => typeof value === 'number' && Number.isFinite(value), recipientTrace: () => trace } };
  const expected = [{ name: 'Turtle#1', id: 'turtle_breath' }];
  assert.deepEqual(turtle.achievements.forUse(context), expected);
  trace[1].reflectedByRequestIds.push('two');
  assert.deepEqual(turtle.achievements.forUse(context), []);
  trace[1].reflectedByRequestIds.pop();
  trace[0].immune = true;
  assert.deepEqual(turtle.achievements.forUse(context), []);
  trace[0].immune = false;
  const borrowed = { instanceId: 'borrowed', subject: 'A', origin: 'symbiosis' };
  context.activeUses.push({ declaration: null, instance: borrowed, review: null, animalKey: 'turtle', state: { effectStartRound: 9 } });
  assert.deepEqual(turtle.achievements.forUse({ ...context, instance: borrowed }), []);
  assert.deepEqual(turtle.achievements.forUse({ ...context, data: { targetId: 'B' } }), []);
  assert.deepEqual(turtle.achievements.forUse({ ...context, finalRound: 9 }), []);
});
