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
