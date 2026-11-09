import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot, roomFacts, privateRoom, applyEvidence } from '#test/server/support/opponent-facts.mjs';

const query = s => ({ playerId: s.id(0), gameRound: 4 });
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  pairingScope: 'actual_participant_result', outcome: 'win', healthLost: 3, armorLost: 0,
  damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });
const apply = (s, capture = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ next: false, ...capture }] }));
const fact = s => roomFacts(s).get('battle.result', query(s));

test('R1.5 自动战果：真实攻击事件加同源开场幽灵证明 → 无动物声明也得到通用胜负', () => {
  const s = setup(); apply(s, { events: [result()] });
  const row = fact(s);
  assert.equal(row.state, 'known');
  assert.equal(row.value.outcome, 'win');
  assert.equal(row.value.ghost, false);
  assert.equal(row.value.opponentId, s.id(3));
  assert.equal(row.refs.length, 2);
  const facts = roomFacts(s);
  assert.equal(facts.observe('battle.result', at(4)).value.length, 1);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(facts.restrict(['battle.result'], { requestId }).get('battle.result', { ...query(s), requestId }), row);
  apply(s, { health: 0, events: [result()] });
  assert.equal(fact(s).value.ghost, true);
});

test('R1.5 自动战果：未观察攻击、无战斗与不可靠平局不产生胜负；明确双空场才产生平局', () => {
  const tie = result({ outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } });
  const s = setup(); apply(s, { events: [tie] });
  assert.equal(fact(s).value.outcome, 'tie');
  apply(s, { events: [result({ outcome: 'loss', healthLost: 0, armorLost: 0, damageApplied: 0,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } })] });
  assert.equal(fact(s).value.outcome, 'loss');
  for (const events of [[], [result({ outcome: 'unknown', healthLost: null, armorLost: null, damageApplied: null,
    issues: ['hero_attack_not_observed'] })], [result({ outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0 })],
    [{ ...result(), phase: 'recruit' }], [result({ round: 5 })], [result({ issues: ['coverage_gap'] })]]) {
    const s = setup(); apply(s, { events });
    assert.equal(fact(s).state, 'unknown', JSON.stringify(events));
  }
});

test('R1.5 战果证明关联：不借预告、异源、异区间或中断前开场默认对手存活', () => {
  for (const capture of [
    { actual: false, next: true, events: [result()] },
    { health: null, events: [result()] },
    { events: [{ ...result(), sourceContext: { intervalId: 'other-interval' } }] },
    { events: [result(), { seq: 3, section: 'continuity', value: {
      reason: 'capture_gap', appliesFromSeq: 3, appliesThroughSeq: 4 } }] },
    { events: [result(), { seq: 6, section: 'continuity', value: {
      reason: 'capture_gap', appliesFromSeq: 5, appliesThroughSeq: 6 } }] },
    { events: [result(), { seq: 3, section: 'players', phase: 'combat',
      sourceContext: { intervalId: 'switched-in-between' }, value: { playerId: 1, health: 30 } }] },
    { accountId: 'other-account', events: [result()] },
    { sourceContext: { localRole: 'spectator' }, events: [result()] },
    { events: [{ ...result(), seq: 2 }] },
    { actual: false, events: [result(), { seq: 6, section: 'combatOpenings', visibility: 'owner_private',
      value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete',
        trigger: 'combat_setup_complete', players: [{ playerId: 1, health: 30, armor: 2 }, { playerId: 4, health: 30, armor: 0 }] } }] },
  ]) {
    const s = setup(); apply(s, capture); assert.equal(fact(s).state, 'unknown');
  }
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false }, { next: false, actual: false, events: [result()] },
  ] }));
  assert.equal(fact(s).state, 'unknown');
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false }, { next: false, actual: false, events: [result({ ghost: false })] },
  ] }));
  assert.equal(fact(s).state, 'known');
});

test('R1.5 自动战果：绑定型 partial 可用；异对位与矛盾结果冲突，人工撤回恢复冲突', () => {
  const s = setup();
  apply(s, { events: [result({ quality: 'partial', issues: ['manual_identity_binding'] })] });
  assert.equal(fact(s).state, 'known');
  apply(s, { events: [result({ opponentPlayerId: 3 })] });
  assert.equal(fact(s).state, 'conflict');
  apply(s, { health: 0, events: [result({ ghost: false })] });
  assert.equal(fact(s).state, 'conflict');
  apply(s, { events: [result(), { ...result({ outcome: 'loss' }), seq: 6 }] });
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'win', ghost: false }, operationId: 'battle-manual-correction' });
  assert.equal(fact(s).value.outcome, 'win');
  const row = privateRoom(s).current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回战果更正', operationId: 'battle-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 部分战果：幽灵缺证不能掩盖已证实胜负的多源冲突', () => {
  const s = setup();
  const full = { next: false, events: [result()] };
  const partial = outcome => ({ next: false, actual: false, events: [result({ outcome })] });
  const applySources = captures => applyEvidence(s, opponentFactSnapshot(s, { captures }));
  applySources([full, partial('win')]);
  assert.equal(fact(s).state, 'known');
  applySources([full, partial('loss')]);
  assert.equal(fact(s).state, 'conflict');
  applySources([partial('win'), partial('loss')]);
  assert.equal(fact(s).state, 'conflict');
  applySources([partial('win'), partial('win')]);
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 跨源开场：只用于发现矛盾，不能代替该来源缺失的战果', () => {
  const s = setup();
  const applySources = second => applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false, events: [result()] }, { next: false, ...second },
  ] }));
  applySources({ health: 0 });
  assert.equal(fact(s).state, 'conflict');
  applySources({ opponent: 2 });
  assert.equal(fact(s).state, 'conflict');
  applySources({});
  assert.equal(fact(s).state, 'known');
  const stale = apply(s);
  assert.equal(stale.changed, false, '缺少既有来源的上传按旧水位拒绝，不再删除原来源事实');
  assert.equal(fact(s).state, 'known');
});

test('R1.5 战果覆盖基础：明确幽灵仍保留战果，致死状态不从击杀记录缺席推断', () => {
  const s = setup();
  apply(s, { actual: false, events: [result({ ghost: true })] });
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.ghost, true);
  assert.equal(fact(s).value.lethal, false);
  const ghostFacts = roomFacts(s);
  assert.notEqual(ghostFacts.get('damage', { ...query(s), occurrence: 1 }).state, 'known');
  assert.notEqual(ghostFacts.get('battle.courage', query(s)).state, 'known');
  assert.equal(ghostFacts.observe('kill', at(4)).items.length, 0);
  apply(s, { events: [result({ lethal: true })] });
  assert.equal(fact(s).value.lethal, true);
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    { next: false, events: [result({ lethal: true })] }, { next: false, events: [result({ lethal: false })] },
  ] }));
  assert.equal(fact(s).state, 'conflict', '同一战果的致死反证不因胜负一致而丢失');
  s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'win', ghost: false }, operationId: 'battle-without-lethal' });
  assert.equal(fact(s).value.lethal, undefined, '人工只登记胜负不能自动补为非致死');
  assert.throws(() => s.act('record_rule_fact', { kind: 'battle.result', key: query(s),
    value: { opponentId: s.id(3), outcome: 'tie', ghost: false, lethal: true }, operationId: 'battle-invalid-tie' }));
});
