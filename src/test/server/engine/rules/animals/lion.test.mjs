import test from 'node:test';
import assert from 'node:assert/strict';
import lion from '#server/engine/rules/animals/lion.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, ids, order } from '#test/server/engine/rules/support/source-fixture.mjs';

// 原公共来源表三条：声明、完整存活榜、最终分与裁决对象断言均保留。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score lion/${source}: validated declarations and facts → settlement`, () => {
    const rules = createRuleSet([lion, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('lion', source, { ruleSet: rules });
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { gameRound: 10, ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:lion', stage: 'during' });
    s.record('board.recruitStart', { gameRound: 11 }, { players: order.map((seat, index) =>
      ({ playerId: ids[seat], place: index + 1, health: 30 })) });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5, `lion/${source} final score`);
    assert.ok(result.effects.some(row => row.kind === 'constraint' && row.source?.animalKey === 'lion' && row.recipient === 'H'));
  });
}
