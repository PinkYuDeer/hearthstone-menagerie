import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, whole } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { bindFactGame, opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

const setup = () => { const s = sourceScenario('deer', 'native'); bindFactGame(s); return s; };
const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', ghost: false, healthLost: 8, armorLost: 2, damageApplied: 10, lethal: true, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });
const board = (health = 0, round = 5, seq = 8) => ({ seq, kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: index === 0 ? health : 30,
  })) } });
const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });
const apply = (s, captures = [capture()]) => s.engine.applyIngestFactEvidence(s.room.id, opponentFactSnapshot(s, { captures }));
const key = s => ({ victimId: s.id(0), gameRound: 4 });
const fact = s => createRoomFacts(s.room).get('kill', key(s));

test('R1.5 通用击杀：真实致死战果由下一原子榜确认，不依赖专用动物或旧登记', () => {
  const s = setup(); apply(s);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.killerId, s.id(3));
  assert.deepEqual(fact(s).value.alivePlayerIds, s.room.players.slice(1).map(row => row.id).sort());
  assert.equal(createRoomFacts(s.room).observe('kill', whole()).items.length, 1);
  assert.equal(createRoomFacts(s.room).get('kill.cause', { victimId: s.id(0) }).value.killerId, s.id(3));
  assert.equal(createRoomFacts(s.room).get('eliminationRound', { playerId: s.id(0) }).value, 4);
  assert.equal((s.room.current.combatEvents ?? []).length, 0);
});

test('R1.5 击杀时点：缺闭合保持缺证，非致死后死亡、无战斗淘汰和幽灵不造击杀', () => {
  const s = setup();
  for (const item of [capture([result()], []), capture([], [board()]), capture([result({ lethal: false })]),
    capture([result({ ghost: true })]), capture([result()], [board(0, 6)]),
    capture([result()], [board()], { interrupted: true }),
    capture([result()], [board()], { sourceContext: { intervalId: null } })]) {
    apply(s, [item]); assert.equal(fact(s).state, 'unknown');
  }
  apply(s, [capture([result()], []), capture([], [board()])]);
  assert.equal(fact(s).state, 'unknown', '独立来源不能拼接致死和确认榜');
  apply(s, [capture([result()], [board(30)])]);
  assert.equal(fact(s).state, 'conflict', '明确致死与下一榜存活矛盾');
  apply(s, [capture([result()], [board(0), board(30, 6, 9)])]);
  assert.equal(fact(s).state, 'conflict', '不能挑旧死亡榜而忽略后来又存活的反证');
  apply(s, [capture([result()], [board(0, 4, 3), board(0)])]);
  assert.equal(fact(s).state, 'conflict', '本回合开始已死不能再次真正击杀');
});

test('R1.5 击杀多视角：双方只记同一物理事件，非致死与归属反证保留冲突', () => {
  const s = setup(), reverse = capture([result({ localPlayerId: 4, opponentPlayerId: 1, outcome: 'win' })], [board()], {
    accountId: 'facts-account-3', sourceContext: { localPlayerId: 4, perspectiveOwner: 4 },
  });
  apply(s, [capture(), reverse]);
  assert.equal(fact(s).state, 'known');
  assert.equal(createRoomFacts(s.room).observe('kill', whole()).items.length, 1);
  apply(s, [capture(), capture([result({ healthLost: 9, damageApplied: 11 })])]);
  assert.equal(fact(s).state, 'known', '金额有分歧但不改变已证实的击杀归属与致死');
  apply(s, [capture(), capture([result({ lethal: false })], [])]);
  assert.equal(fact(s).state, 'conflict', '不能丢掉未闭合来源的严格非致死反证');
  apply(s, [capture(), capture([], [], { actual: true, opponent: 2 })]);
  assert.equal(fact(s).state, 'conflict', '对位反证不能经伤害投影降级后消失');
});

test('R1.5 击杀人工更正：原生复制共生共享，撤回恢复自动冲突', () => {
  const s = setup(); apply(s, [capture(), capture([result({ lethal: false })])]);
  assert.equal(fact(s).state, 'conflict');
  s.act('record_rule_fact', { kind: 'kill', key: key(s), value: { killerId: s.id(2), lethal: true },
    operationId: 'kill-correction-operation' });
  for (const requestId of ['native', 'copy', 'symbiosis'])
    assert.equal(createRoomFacts(s.room).restrict(['kill'], { requestId }).get('kill', { ...key(s), requestId }).value.killerId, s.id(2));
  const row = s.room.current.ruleFacts[0];
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回击杀更正', operationId: 'kill-withdraw-operation' });
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 首次击杀：单次自动击杀和完整存活名单不能冒充此前所有回合覆盖', () => {
  const s = setup(); apply(s);
  assert.equal(fact(s).state, 'known');
  const facts = createRoomFacts(s.room);
  assert.equal(facts.get('kill.first', { playerId: s.id(3) }).state, 'unknown');
  const candidate = facts.observe('kill.first', whole(), { playerId: s.id(3) }).items[0];
  assert.equal(candidate.state, 'known');
  assert.equal(candidate.candidate.ready, true);
  assert.equal(candidate.candidate.window.until, 4);
});

test('R1.5 击杀与淘汰：归属冲突不抹掉独立死亡证明，人工移位即时生效且不缓存推导', () => {
  const s = setup(); apply(s, [capture([result()], [board(30, 4, 3), board()]), capture([result({ lethal: false })], [])]);
  assert.equal(fact(s).state, 'conflict');
  assert.equal(createRoomFacts(s.room).get('eliminationRound', { playerId: s.id(0) }).value, 4);
  const moved = setup(); apply(moved);
  moved.act('record_rule_fact', { kind: 'kill', key: key(moved), value: { killerId: moved.id(3), lethal: true },
    operationId: 'kill-move-initial' });
  const row = moved.room.current.ruleFacts[0];
  moved.act('revise_rule_fact', { factId: row.id, version: 1, key: { victimId: moved.id(1), gameRound: 4 },
    value: row.value, note: '更正实际被击杀者', operationId: 'kill-move-victim' });
  assert.equal(fact(moved).state, 'unknown');
  assert.equal(createRoomFacts(moved.room).get('eliminationRound', { playerId: moved.id(0) }).state, 'unknown');
  assert.equal(createRoomFacts(moved.room).get('eliminationRound', { playerId: moved.id(1) }).value, 4);
  moved.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回整条更正', operationId: 'kill-move-withdraw' });
  assert.equal(createRoomFacts(moved.room).get('eliminationRound', { playerId: moved.id(0) }).value, 4);
});

test('R1.5 击杀幽灵反证：本回合开始已死的击杀者不能给其真人登记击杀', () => {
  const s = setup(), start = board(30, 4, 3), end = board();
  start.payload.players[3].health = 0;
  end.payload.players[3].health = 0;
  apply(s, [capture([result()], [start, end])]);
  assert.equal(fact(s).state, 'conflict');
});

test('R1.5 末战没有下一回合招募榜：损失与击杀保持缺证、不生成零值；裁判登记后得出结果', () => {
  const s = setup();
  apply(s, [capture([result()], [])]); // final battle, no next recruit board to confirm it
  const facts = createRoomFacts(s.room), damageKey = { playerId: s.id(0), gameRound: 4, occurrence: 1 };
  for (const [kind, factKey] of [['kill', key(s)], ['damage', damageKey]]) {
    const row = facts.get(kind, factKey);
    assert.equal(row.state, 'unknown', kind);
    assert.match(row.reason ?? '', /_unconfirmed$/, kind);
    assert.equal(row.value, null, kind);
  }
  assert.equal(facts.observe('kill', whole()).items.length, 1);
  assert.equal(facts.observe('kill', whole()).items[0].value, null);
  s.act('record_rule_fact', { kind: 'kill', key: key(s), value: { killerId: s.id(3), lethal: true },
    operationId: 'last-battle-kill-operation' });
  s.act('record_rule_fact', { kind: 'damage', key: damageKey, value: { killerId: s.id(3), damage: 10, outcome: 'loss' },
    operationId: 'last-battle-damage-operation' });
  const after = createRoomFacts(s.room);
  assert.equal(after.get('kill', key(s)).value.killerId, s.id(3));
  assert.equal(after.get('kill', key(s)).value.lethal, true);
  assert.equal(after.get('damage', damageKey).value.damage, 10);
});
