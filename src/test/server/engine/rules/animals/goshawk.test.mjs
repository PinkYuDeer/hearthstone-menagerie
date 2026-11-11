import test from 'node:test';
import assert from 'node:assert/strict';
import goshawk from '#server/engine/rules/animals/goshawk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';

// 原公共来源表三条：全八人初甲、明确终局和原通知受众断言保留，不补造护甲。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score goshawk/${source}: validated declarations and facts → settlement`, () => {
    const rules = createRuleSet([goshawk, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('goshawk', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:goshawk', stage: 'pre' });
    s.record('armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'A' ? 0 : 10])) });
    s.record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `goshawk/${source} final score`);
    const notified = [...new Set((result.obligations ?? []).filter(row => row.kind === 'acknowledge'
      && String(row.instanceId ?? '').endsWith(':goshawk')).flatMap(row => row.audience ?? []))].sort();
    assert.deepEqual(notified, ids.filter(id => id !== 'A'));
  });
}
