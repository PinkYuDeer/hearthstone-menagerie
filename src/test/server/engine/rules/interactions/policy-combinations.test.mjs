import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAnimals } from '#server/engine/rules/animal-registry.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScoreFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';

// Each production animal's own interaction policies against bear (巨型) and skunk (反弹), one row per situation.
// Expectations come from the catalog: bear「免疫所有作用于自己的动物技能，包括场内限制、技能加分和扣分；不能被选择为技能效果的作用目标」,
// skunk「指定场内效果反转」, parrot「不能复制自己或鹦鹉」, plus each animal's own text quoted in its row.
const rules = (...keys) => createRuleSet(loadAnimals([...new Set(keys)]),
  { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
const evaluate = (builder, ruleSet) => runPipeline(builder.build(ruleSet));

// 熊：「「连锁」「投毒」「窃取」「反弹」等不能选择受巨型保护者为技能作用目标」; 鸳鸯 also confirmed 2026-11-14.
const TARGETED = [
  { animalKey: 'deer', stage: 'pre', payload: target => ({ targetId: target }) },
  { animalKey: 'flamingo', stage: 'pre', payload: target => ({ targetId: target }) },
  { animalKey: 'mandarin-duck', stage: 'pre', payload: target => ({ targetId: target }) },
  { animalKey: 'mouse', stage: 'pre', payload: target => ({ targetId: target }) },
  { animalKey: 'spider', stage: 'pre', payload: target => ({ targetId: target }) },
  { animalKey: 'weasel', stage: 'post', payload: target => ({ targetId: target }) },
  { animalKey: 'wolf', stage: 'pre', payload: target => ({ targetIds: [target, 'D', 'E'] }) },
];
for (const { animalKey, stage, payload } of TARGETED) {
  test(`${animalKey} names a player protected by bear → declaration refused; an unprotected player is accepted`, () => {
    const ruleSet = rules(animalKey, 'bear');
    const setup = () => scenario({ ruleSet }).players().rankings(ids).pick('A', animalKey).pick('B', 'bear');
    assert.throws(() => setup().request('A', payload('B'), { id: 'protected', stage }), { status: 409 });
    assert.doesNotThrow(() => setup().request('A', payload('C'), { id: 'open', stage }));
  });
}

/** A restriction's own effects, after interception. */
const restrictions = (result, animalKey) => result.effects.filter(effect => effect.kind === 'constraint'
  && effect.source.animalKey === animalKey);
const reflect = (builder, target) => builder.pick('G', 'skunk').request('G', { targetId: target }, { id: 'reflect', stage: 'pre' });
// A holds the animal (seat order B D C A E F G H); `use` makes its declaration and the facts it reads; `affected` is reached.
const RESTRICTIONS = [
  { animalKey: 'cat', affected: 'C', reflected: { rule: 'tavern.mustUpgrade', recipient: 'C' },
    use: s => s.request('A', { effectiveRound: 4, gameRound: 3 }, { id: 'use', stage: 'during' }) },
  { animalKey: 'rabbit', affected: 'C', reflected: { rule: 'tavern.noUpgrade', recipient: 'C' },
    use: s => s.request('A', { effectiveRound: 4, gameRound: 3 }, { id: 'use', stage: 'during' }) },
  { animalKey: 'pangolin', affected: 'C', reflected: { rule: 'minion.mustPlay', recipient: 'C' }, use: s => s },
  { animalKey: 'fox', affected: 'C', reflected: { rule: 'board.maxMinions', recipient: 'A' },
    use: s => s.request('A', { effectiveRound: 4, gameRound: 3 }, { id: 'use', stage: 'during' })
      .record('opponent.actual', { playerId: 'A', gameRound: 4 }, { opponentId: 'C', corpse: false }) },
  { animalKey: 'goshawk', affected: 'C', reflected: { rule: 'darkGift.maxUses', recipient: 'A' },
    use: s => s.request('A', {}, { id: 'use', stage: 'pre' }).record('game.terminal', { kind: 'rules' }, { gameRound: 20 })
      .record('armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, id === 'A' ? 0 : 10])) }) },
  // 狮子：「熊免疫不改选其他人，反弹后继续核对实际作用人的免疫」; H is last on the round-11 board.
  { animalKey: 'lion', affected: 'H', reflected: { rule: 'elimination.adjudicate', recipient: 'A' },
    use: s => s.request('A', { gameRound: 10 }, { id: 'use', stage: 'during' }).record('board.recruitStart', { gameRound: 11 },
      { players: ['B', 'D', 'C', 'A', 'E', 'F', 'G', 'H'].map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) }) },
];
for (const { animalKey, affected, use } of RESTRICTIONS) {
  test(`${animalKey} restriction reaches a player protected by bear → that player's restriction is immune, nobody else is chosen`, () => {
    const ruleSet = rules(animalKey, 'bear'), recipients = result => restrictions(result, animalKey).map(effect => effect.recipient);
    const open = evaluate(use(sourceScoreFixture(animalKey, 'native', { ruleSet })), ruleSet);
    const result = evaluate(use(sourceScoreFixture(animalKey, 'native', { ruleSet }).pick(affected, 'bear')), ruleSet);
    assert.ok(recipients(open).includes(affected));
    assert.deepEqual(recipients(result), recipients(open));
    for (const effect of restrictions(result, animalKey)) assert.equal(effect.immune === true, effect.recipient === affected);
  });
}
for (const { animalKey, affected, reflected, use } of RESTRICTIONS) {
  test(`${animalKey} restriction reaches a player under skunk → it is reversed: ${reflected.rule} on ${reflected.recipient}`, () => {
    const ruleSet = rules(animalKey, 'skunk');
    const result = evaluate(use(reflect(sourceScoreFixture(animalKey, 'native', { ruleSet }), affected)), ruleSet);
    const reached = restrictions(result, animalKey).filter(effect => (effect.originalRecipient ?? effect.recipient) === affected);
    assert.ok(reached.length > 0);
    for (const effect of reached) {
      assert.equal(effect.reflected, true);
      assert.deepEqual({ rule: effect.rule, recipient: effect.recipient }, reflected);
    }
  });
}

// God bear bound to the skill's own holder (game two, from round 1): the holder's own effects are protected too.
const SYMBIOTIC_BEAR = [
  // 百灵鸟：「吟唱给你和目标的两条分分别属于各自的技能分」.
  { animalKey: 'lark', situation: 'its holder sings for D', result: 'the holder\'s song score is immune, D\'s is not',
    opponents: [], use: s => s.request('A', { targetId: 'D' }, { id: 'song', stage: 'pre' })
      .record('game.terminal', { kind: 'rules' }, { gameRound: 20 }),
    expected: result => {
      const own = result.effects.filter(effect => effect.kind === 'score' && effect.source.animalKey === 'lark');
      assert.deepEqual(own.map(effect => [effect.recipient, effect.immune === true]).sort(), [['A', true], ['D', false]]);
    } },
  // 电鳗：「反弹奇数层使麻痹与对已申报技能的打断改由发动麻痹者本人承担」.
  { animalKey: 'electric-eel', situation: 'skunk reflects its paralysis of B', result: 'the paralysis lands on the holder and is immune',
    opponents: ['skunk'], use: s => s.record('game.clock', {}, { gameRound: 4, phase: 'combat' }, { id: 'clock' })
      .pick('D', 'skunk').request('D', { targetId: 'B' }, { id: 'reflect', stage: 'pre' })
      .request('A', { gameRound: 4, targetId: 'B' }, { id: 'paralysis', stage: 'during' })
      .revise('clock', {}, { gameRound: 5, phase: 'combat' }),
    expected: result => {
      const reached = restrictions(result, 'electric-eel');
      assert.deepEqual(reached.map(effect => [effect.originalRecipient, effect.recipient, effect.immune]), [['B', 'A', true]]);
      assert.deepEqual(result.suppression.windows, []);
    } },
];
for (const { animalKey, situation, result, opponents, use, expected } of SYMBIOTIC_BEAR) {
  test(`${animalKey}: God bear protects its holder and ${situation} → ${result}`, () => {
    const ruleSet = rules(animalKey, 'bear', ...opponents);
    const builder = scenario({ ruleSet }).players().rankings(ids).pick('A', animalKey).god('bear', { bind: 'A', fromRound: 1 });
    expected(evaluate(use(builder), ruleSet));
  });
}

// 鹦鹉：「不能复制自己或鹦鹉」「共生借用复制……仍不可复制本复制能力」; 变色龙 may take parrot as its God form.
test('parrot: God chameleon in parrot form copies a player holding parrot → refused; copying deer is accepted', () => {
  const ruleSet = rules('parrot', 'chameleon', 'deer', 'mouse');
  const setup = held => scenario({ ruleSet }).players().pick('A', held).god('chameleon', { bind: 'C', fromRound: 1 })
    .chooseGodForm('parrot');
  assert.throws(() => setup('parrot').request('god', { mode: 'copy', targetId: 'A' }, { id: 'copy', stage: 'pre' }), { status: 400 });
  assert.doesNotThrow(() => setup('deer').request('god', { mode: 'copy', targetId: 'A' }, { id: 'copy', stage: 'pre' }));
});
