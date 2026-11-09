import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot, roomFacts, privateRoom, applyEvidence } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', ghost: false, healthLost: 8, armorLost: 2, damageApplied: 10,
  attackValue: 100, damageCap: 15, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });
const board = (overrides = {}) => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: 30 + index, armor: 8,
  })), ...overrides } });
const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });
const apply = (s, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [capture(options.events, options.frames, options.extra)] }));
const key = (s, seat = 0) => ({ playerId: s.id(seat), gameRound: 4, occurrence: 1 });
const fact = (s, seat = 0) => roomFacts(s).get('damage', key(s, seat));

test('R1.5 伤害自动来源：下一招募原子榜确认上一回合，金额只取真实战果，不从榜单相减', () => {
  const s = setup(); apply(s);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.damage, 10);
  assert.equal(fact(s).value.killerId, s.id(3));
  assert.equal(fact(s).value.outcome, 'loss');
  assert.equal(fact(s, 3).value.damage, 0);
  assert.equal(fact(s, 3).value.outcome, 'win');
  apply(s, { events: [result({ outcome: 'win' })] });
  assert.equal(fact(s).value.damage, 0);
  assert.equal(fact(s, 3).value.damage, 10);
  assert.equal(fact(s, 3).value.killerId, s.id(0));
  assert.equal(roomFacts(s).get('damage', { ...key(s), gameRound: 5 }).state, 'unknown');
});

test('R1.5 伤害闭合：缺新榜、非相邻回合、坏帧、异区间和中断不能把战果当最终伤害', () => {
  const s = setup();
  const partial = board(); partial.payload.players.pop();
  for (const options of [{ frames: [] }, { frames: [partial] }, { frames: [{ ...board(), gameRound: 6 }] },
    { frames: [{ ...board(), seq: 4 }] }, { frames: [{ ...board(), phase: 'combat' }] },
    { extra: { interrupted: true } }, { extra: { sourceContext: { intervalId: null } } },
    { events: [result(), { seq: 6, section: 'players', phase: 'combat', value: { playerId: 1, health: 30 },
      sourceContext: { intervalId: 'middle-interval' } }] },
    { events: [result({ ghost: true })] }, { events: [result({ healthLost: 0.5, armorLost: 0, damageApplied: 0.5 })] },
    { events: [result({ healthLost: 1_000_001, armorLost: 0, damageApplied: 1_000_001 })] },
    { events: [result({ issues: ['hero_attack_not_observed'] })] },
    { events: [{ ...result(), phase: 'recruit' }] }, { events: [] }]) {
    apply(s, options); assert.equal(fact(s).state, 'unknown', JSON.stringify(options));
  }
  applyEvidence(s, opponentFactSnapshot(s, { captures: [capture([result()], []), capture([], [board()])] }));
  assert.equal(fact(s).state, 'unknown', '独立来源不能拼接结果和闭合帧');
});

test('R1.5 伤害矛盾与更正：不同实际金额保留冲突，人工覆盖与撤回不丢原始证明', () => {
  const s = setup();
  applyEvidence(s, opponentFactSnapshot(s, { captures: [
    capture(), capture([result({ healthLost: 9, damageApplied: 11 })]),
  ] }));
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'damage', key: key(s), value: { killerId: s.id(3), damage: 10, outcome: 'loss' },
    operationId: 'damage-correction-operation' });
  assert.equal(fact(s).value.damage, 10);
  const row = privateRoom(s).current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回伤害更正', operationId: 'damage-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 伤害归属：同一战斗的幽灵或对手反证阻塞双方，不能给已淘汰者分配损失', () => {
  const s = setup();
  for (const outcome of ['win', 'loss']) for (const extra of [{ health: 0 }, { opponent: 2 }]) {
    applyEvidence(s, opponentFactSnapshot(s, { captures: [
      capture([result({ outcome })]), capture([], [], { actual: true, ...extra }),
    ] }));
    assert.equal(fact(s).state, 'conflict', JSON.stringify({ outcome, extra, seat: 0 }));
    assert.equal(fact(s, 3).state, 'conflict', JSON.stringify({ outcome, extra, seat: 3 }));
    assert.equal(fact(s, 1).state, 'unknown', '反证不能扩散到无关玩家');
    assert.ok(fact(s).refs.length > 1, '保留战果和反证的来源');
  }
});

test('R1.5 双视角伤害：真实双方独立闭合只计同一物理事件，未闭合金额矛盾仍需更正', () => {
  const s = setup();
  const other = capture([result({ localPlayerId: 4, opponentPlayerId: 1, outcome: 'win' })], [board()], {
    accountId: 'facts-account-3', sourceContext: { localPlayerId: 4, perspectiveOwner: 4 },
  });
  const sources = captures => applyEvidence(s, opponentFactSnapshot(s, { captures }));
  sources([capture(), other]);
  assert.equal(fact(s).value.damage, 10);
  assert.equal(fact(s, 3).value.damage, 0);
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.deepEqual(roomFacts(s).restrict(['damage'], { requestId })
      .get('damage', { ...key(s), requestId }), fact(s));
  sources([capture(), capture([result({ healthLost: 9, damageApplied: 11 })], [])]);
  assert.equal(fact(s).state, 'conflict', '已观察的真实金额不能因缺闭合而隐藏矛盾');
  const withoutGhost = result({ healthLost: 9, damageApplied: 11 }); delete withoutGhost.value.ghost;
  sources([capture(), capture([withoutGhost], [])]);
  assert.equal(fact(s).state, 'conflict', '缺幽灵资格不抹掉严格战果中已观察到的方向与金额');
  sources([capture(), capture([result()], [board()], { actual: true, opponent: 2 })]);
  assert.equal(fact(s).state, 'conflict', '原始对位已知时，关联冲突不能因投影无value而被丢弃');
  sources([capture(), capture([], [], { actual: true, opponent: 2 })]);
  assert.equal(fact(s).state, 'conflict', '只有真实开场的对手反证也不能被忽略');
  for (const overrides of [
    { outcome: 'tie', healthLost: 0, armorLost: 0, damageApplied: 0,
      source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } },
    { healthLost: 0, armorLost: 0, damageApplied: 0, source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } },
  ]) {
    // A later upload must keep the previously admitted sources; the two-source
    // agreed fixture replaces the old whole-source-set replacement semantics.
    const fresh = setup(), value = result(overrides);
    applyEvidence(fresh, opponentFactSnapshot(fresh, { captures: [capture([value]), capture([structuredClone(value)])] }));
    assert.equal(fact(fresh).value.damage, 0);
    assert.equal(fact(fresh, 3).value.damage, 0);
  }
});
