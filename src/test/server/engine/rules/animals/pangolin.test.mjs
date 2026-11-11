import test from 'node:test';
import assert from 'node:assert/strict';
import pangolin from '#server/engine/rules/animals/pangolin.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';

// 原公共来源表三条：持有者豁免仍含原生与复制者，不改变通知受众与最终分。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score pangolin/${source}: validated declarations and facts → settlement`, () => {
    const rules = createRuleSet([pangolin, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('pangolin', source, { ruleSet: rules });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `pangolin/${source} final score`);
    const notified = [...new Set((result.obligations ?? []).filter(row => row.kind === 'acknowledge'
      && String(row.instanceId ?? '').endsWith(':pangolin')).flatMap(row => row.audience ?? []))].sort();
    assert.deepEqual(notified, ids.filter(id => id !== 'A' && (source !== 'copy' || id !== 'B')));
  });
}
