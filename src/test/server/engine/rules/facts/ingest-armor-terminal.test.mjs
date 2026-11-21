import test from 'node:test';
import assert from 'node:assert/strict';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { query, result, apply } from '#test/server/support/ingest-cases/ingest-battle-result.mjs';

const armor = s => roomFacts(s).get('armor.terminal', query(s));

test('终局护甲：本人伴侣在战果出来时读到的本人英雄护甲成为这一回合的战斗结束护甲', () => {
  const s = extractionScenario('deer-playing');
  apply(s, { events: [result({ localArmor: 7 })] });
  assert.deepEqual([armor(s).state, armor(s).value], ['known', { armor: 7, playerId: s.id(0), gameRound: 4 }]);
  apply(s, { events: [result({ localArmor: 0, outcome: 'loss' })] });
  assert.deepEqual(armor(s).value, { armor: 0, playerId: s.id(0), gameRound: 4 });
});

test('终局护甲：没读到护甲、战果未证实或不在战斗阶段，都不产生自动值', () => {
  for (const event of [result(), result({ localArmor: 7, issues: ['coverage_gap'] }),
    { ...result({ localArmor: 7 }), phase: 'recruit' }, result({ localArmor: 7, round: 5 })]) {
    const s = extractionScenario('deer-playing');
    apply(s, { events: [event] });
    assert.notEqual(armor(s).state, 'known', JSON.stringify(event));
  }
});
