import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const start = (seq = 1, gameRound = 4) => ({ seq, kind: 'player_snapshot', gameRound, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: [{ playerId: 1, health: 30, armor: 2 }] } });
const end = (seq = 8, gameRound = 4, overrides = {}) => ({ seq, kind: 'combat_result', gameRound, phase: 'combat',
  payload: { localPlayerId: 1, opponentPlayerId: 4, quality: 'observed', outcome: 'win',
    healthLost: 3, armorLost: 0, damageApplied: 3, lethal: false, issues: [],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });
const pick = (choiceId = 11, seq = 3, overrides = {}) => ({ seq, kind: 'selection_picked', gameRound: 4, phase: 'recruit',
  visibility: 'owner_private', evidence: { ownerPlayerId: 1 },
  payload: { playerId: 1, choiceId, category: 'dark_gift_discover', quality: 'server_confirmed',
    selected: [{ entityId: 100 + Number(choiceId), cardId: 'TEST_DARK_GIFT' }],
    origin: { kind: 'active_dark_gift', sourceCardId: 'BG36_Button_DarkGift', sourceEntityId: 40 },
    opportunity: { playerId: 1, remaining: 0, used: 3 }, ...overrides } });
const capture = (frames, extra = {}) => ({ next: false, actual: false, frames, ...extra });
const apply = (s, frames, { throughSeq = 20, ...extra } = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { throughSeq, captures: [capture(frames, extra)] }));
const key = s => ({ playerId: s.id(0), gameRound: 4 });
const fact = (s, gameRound = 4) => createRoomFacts(s.room).get('darkGift.count', { ...key(s), gameRound });

test('R1.5 黑赐次数：无能力声明也按已完成的主动选择计数，重复元数据和累计按钮不重复计数', () => {
  const s = setup(), enriched = pick(11, 4);
  enriched.payload.selected[0].cardId = 'TEST_DARK_GIFT_ENRICHED';
  apply(s, [start(), pick(), enriched, pick(12, 5), end()]);
  assert.equal(fact(s).state, 'known');
  assert.deepEqual(fact(s).value, { ...key(s), used: 2, fromRound: 4, throughRound: 4, closed: true });
  assert.ok(fact(s).refs.length >= 4);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['darkGift.count'], { requestId })
      .get('darkGift.count', { ...key(s), requestId }), fact(s));
});

test('R1.5 黑赐零次：只有同源完整招募到真实战果才能证明零；英雄技能与饰品发现不计主动黑赐', () => {
  const s = setup(); apply(s, [start(), end()]);
  assert.equal(fact(s).value?.used, 0);
  apply(s, [start(), pick(11, 3, { origin: { kind: 'hero_power', sourceCardId: 'HERO_POWER' } }),
    pick(12, 4, { origin: { kind: 'trinket', sourceCardId: 'TRINKET' } }), end()]);
  assert.equal(fact(s).value?.used, 0);
  apply(s, [start(), end(8, 4, { ghost: true })]);
  assert.equal(fact(s).value?.used, 0, '幽灵也能结束本人招募窗口，不需要八人战果或对手存活证明');
  for (const frames of [[end()], [start()], [start(), { ...end(), phase: 'recruit' }],
    [start(), end(8, 4, { outcome: 'unknown', issues: ['hero_attack_not_observed'] })],
    [start(), end(8, 4, { damageApplied: 8 })], [start(), end(8, 4, { resultBoundaryProven: true, healthLost: null })]]) {
    apply(s, frames); assert.equal(fact(s).state, 'unknown');
  }
});

test('R1.5 黑赐覆盖：未选完、来源不明、区间切换、拒收选择和采集中断都不证明完整次数', () => {
  const s = setup(), offered = { ...pick(), kind: 'selection_snapshot',
    payload: { ...pick().payload, quality: 'disclosed_candidates', selected: [] } };
  for (const choice of [offered, pick(11, 3, { quality: 'chosen_packet_partial' }),
    pick(11, 3, { origin: null }), pick(11, 3, { origin: { kind: 'active_dark_gift', sourceCardId: 'OTHER' } }),
    pick(11, 3, { selected: [] }), pick(11, 3, { opportunity: { playerId: 2, used: 1 } }),
    { ...pick(), evidence: { ownerPlayerId: 2 } }, { ...pick(), phase: 'combat' }]) {
    apply(s, [start(), choice, end()]); assert.equal(fact(s).state, 'unknown', JSON.stringify(choice));
  }
  apply(s, [start(), offered, pick(11, 4), end()]);
  assert.equal(fact(s).value?.used, 1, '同次 offered 被可靠 picked 闭合');
  for (const extra of [{ interrupted: true }, { sourceContext: { intervalId: null } },
    { accountId: 'wrong-darkgift-account' }, { sourceContext: { localRole: 'spectator' } },
    { events: [{ seq: 4, section: 'players', phase: 'recruit', value: { playerId: 1, health: 30 },
      sourceContext: { intervalId: 'other-interval' } }] }]) {
    apply(s, [start(), pick(), end()], extra); assert.equal(fact(s).state, 'unknown');
  }
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [capture([start(), pick()]), capture([end()])] }));
  assert.equal(fact(s).state, 'unknown', '不同来源不能拼接完整窗口');
});

test('R1.5 黑赐归属：跨回合重复选择不新增次数，主动与非主动归属或选项矛盾必须保留', () => {
  const s = setup(), repeat = { ...pick(11, 12), gameRound: 5 };
  apply(s, [start(), pick(), end(), start(10, 5), repeat, end(16, 5)], { throughSeq: 20 });
  assert.equal(fact(s).value?.used, 1);
  assert.equal(fact(s, 5).value?.used, 0);
  apply(s, [start(), pick(), pick(11, 4, { origin: { kind: 'hero_power', sourceCardId: 'OTHER' } }), end()]);
  assert.equal(fact(s).state, 'conflict');
  apply(s, [start(), pick(), pick(11, 4, { selected: [999] }), end()]);
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 黑赐跨源：分别闭合后比较次数，人工更正及撤回恢复自动冲突', () => {
  const s = setup();
  const sources = captures => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures }));
  sources([capture([start(), pick(), end()]), capture([start(), pick(22), end()])]);
  assert.equal(fact(s).value?.used, 1);
  sources([capture([start(), pick(), end()]), capture([start(), end()])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'darkGift.count', key: key(s), value: { used: 0 }, operationId: 'darkgift-count-correct' });
  assert.equal(fact(s).value.used, 0);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回次数更正', operationId: 'darkgift-count-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 黑赐完整窗口：重复开始帧不能绕过较早断流；坏选择不能在过滤后变成零次', () => {
  const s = setup();
  apply(s, [start(), start(5), end()], { events: [{ seq: 3, section: 'continuity', value: {
    reason: 'capture_gap', appliesFromSeq: 2, appliesThroughSeq: 4 } }] });
  assert.equal(fact(s).state, 'unknown');
  for (const choice of [pick(11, 3, { quality: 'coverage_gap' }), pick(11, 3, { complete: false }),
    { ...pick(), gameRound: 5 }, pick(11, 3, { round: 'bad-round' })]) {
    apply(s, [start(), choice, end()]); assert.equal(fact(s).state, 'unknown', JSON.stringify(choice));
  }
});

test('R1.5 黑赐部分观察：已证实的次数下界不能被另一来源完整零值掩盖', () => {
  const s = setup();
  const sources = frames => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, {
    captures: [capture([start(), end()]), capture(frames)],
  }));
  sources([pick()]);
  assert.equal(fact(s).state, 'conflict');
  sources([pick(11, 3, { quality: 'chosen_packet_partial' })]);
  assert.equal(fact(s).value?.used, 0, '不完整 picked 不制造可靠下界');
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
    capture([start(), pick(), pick(12, 5), end()]), capture([pick(22)]),
  ] }));
  assert.equal(fact(s).value?.used, 2, '部分来源一条记录不否定完整来源两次');
});

test('R1.5 黑赐选择自身矛盾：缺开始边界也不能隐藏主动归属或已确认选项冲突', () => {
  const s = setup();
  for (const changed of [pick(11, 4, { origin: { kind: 'hero_power', sourceCardId: 'HERO_POWER' } }),
    pick(11, 4, { selected: [999] })]) {
    s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
      capture([start(), pick(), end()]), capture([pick(), changed]),
    ] }));
    assert.equal(fact(s).state, 'conflict');
  }
  apply(s, [start(), pick(11, 3, { quality: 'chosen_packet_partial', selected: [111] }),
    pick(11, 4, { selected: [111, 112] }), end()]);
  assert.equal(fact(s).value?.used, 1, '未完整选项后补齐只计一次，不把部分列表当另一个完整选择');
});

test('R1.5 黑赐时间缺证：过滤旧坏包不能把同choice的后续补报认成新回合使用', () => {
  const s = setup(), older = { ...pick(11, 3, { quality: 'coverage_gap' }), gameRound: 3 };
  apply(s, [older, start(5), pick(11, 6), end(8)]);
  assert.equal(fact(s).state, 'unknown');
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { throughSeq: 20, captures: [
    capture([start(), end()]), capture([older, pick(11, 6)]),
  ] }));
  assert.equal(fact(s).value?.used, 0, '不确定旧选择的补报不能形成当前回合次数下界');
});
