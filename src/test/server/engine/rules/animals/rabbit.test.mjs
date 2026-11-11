import test from 'node:test';
import assert from 'node:assert/strict';
import rabbit from '#server/engine/rules/animals/rabbit.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';

// 原公共来源表三条：下一回合必升、全部受众回执名单与原最终分断言保留。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score rabbit/${source}: validated declarations and facts → settlement`, () => {
    const rules = createRuleSet([rabbit, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('rabbit', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { effectiveRound: 4, gameRound: 3, ...(source === 'copy' ? { mode: 'use' } : {}) },
      { id: 'use:rabbit', stage: 'during' });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `rabbit/${source} final score`);
    const notified = [...new Set((result.obligations ?? []).filter(row => row.kind === 'acknowledge'
      && String(row.instanceId ?? '').endsWith(':rabbit')).flatMap(row => row.audience ?? []))].sort();
    assert.deepEqual(notified, ids);
  });
}
