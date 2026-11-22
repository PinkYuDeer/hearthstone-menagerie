import test from 'node:test';
import assert from 'node:assert/strict';
import { whole } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts, storedOf } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { result, board, capture, apply, fact } from '#test/server/support/ingest-cases/ingest-kill.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 通用击杀：真实致死战果由下一原子榜确认，不依赖专用动物或旧登记', () => {
  const s = setup(); apply(s);
  assert.equal(fact(s).state, 'known');
  assert.equal(fact(s).value.killerId, s.id(3));
  assert.deepEqual(fact(s).value.alivePlayerIds, s.stored().players.slice(1).map(row => row.id).sort());
  assert.equal(roomFacts(s).observe('kill', whole()).items.length, 1);
  assert.equal(roomFacts(s).get('kill.cause', { victimId: s.id(0) }).value.killerId, s.id(3));
  assert.equal(roomFacts(s).get('eliminationRound', { playerId: s.id(0) }).value, 4);
  assert.equal((storedOf(s).live.combatEvents ?? []).length, 0);
});

test('R1.5 击杀时点：缺闭合保持缺证，非致死后死亡、无战斗淘汰和尸体不造击杀', () => {
  const s = setup(), corpseEnd = board();
  corpseEnd.payload.players[3].health = 0;
  for (const item of [capture([result()], []), capture([], [board()], { actual: false }), capture([result({ lethal: false })]),
    capture([result()], [corpseEnd], { health: 0 }), capture([result()], [board()], { actual: false }), capture([result()], [board(0, 6)]),
    capture([result()], [board()], { interrupted: true }),
    capture([result()], [board()], { sourceContext: { intervalId: null } })]) {
    apply(s, [item]); assert.equal(fact(s).state, 'unknown');
  }
  apply(s, [capture([result()], []), capture([], [board()], { actual: false })]);
  assert.equal(fact(s).state, 'unknown', '独立来源不能拼接致死和确认榜');
  apply(s, [capture([result()], [board(30)]), capture([], [], { actual: false })]);
  assert.equal(fact(s).state, 'conflict', '明确致死与下一榜存活矛盾');
  apply(s, [capture([result()], [board(0), board(30, 6, 9)]), capture([], [], { actual: false })]);
  assert.equal(fact(s).state, 'conflict', '不能挑旧死亡榜而忽略后来又存活的反证');
  apply(s, [capture([result()], [board(0, 4, 3), board(0)]), capture([], [], { actual: false })]);
  assert.equal(fact(s).state, 'conflict', '本回合开始已死不能再次真正击杀');
});

test('R1.5 击杀多视角：双方只记同一物理事件，非致死与归属反证保留冲突', () => {
  const s = setup(), reverse = capture([result({ localPlayerId: 4, opponentPlayerId: 1, outcome: 'win' })], [board()], {
    opponent: 0, accountId: 'facts-account-3', sourceContext: { localPlayerId: 4, perspectiveOwner: 4 },
  });
  apply(s, [capture(), reverse]);
  assert.equal(fact(s).state, 'known');
  assert.equal(roomFacts(s).observe('kill', whole()).items.length, 1);
  apply(s, [capture(), capture([result({ healthLost: 9, damageApplied: 11 })])]);
  assert.equal(fact(s).state, 'known', '金额有分歧但不改变已证实的击杀归属与致死');
  apply(s, [capture(), capture([result({ lethal: false })], [])]);
  assert.equal(fact(s).state, 'conflict', '不能丢掉未闭合来源的严格非致死反证');
  apply(s, [capture(), capture([], [], { actual: true, opponent: 2 })]);
  assert.equal(fact(s).state, 'conflict', '对位反证不能经伤害投影降级后消失');
});

test('R1.5 首次击杀：单次自动击杀和完整存活名单不能冒充此前所有回合覆盖', () => {
  const s = setup(); apply(s);
  assert.equal(fact(s).state, 'known');
  const facts = roomFacts(s);
  assert.equal(facts.get('kill.first', { playerId: s.id(3) }).state, 'unknown');
  const candidate = facts.observe('kill.first', whole(), { playerId: s.id(3) }).items[0];
  assert.equal(candidate.state, 'known');
  assert.equal(candidate.candidate.ready, true);
  assert.equal(candidate.candidate.window.until, 4);
});

test('R1.5 击杀尸体反证：本回合开始已死的击杀者不能给其真人登记击杀', () => {
  const s = setup(), start = board(30, 4, 3), end = board();
  start.payload.players[3].health = 0;
  end.payload.players[3].health = 0;
  apply(s, [capture([result()], [start, end])]);
  assert.equal(fact(s).state, 'conflict');
});
