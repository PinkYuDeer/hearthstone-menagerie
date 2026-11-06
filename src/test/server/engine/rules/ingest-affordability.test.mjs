import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const entity = (entityId, cardType, cardId, zone) => ({ entityId, controller: 1, cardType, cardId, zone, definitionComplete: true });
const payload = (overrides = {}) => ({ round: 4, playerId: 1, trigger: 'round_start', quality: 'observed_complete',
  canUpgrade: false, upgradeCost: 7, availableCoins: 1, boardMinionCount: 1, handMinionCount: 1,
  coinSpellCount: 1, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1, shortfall: 1,
  boardComplete: true, handComplete: true, tavernTier: 3, maximumTavernTier: 6,
  board: [entity(11, 'MINION', 'test_minion', 'PLAY')], hand: [entity(12, 'MINION', 'test_minion', 'HAND'),
    entity(13, 'SPELL', 'BG28_810', 'HAND'), entity(14, 'SPELL', 'BG36_303', 'HAND')],
  evidence: ['complete_resource_boundary'], ...overrides });
const frame = (value = payload(), seq = 3) => ({ seq, gameRound: 4, kind: 'tavern_upgrade_affordability', phase: 'recruit',
  visibility: 'owner_private', evidence: { ownerPlayerId: 1 }, payload: value });
const capture = (frames = [frame()], events = [], extra = {}) => ({ next: false, actual: false, frames, events, ...extra });
const apply = (s, captures = [capture()]) => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures }));
const key = s => ({ playerId: s.id(0), gameRound: 4 });
const fact = s => createRoomFacts(s.room).get('tavern.affordability', key(s));
const choice = (seq, picked = false, overrides = {}) => ({ seq, section: 'selections', phase: 'recruit', visibility: 'owner_private',
  value: { playerId: 1, kind: picked ? 'selection_picked' : 'selection_snapshot', category: 'trinket', choiceId: 'trinket-choice',
    quality: picked ? 'server_confirmed' : 'observed', selected: picked ? [21] : [], ...overrides } });

test('R1.5 升本资源自动来源：无需动物声明，按真实实体分类冻结，资源盈余不产生负缺口', () => {
  const s = setup(); apply(s);
  assert.deepEqual(fact(s).value, { ...key(s), canUpgrade: false, exceptionAccepted: true, shortfall: 1 });
  for (const cost of [6, 4]) {
    apply(s, [capture([frame(payload({ upgradeCost: cost, shortfall: cost - 6, canUpgrade: true }))])]);
    assert.deepEqual(fact(s).value, { ...key(s), canUpgrade: true, exceptionAccepted: false, shortfall: 0 });
  }
  assert.equal((s.room.current.formalUpgradeAssessments ?? []).length, 0, '自动事实不生成旧动物登记或人工回执');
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

test('R1.5 升本资源更正：完整多源异值冲突，人工更正共享且撤回恢复，满本需明确观察', () => {
  const s = setup();
  apply(s, [capture(), capture([frame(payload({ upgradeCost: 4, canUpgrade: true, shortfall: -2 }))])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'tavern.affordability', key: key(s), value: {
    canUpgrade: false, exceptionAccepted: true, shortfall: 1 }, operationId: 'affordability-correction' });
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.equal(createRoomFacts(s.room).restrict(['tavern.affordability'], { requestId })
      .get('tavern.affordability', { ...key(s), requestId }).value.canUpgrade, false);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回资源更正', operationId: 'affordability-withdraw' });
  assert.equal(fact(s).state, 'conflict');
  apply(s, [capture([frame(payload({ quality: 'observed_maximum_tier', evidence: ['maximum_tavern_tier_observed'],
    tavernTier: 6, maximumTavernTier: 6, hand: [], board: [], handComplete: false, boardComplete: false,
    shortfall: null, upgradeCost: null, availableCoins: null }))])]);
  assert.deepEqual(fact(s).value, { ...key(s), canUpgrade: false, exceptionAccepted: true, shortfall: null });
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
