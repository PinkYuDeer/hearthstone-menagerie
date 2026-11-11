import test from 'node:test';
import assert from 'node:assert/strict';
import bear from '#server/engine/rules/animals/bear.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import weasel from '#server/engine/rules/animals/weasel.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';

// 图鉴「巨型」：原公共来源表三种来源，保留原题、实际分数与声明时机门禁。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score bear/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = createRuleSet([bear, weasel, ...(source === 'copy' ? [parrot] : [])], { facts: FACT_DEFINITIONS });
    const s = sourceScoreFixture('bear', source, { ruleSet }).pick('C', 'weasel');
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `bear/${source} final score`);
    // 原时机门禁：局后窃取不能在局中发动，不以未加载动物造成的拒绝冒充此证明。
    assert.throws(() => s.request('C', { targetId: 'A' }, { id: 'early-weasel', stage: 'during' }), { status: 409 });
  });
}
