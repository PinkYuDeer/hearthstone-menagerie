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

// 图鉴 1107：“赛前申报「鹰眼」并选择限制方向（高于或低于你）……英雄初始护甲严格高于（或低于）你的玩家，
// 本局至多使用两次黑暗之赐；相同者及另一方向的玩家不受限制。”复制与共生按复制者、共生者的护甲并自选方向。
const mixedArmor = { A: 5, B: 10, C: 10, D: 5, E: 0, F: 0, G: 0, H: 0 };
const directionRows = [
  { payload: { armorDirection: 'higher' }, restricted: ['B', 'C'] },
  { payload: { armorDirection: 'lower' }, restricted: ['E', 'F', 'G', 'H'] },
  { payload: {}, restricted: ['B', 'C'] },
];
for (const source of ['native', 'copy', 'god']) for (const { payload, restricted } of directionRows) {
  const label = payload.armorDirection ?? '未填（按高于）';
  test(`goshawk/${source} 方向 ${label} → 只限制初始护甲严格${restricted.includes('B') ? '高于' : '低于'}主体者，相同者不受限`, () => {
    const rules = createRuleSet([goshawk, ...(source === 'copy' ? [parrot] : [])],
      { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
    const s = sourceScoreFixture('goshawk', source, { ruleSet: rules });
    s.request(source === 'god' ? 'god' : 'A', { ...(source === 'copy' ? { mode: 'use' } : {}), ...payload },
      { id: 'use:goshawk', stage: 'pre' });
    s.record('armor.initial', {}, { initialArmorByPlayer: mixedArmor });
    s.record('game.terminal', { kind: 'rules' }, { gameRound: 20 });
    const result = deriveScores(rules, s.productRoom());
    const constrained = [...new Set(result.effects.filter(row => row.kind === 'constraint'
      && row.source.animalKey === 'goshawk').map(row => row.recipient))].sort();
    assert.deepEqual(constrained, restricted);
    const notified = [...new Set((result.obligations ?? []).filter(row => row.kind === 'acknowledge'
      && String(row.instanceId ?? '').endsWith(':goshawk')).flatMap(row => row.audience ?? []))].sort();
    assert.deepEqual(notified, restricted);
  });
}
