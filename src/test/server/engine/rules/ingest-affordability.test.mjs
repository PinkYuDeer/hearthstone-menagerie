import test from 'node:test';
import assert from 'node:assert/strict';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { entity, payload, frame, capture, apply, key, fact, choice } from '#test/server/support/ingest-cases/ingest-affordability.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 升本资源自动来源：无需动物声明，按真实实体分类冻结，资源盈余不产生负缺口', () => {
  const s = setup(); apply(s);
  assert.deepEqual(fact(s).value, { ...key(s), canUpgrade: false, exceptionAccepted: true, shortfall: 1 });
  for (const cost of [6, 4]) {
    apply(s, [capture([frame(payload({ upgradeCost: cost, shortfall: cost - 6, canUpgrade: true }))])]);
    assert.deepEqual(fact(s).value, { ...key(s), canUpgrade: true, exceptionAccepted: false, shortfall: 0 });
  }
});

test('R1.5 升本资源证明：缺实体、伪造计数、错误边界及坏区间均不能推断是否可升本', () => {
  const s = setup();
  for (const overrides of [{ hand: [] }, { boardComplete: false }, { handComplete: false },
    { board: [] }, { coinSpellCount: 0, shortfall: 2 }, { canUpgrade: true }, { shortfall: 0 },
    { evidence: ['round_start_unobserved'] }, { trigger: 'mid_recruit' }, { round: 5 },
    { availableCoins: 1_000_001 }, { quality: 'partial' }, { playerId: 2 },
    { board: [entity(12, 'MINION', 'test_minion', 'PLAY')] },
    { hand: null, resourceProof: { version: 1, validated: true, complete: true, counts: payload() } }]) {
    apply(s, [capture([frame(payload(overrides))])]);
    assert.equal(fact(s).state, 'unknown', JSON.stringify(overrides));
  }
  for (const extra of [{ interrupted: true }, { sourceContext: { intervalId: null } },
    { sourceContext: { localRole: 'spectator' } }]) {
    apply(s, [capture([frame()], [], extra)]); assert.equal(fact(s).state, 'unknown', JSON.stringify(extra));
  }
});

test('R1.5 饰品冻结：选择完成后读取同源连续资源，未完成、跨源和区间切换不能沿用旧开始值', () => {
  const s = setup(), post = frame(payload({ trigger: 'trinket_selection_completed' }));
  apply(s, [capture([post], [choice(1), choice(2, true)])]);
  assert.equal(fact(s).state, 'known');
  for (const item of [capture([frame()], [choice(1)]), capture([post], []), capture([post], [choice(1)]),
    capture([post], [choice(1), choice(2, true, { quality: 'observed' })]),
    capture([post], [choice(1), { ...choice(2, true), sourceContext: { intervalId: 'other-interval' } }]),
    capture([post], [choice(1), { ...choice(2, true), seq: 4 }]),
    capture([post], [choice(1), choice(2, true), choice(4, false, { choiceId: 'second-trinket-choice' })]),
    capture([post], [choice(1), choice(2, true), { seq: 2, section: 'players',
      value: { playerId: 1, health: 30 }, sourceContext: { intervalId: 'middle-interval' } }])]) {
    apply(s, [item]); assert.equal(fact(s).state, 'unknown');
  }
  apply(s, [capture([post]), capture([], [choice(1), choice(2, true)])]);
  assert.equal(fact(s).state, 'unknown', '独立来源不能拼出饰品闭合');
});

test('R1.5 升本冻结反证：坏选择不能被过滤成没有饰品，已确认选项矛盾不能继续豁免', () => {
  const s = setup();
  apply(s, [capture([frame()], [choice(1, false, { quality: 'coverage_gap' })])]);
  assert.equal(fact(s).state, 'unknown', '过滤坏选择不能恢复早期开始值');
  apply(s, [capture([frame(payload({ trigger: 'trinket_selection_completed' }), 4)],
    [choice(1), choice(2, true), choice(3, true, { selected: [22] })])]);
  assert.equal(fact(s).state, 'conflict', '同choice两个已确认结果的冻结资格冲突');
  apply(s, [capture([frame(payload({ trigger: 'trinket_selection_completed' }), 5)],
    [choice(1), choice(2, true), choice(4)])]);
  assert.equal(fact(s).state, 'unknown', '同ID重新待选不能借旧确认闭合');
  apply(s, [capture([frame(payload({ trigger: 'trinket_selection_completed' }), 5)],
    [choice(1), choice(2, true), choice(4, false, { selected: [21] })])]);
  assert.equal(fact(s).state, 'known', '已选结果的相同元数据补报不是重新待选');
  apply(s, [capture([frame(payload({ trigger: 'trinket_selection_completed' }), 5)],
    [choice(1), choice(2, true), choice(4, false, { selected: [22] })])]);
  assert.equal(fact(s).state, 'conflict', '不同已选结果不能伪装成相同元数据');
  for (const quality of ['server_confirmed', 'coverage_gap']) {
    apply(s, [capture([frame(payload({ trigger: 'trinket_selection_completed' }), 5)],
      [{ ...choice(1, true, { quality }), round: 3 }, choice(2, true)])]);
    assert.equal(fact(s).state, 'unknown', '旧回合选择补报不能成为本回合新饰品闭合');
  }
  for (const post of [frame(payload({ trigger: 'trinket_selection_completed', round: 'invalid' })),
    frame(payload({ trigger: 'trinket_selection_completed', round: 5 })),
    { ...frame(payload({ trigger: 'trinket_selection_completed' })), phase: 'combat' }]) {
    apply(s, [capture(), capture([post])]);
    assert.equal(fact(s).state, 'known', '错回合或战斗阶段不能证明出现了招募饰品边界');
  }
  for (const event of [choice(1, false, { round: 'invalid' }), choice(1, false, { round: 5 }),
    { ...choice(1), phase: 'combat' }]) {
    apply(s, [capture(), capture([], [event])]);
    assert.equal(fact(s).state, 'known', '错误时点的选择也不能抹掉他源完整开始值');
  }
});
