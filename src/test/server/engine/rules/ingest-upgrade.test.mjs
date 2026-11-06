import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const query = s => ({ playerId: s.id(0), gameRound: 4 });
const upgrade = (seq, fromTier, toTier, overrides = {}) => ({ seq, section: 'activities', phase: 'recruit',
  value: { kind: 'tavern_upgraded', action: 'upgrade_tavern', playerId: 1, fromTier, toTier,
    evidence: 'hero_player_tech_level_change', ...overrides } });
const tier = (seq, round, tavernTier, overrides = {}) => ({ seq, round, section: 'combatOpenings',
  visibility: 'owner_private', value: { round, localPlayerId: 1, opponentPlayerId: 4,
    quality: 'complete', trigger: 'combat_setup_complete', players: [{ playerId: 1, tavernTier }], ...overrides } });
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const apply = (s, events, capture = {}) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures: [{ next: false, actual: false, events, ...capture }] }));
const fact = s => createRoomFacts(s.room).get('tavern.upgrade', query(s));

test('R1.5 自动升本：两种真实 Core 事件及重复升级 → 同一个通用事实与三来源共享', () => {
  const s = setup();
  apply(s, [upgrade(1, 2, 3), upgrade(2, 3, 4, { evidence: 'hero_tavern_tier_change' }),
    { seq: 3, section: 'activities', phase: 'recruit', value: { kind: 'player_activity', action: 'upgrade_tavern',
      playerId: 1, fromValue: 3, toValue: 4, evidence: 'persistent_player_tech_level_increase' } }]);
  const row = fact(s);
  assert.equal(row.state, 'known');
  assert.equal(row.value.upgraded, true);
  assert.equal(row.value.explicitEvent, true);
  assert.equal(row.value.fromTier, null);
  assert.equal(row.refs.length, 3);
  const facts = createRoomFacts(s.room);
  assert.equal(facts.observe('tavern.upgrade', at(4)).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(facts.restrict(['tavern.upgrade'], { requestId }).get('tavern.upgrade', { ...query(s), requestId }), row);
  apply(s, [{ seq: 4, section: 'activities', phase: 'recruit', value: { kind: 'player_activity', action: 'upgrade_tavern',
    playerId: 1, fromValue: 2, toValue: 3, evidence: 'persistent_tavern_tier_increase' } }]);
  assert.equal(fact(s).value.upgraded, true);
});

test('R1.5 自动升本：首次观察、购物、错事件、缺等级和中断均不能伪造升级或未升级', () => {
  for (const events of [[], [upgrade(1, null, 3)], [upgrade(1, 3, 3)], [upgrade(1, 2, 8)],
    [upgrade(1, 2, 3, { kind: 'player_observed' })], [upgrade(1, 2, 3, { action: 'buy_minion' })],
    [upgrade(1, 2, 3, { evidence: 'first_observation' })], [upgrade(1, 2, 3, { round: 5 })],
    [upgrade(1, 2, 3, { round: 'invalid' })],
    [upgrade(1, 2, 3), { seq: 2, section: 'continuity', value: { reason: 'capture_gap', appliesFromSeq: 1, appliesThroughSeq: 2 } }]]) {
    const s = setup(); apply(s, events);
    assert.equal(fact(s).state, 'unknown', JSON.stringify(events));
  }
});

test('R1.5 升本时间点：只比较同源连续区间的相邻回合战斗开始等级', () => {
  for (const [previous, current, upgraded] of [[2, 3, true], [3, 3, false], [4, 3, false]]) {
    const s = setup(); apply(s, [tier(1, 3, previous), tier(4, 4, current)]);
    const row = fact(s);
    assert.equal(row.state, 'known');
    assert.equal(row.value.upgraded, upgraded);
    assert.equal(row.value.fromTier, previous);
    assert.equal(row.value.toTier, current);
    assert.equal(row.value.explicitEvent, false);
    assert.equal(row.refs.length, 2);
  }
  const invalid = [
    [tier(1, 2, 2), tier(4, 4, 3)],
    [tier(1, 3, 2), { ...tier(4, 4, 3), phase: 'recruit' }],
    [tier(1, 3, 2), tier(4, 4, 3, { trigger: 'shop_observed' })],
    [tier(1, 3, 2), { ...tier(4, 4, 3), sourceContext: { intervalId: 'new-interval' } }],
    [tier(1, 3, 2), tier(4, 4, null)],
    [tier(1, 3, 2), tier(4, 4, 3, { round: 'invalid' })],
    [tier(5, 3, 2), tier(4, 4, 3)],
    [tier(1, 3, 2), tier(4, 4, 3), { seq: 2, round: 3, section: 'continuity',
      value: { reason: 'capture_gap', appliesFromSeq: 2, appliesThroughSeq: 3 } }],
  ];
  for (const events of invalid) { const s = setup(); apply(s, events); assert.equal(fact(s).state, 'unknown', JSON.stringify(events)); }
});

test('R1.5 升本证明：明确事件独立成立，异源等级冲突保留；人工修正撤回恢复自动值', () => {
  const s = setup();
  apply(s, [tier(1, 3, 3), tier(4, 4, 3), upgrade(2, 2, 3)]);
  assert.equal(fact(s).value.upgraded, true);
  assert.equal(fact(s).value.explicitEvent, true);
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
    { next: false, actual: false, events: [tier(1, 3, 2), tier(4, 4, 3)] },
    { next: false, actual: false, events: [tier(1, 3, 2), tier(4, 4, 2)] },
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'tavern.upgrade', key: query(s),
    value: { upgraded: true, fromTier: null, toTier: null, explicitEvent: true }, operationId: 'upgrade-manual-correction' });
  assert.equal(fact(s).value.upgraded, true);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回测试更正', operationId: 'upgrade-withdraw' });
  assert.equal(fact(s).state, 'conflict');
});
