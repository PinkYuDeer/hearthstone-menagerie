import test from 'node:test';
import assert from 'node:assert/strict';
import { at, until, rounds, from, whole } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

// 发布计划R1.5：基础事实按物理选手与回合共享；不拿空列表或单次事件证明整个范围。
const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const board = (dead = []) => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit', payload: {
  boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: dead.includes(index) ? 0 : 30,
  })),
} });
const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'win', ghost: false, healthLost: 3, armorLost: 0, damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides,
} });
const capture = (overrides = {}, options = {}) => ({ next: false, events: [result(overrides)], frames: [board()], ...options });
const apply = (s, captures = [capture()]) => applyEvidence(s, opponentFactSnapshot(s, { captures }));
const read = (s, metric, window = at(4), playerId = s.id(0)) =>
  roomFacts(s).coverage('kill.coverage', window, { playerId, metric });
let operation = 0;
const record = (s, kind, key, value) => s.act('record_rule_fact', {
  kind, key, value, operationId: `physical-coverage-operation-${++operation}`,
});

test('R1.5 物理覆盖：完整真实战斗按各自时点闭合，原生复制共生共享且不能跨选手或缺回合', () => {
  const s = setup(); apply(s);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) {
    const row = read(s, metric);
    assert.equal(row.state, 'known', metric);
    assert.equal(row.value.complete, true);
    assert.notEqual(read(s, metric, until(4)).state, 'known');
    assert.notEqual(read(s, metric, at(4), s.id(2)).state, 'known');
    for (const requestId of ['native', 'copy', 'symbiosis'])
      assert.deepEqual(roomFacts(s).restrict(['kill.coverage'], { requestId })
        .coverage('kill.coverage', at(4), { playerId: s.id(0), metric, requestId }), row);
  }
  assert.equal(read(s, 'kills').value.noTrigger, true);
  apply(s, [capture({}, { frames: [] })]);
  assert.equal(read(s, 'battles').state, 'known');
  assert.equal(read(s, 'courage').state, 'known');
  assert.equal(read(s, 'damage').state, 'unknown');
  assert.equal(read(s, 'kills').state, 'unknown');
});

test('R1.5 击杀覆盖：明确非致死、本人击杀与本人被击杀分方向，缺lethal不能用空列表补零', () => {
  const s = setup();
  apply(s, [capture({ lethal: true }, { frames: [board([3])] })]);
  assert.equal(read(s, 'kills').state, 'known');
  assert.equal(read(s, 'kills').value.noTrigger, false);
  apply(s, [capture({ outcome: 'loss', lethal: true }, { frames: [board([0])] })]);
  assert.equal(read(s, 'kills').state, 'known');
  assert.equal(read(s, 'kills').value.noTrigger, true);
  record(s, 'battle.result', { playerId: s.id(0), gameRound: 4 },
    { opponentId: s.id(3), outcome: 'win', ghost: false });
  assert.equal(read(s, 'kills').state, 'unknown');
  assert.equal(read(s, 'battles').state, 'known');
});

test('R1.5 范围覆盖：离散回合只查所选回合；人工明确不完整范围优先，不能被自动证明绕过', () => {
  const s = setup(), playerId = s.id(0);
  for (const gameRound of [1, 3]) record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false });
  assert.equal(read(s, 'battles', rounds([1, 3])).state, 'known');
  assert.equal(read(s, 'battles', until(3)).state, 'unknown');
  apply(s);
  record(s, 'kill.coverage', { playerId, metric: 'kills', fromRound: 4, throughRound: 4 },
    { closed: false, complete: false, noTrigger: false });
  assert.equal(read(s, 'kills').state, 'unknown');
  assert.equal(roomFacts(s).coverage('kill.coverage', at(4),
    { playerId, metric: 'kills', gameRound: 4 }).state, 'unknown');
  assert.equal(read(s, 'damage').state, 'known');
});

test('R1.5 覆盖反证：冲突保留，半段不能跨来源拼接；幽灵与无战斗不伪造真人零记录', () => {
  const s = setup();
  apply(s, [capture(), capture({ outcome: 'loss' })]);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) assert.equal(read(s, metric).state, 'conflict', metric);
  apply(s, [capture({}, { frames: [] }), { next: false, actual: false, frames: [board()] }]);
  for (const metric of ['damage', 'kills']) assert.equal(read(s, metric).state, 'unknown', metric);
  apply(s, [capture({ ghost: true }, { actual: false }), capture({ ghost: true }, { actual: false })]);
  assert.equal(read(s, 'battles').state, 'known');
  assert.equal(read(s, 'courage').value.notApplicable, true);
  assert.notEqual(roomFacts(s).get('damage', { playerId: s.id(0), gameRound: 4, occurrence: 1 }).state, 'known');
  apply(s, [{ next: false, actual: false, frames: [board([0])] }, { next: false, actual: false, frames: [board([0])] }]);
  for (const metric of ['battles', 'courage', 'damage', 'kills']) assert.equal(read(s, metric).state, 'unknown', metric);
});

test('R1.5 首次击杀：人工单次击杀及窗口外候选都要完整前缀，通用kills覆盖才能闭合', () => {
  const s = setup(), playerId = s.id(0);
  record(s, 'kill', { victimId: s.id(7), gameRound: 4 },
    { killerId: playerId, lethal: true, alivePlayerIds: s.room.players.slice(0, 7).map(row => row.id) });
  const first = (binding = {}) => roomFacts(s).restrict(['kill.first'], binding).get('kill.first', { playerId });
  assert.equal(first().state, 'unknown');
  assert.equal(first({ grantWindow: from(5) }).state, 'unknown');
  const observed = roomFacts(s).observe('kill.first', whole(), { playerId }).items[0];
  assert.equal(observed.state, 'known');
  assert.equal(observed.candidate.window.until, 4);
  record(s, 'kill.coverage', { playerId, metric: 'kills', fromRound: 1, throughRound: 4 },
    { closed: true, complete: true, noTrigger: false });
  assert.equal(first().state, 'known');
  assert.equal(first({ grantWindow: from(5) }).state, 'known');
  assert.equal(first().value.gameRound, 4);
});

test('R1.5 击杀覆盖一致性：同回合已知击杀另一位非对手 → 保留对位冲突', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: true });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: s.id(3), damage: 0, outcome: 'win' });
  for (const victimId of [s.id(3), s.id(2)])
    record(s, 'kill', { victimId, gameRound }, { killerId: playerId, lethal: true });
  assert.equal(read(s, 'kills').state, 'conflict');
});

test('R1.5 致死覆盖一致性：已知受害者实际损失为零 → 不能闭合致死战斗', () => {
  for (const outcome of ['loss', 'win']) {
    const s = setup(), playerId = s.id(0), gameRound = 4, opponentId = s.id(3);
    record(s, 'battle.result', { playerId, gameRound }, { opponentId, outcome, ghost: false, lethal: true });
    record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: opponentId, damage: 0, outcome });
    const victimId = outcome === 'loss' ? playerId : opponentId;
    const killerId = outcome === 'loss' ? opponentId : playerId;
    if (outcome === 'win') record(s, 'damage', { playerId: victimId, gameRound, occurrence: 1 },
      { killerId, damage: 0, outcome: 'loss' });
    record(s, 'kill', { victimId, gameRound }, { killerId, lethal: true });
    assert.equal(read(s, 'kills').state, 'conflict', outcome);
  }
});

test('R1.5 击杀覆盖一致性：不能只挑第一条伤害而漏掉同回合另一对手', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: s.id(3), damage: 0, outcome: 'win' });
  record(s, 'damage', { playerId, gameRound, occurrence: 2 }, { killerId: s.id(2), damage: 3, outcome: 'loss' });
  assert.notEqual(read(s, 'kills').state, 'known');
  assert.notEqual(read(s, 'damage').state, 'known');
});

test('R1.5 幽灵覆盖：人工生命数值不代替幽灵身份；已知幽灵与真人勇事实矛盾时保留冲突', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4;
  const withoutGhost = result(); delete withoutGhost.value.ghost;
  apply(s, [{ next: false, actual: false, events: [withoutGhost] }]);
  record(s, 'battle.courage', { playerId, gameRound },
    { opponentId: s.id(3), selfHealth: 20, opponentHealth: 30, damage: 3 });
  assert.equal(read(s, 'courage').state, 'unknown');
  record(s, 'battle.result', { playerId, gameRound },
    { opponentId: s.id(3), outcome: 'win', ghost: true, lethal: false });
  assert.equal(read(s, 'courage').state, 'conflict');
});

test('R1.5 覆盖未决：真实击杀可独立成立，已有受害者损失冲突仍需核对范围', () => {
  const s = setup(), options = { frames: [board([3])] };
  apply(s, [capture({ lethal: true }, options), capture({ lethal: true, healthLost: 5, damageApplied: 5 }, options)]);
  assert.equal(roomFacts(s).get('kill', { victimId: s.id(3), gameRound: 4 }).state, 'known');
  assert.equal(read(s, 'kills').state, 'conflict');
});

test('R1.5 覆盖审计：勇与损失的完整范围保留必需的战果和幽灵资格引用', () => {
  const s = setup(), playerId = s.id(0), gameRound = 4, opponentId = s.id(3);
  record(s, 'battle.result', { playerId, gameRound }, { opponentId, outcome: 'win', ghost: false, lethal: false });
  record(s, 'battle.courage', { playerId, gameRound }, { opponentId, selfHealth: 20, opponentHealth: 30, damage: 3 });
  record(s, 'damage', { playerId, gameRound, occurrence: 1 }, { killerId: opponentId, damage: 0, outcome: 'win' });
  for (const metric of ['courage', 'damage']) {
    const row = read(s, metric);
    assert.equal(row.state, 'known');
    assert.ok(row.refs.some(ref => ref.kind === 'battle.result'), metric);
  }
});
