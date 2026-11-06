import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const opening = (overrides = {}) => ({ seq: 2, section: 'combatOpenings', phase: 'combat', visibility: 'owner_private',
  value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete', trigger: 'combat_setup_complete',
    players: [{ playerId: 1, health: 12, armor: 2 }, { playerId: 4, health: 30, armor: 0 }],
    friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: [], opponentBoard: [], ...overrides } });
const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  pairingScope: 'actual_participant_result', outcome: 'win', healthLost: 8, armorLost: 2,
  damageApplied: 10, attackValue: 100, damageCap: 15, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });
const key = s => ({ playerId: s.id(0), gameRound: 4 });
const capture = (events, extra = {}) => ({ next: false, actual: false, events, ...extra });
const apply = (s, events, extra) => s.engine.applyIngestFactEvidence(s.room.id,
  opponentFactSnapshot(s, { captures: [capture(events, extra)] }));
const fact = s => createRoomFacts(s.room).get('battle.courage', key(s));

test('R1.5 开战生命与伤害：无雄鸡声明也读取真实双方开场和本人造成的实际损失，不在事实层判勇', () => {
  const s = setup(); apply(s, [opening(), result()]);
  assert.equal(fact(s).state, 'known');
  assert.deepEqual(fact(s).value, { ...key(s), opponentId: s.id(3), selfHealth: 12, opponentHealth: 30, damage: 10 });
  assert.equal(fact(s).refs.length, 2);
  apply(s, [opening(), result({ outcome: 'loss' })]);
  assert.equal(fact(s).value.damage, 0, '本人受到的损失不充当本人造成的伤害');
  for (const [outcome, source] of [
    ['win', { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' }],
    ['tie', { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' }],
  ]) {
    apply(s, [opening(), result({ outcome, source, damageApplied: 0, healthLost: 0, armorLost: 0 })]);
    assert.equal(fact(s).value.damage, 0);
  }
  apply(s, [opening({ players: [{ playerId: 1, health: 35 }, { playerId: 4, health: 20 }] }),
    result({ damageApplied: 3, healthLost: 3, armorLost: 0 })]);
  assert.equal(fact(s).value.damage, 3, '开场不弱势或伤害不满阈值仍保留原始事实');
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(createRoomFacts(s.room).restrict(['battle.courage'], { requestId })
      .get('battle.courage', { ...key(s), requestId }), fact(s));
});

test('R1.5 开战生命：缺失、重复或错误对手的开场不能从招募状态、异源或事后开场补齐', () => {
  const s = setup();
  for (const events of [[result()], [opening()],
    [opening({ players: [{ playerId: 1, health: null }, { playerId: 4, health: 30 }] }), result()],
    [opening({ players: [{ playerId: 1, health: 12 }, { playerId: 1, health: 12 }, { playerId: 4, health: 30 }] }), result()],
    [opening({ players: [{ playerId: 1, health: 12 }, { playerId: 4, health: 0 }] }), result()],
    [{ ...opening(), phase: 'recruit' }, result()],
    [{ ...opening(), seq: 6 }, result()],
    [opening(), { ...result(), phase: 'recruit' }],
    [opening(), result({ issues: ['hero_attack_not_observed'] })]]) {
    apply(s, events); assert.notEqual(fact(s).state, 'known');
  }
  apply(s, [opening(), result({ ghost: true })]);
  assert.notEqual(fact(s).state, 'known');
  for (const damage of [0.5, 1_000_001]) {
    apply(s, [opening(), result({ healthLost: damage, armorLost: 0, damageApplied: damage })]);
    assert.equal(fact(s).state, 'unknown', '超出整数事实形状的原始值保持缺证，不使整个消费事务失败');
  }
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
    capture([opening()]), capture([result({ ghost: false })]),
  ] }));
  assert.equal(fact(s).state, 'unknown');
});

test('R1.5 开战生命证明：断流、错账号、缺区间和中途区间切换均不能关联；重复同值归一', () => {
  const s = setup();
  for (const extra of [{ interrupted: true }, { accountId: 'other-courage-account' },
    { sourceContext: { intervalId: null } }, { sourceContext: { localRole: 'spectator' } }]) {
    apply(s, [opening(), result()], extra); assert.equal(fact(s).state, 'unknown');
  }
  apply(s, [opening(), result(), { seq: 3, section: 'players', phase: 'combat',
    sourceContext: { intervalId: 'changed-middle-interval' }, value: { playerId: 1, health: 12 } }]);
  assert.equal(fact(s).state, 'unknown');
  apply(s, [opening(), { ...opening(), seq: 3 }, result()]);
  assert.equal(fact(s).state, 'known');
});

test('R1.5 开战生命矛盾：同源不同开场或跨源不同损失保留冲突，人工更正及撤回可追溯', () => {
  const s = setup();
  apply(s, [opening(), { ...opening({ players: [{ playerId: 1, health: 13 }, { playerId: 4, health: 30 }] }), seq: 3 }, result()]);
  assert.equal(fact(s).state, 'conflict');
  s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures: [
    capture([opening(), result()]), capture([opening(), result({ damageApplied: 11, healthLost: 9 })]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'battle.courage', key: key(s), value: {
    opponentId: s.id(3), selfHealth: 12, opponentHealth: 30, damage: 10 }, operationId: 'courage-correction-operation' });
  assert.equal(fact(s).value.damage, 10);
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回伤害更正', operationId: 'courage-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 部分开场或伤害：独立来源只有部分证明时仍保留矛盾，相互一致的半份证明不拼成完整', () => {
  const s = setup(), different = opening({ players: [{ playerId: 1, health: 13 }, { playerId: 4, health: 30 }] });
  const sources = captures => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures }));
  sources([capture([opening(), result()]), capture([different])]);
  assert.equal(fact(s).state, 'conflict');
  sources([capture([opening(), result()]), capture([opening()])]);
  assert.equal(fact(s).value.damage, 10);
  sources([capture([opening(), result()]), capture([result({ ghost: false, healthLost: 9, damageApplied: 11 })])]);
  assert.equal(fact(s).state, 'conflict');
  sources([capture([opening()]), capture([result({ ghost: false })])]);
  assert.equal(fact(s).state, 'unknown');
  for (const players of [[{ playerId: 1, health: 13 }, { playerId: 4, health: null }],
    [{ playerId: 1, health: null }, { playerId: 4, health: 31 }]]) {
    sources([capture([opening(), result()]), capture([opening({ players })])]);
    assert.equal(fact(s).state, 'conflict', '一个生命缺证不能掩盖另一个已知生命的矛盾');
  }
  sources([capture([opening(), result()]), capture([opening({ round: 'invalid', opponentPlayerId: 3,
    players: [{ playerId: 1, health: 13 }, { playerId: 3, health: 30 }] })])]);
  assert.equal(fact(s).value?.damage, 10, '已被回合校验降为缺证的坏包不能重新提供对手partial');
});
