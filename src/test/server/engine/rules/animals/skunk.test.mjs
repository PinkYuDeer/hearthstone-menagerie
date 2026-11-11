import test from 'node:test';
import assert from 'node:assert/strict';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import weasel from '#server/engine/rules/animals/weasel.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { sourceScoreFixture } from '#test/server/engine/rules/support/source-fixture.mjs';

// 图鉴「反弹」：原公共来源表三种来源，保留本体分享和目标的实际分数。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score skunk/${source}: validated declarations and facts → settlement`, () => {
    const ruleSet = createRuleSet([skunk, weasel, ...(source === 'copy' ? [parrot] : [])], { facts: FACT_DEFINITIONS });
    const s = sourceScoreFixture('skunk', source, { ruleSet }).pick('C', 'weasel');
    const actor = source === 'god' ? 'god' : 'A';
    s.request(actor, { targetId: 'D', ...(source === 'copy' ? { mode: 'use' } : {}) }, { id: 'use:skunk', stage: 'pre' });
    s.request('C', { targetId: 'D' }, { id: 'use:weasel-C', stage: 'post' });
    const result = deriveScores(ruleSet, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 5.5, `skunk/${source} final score`);
    assert.equal(result.settlement.results.find(row => row.playerId === 'D').finalScore, 8);
  });
}
