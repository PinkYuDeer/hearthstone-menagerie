import test from 'node:test';
import assert from 'node:assert/strict';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture, fixture as sourceFixture } from '#test/server/engine/rules/support/source-fixture.mjs';

// 图鉴「复制」：原生与共生沿原来源表复制 D 的鼠鼠，实际发动与分数断言不变。
for (const source of ['native', 'god']) {
  test(`animal source score parrot/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = createRuleSet([parrot, mouse], { facts: FACT_DEFINITIONS });
    const s = sourceScoreFixture('parrot', source, { ruleSet }).pick('D', 'mouse');
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { mode: 'copy', targetId: 'D' }, { id: 'parrot-grant', stage: 'pre' });
    s.request(actor, { mode: 'use', targetId: 'D' }, { id: 'use:parrot', stage: 'pre' });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 7, `parrot/${source} final score`);
  });
}

// 一局只发一只鹦鹉；保留原公共表自复制拒绝、发牌拒绝与基础名次分断言。
test('animal source score parrot/copy: a parrot cannot copy a parrot → validator rejects, native placement only', () => {
  const ruleSet = createRuleSet([parrot], { facts: FACT_DEFINITIONS });
  const s = sourceScoreFixture('parrot', 'native', { ruleSet });
  assert.throws(() => s.request('A', { mode: 'copy', targetId: 'A' }, { id: 'self-copy', stage: 'pre' }), { status: 400 });
  assert.throws(() => sourceFixture('parrot', 'copy', { ruleSet }), /dealt once/);
  const result = deriveScores(ruleSet, s.productRoom());
  assert.equal(result.settlement.state, 'ready');
  assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5);
});
