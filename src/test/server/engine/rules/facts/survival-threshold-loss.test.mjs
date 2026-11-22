import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoom } from '#test/server/support/room-builder.mjs';
import { whole } from '#server/engine/rules/shared/windows.mjs';
import { applyProductionFact, createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';

// 招募阶段失去可被击杀门槛：只由裁判登记，每次动作一条，同回合用次序区分；没有自动来源。
const players = 'ABCDEFGH'.split('');
function fixture() {
  let next = 0;
  const room = buildRoom({ id: 'threshold-loss', game: 2, players });
  const record = (key, value) => applyProductionFact(room, { operationId: `threshold-loss-operation-${++next}`,
    type: 'record_rule_fact', kind: 'survival.thresholdLoss', key, value }, { isJudge: true, name: 'Judge' },
  { now: () => '2026-11-21T00:00:00.000Z', id: () => `threshold-loss-${next}` });
  return { room, record, list: key => createProductionFacts(room).observe('survival.thresholdLoss', whole(), key) };
}

test('threshold loss: two actions in one round → two separate known rows with round, order and cause', () => {
  const f = fixture();
  f.record({ playerId: 'A', gameRound: 6, occurrence: 1 }, { cause: 'armor' });
  f.record({ playerId: 'A', gameRound: 6, occurrence: 2 }, { cause: 'ice_block' });
  f.record({ playerId: 'B', gameRound: 6, occurrence: 1 }, { cause: 'armor' });
  const rows = f.list({ playerId: 'A' });
  assert.equal(rows.state, 'known');
  assert.deepEqual(rows.value.map(({ playerId, gameRound, occurrence, cause }) => ({ playerId, gameRound, occurrence, cause })), [
    { playerId: 'A', gameRound: 6, occurrence: 1, cause: 'armor' }, { playerId: 'A', gameRound: 6, occurrence: 2, cause: 'ice_block' }]);
});

const invalid = [
  { condition: '原因不是叠甲或寒冰屏障', key: { playerId: 'A', gameRound: 6, occurrence: 1 }, value: { cause: 'heal' }, status: 400 },
  { condition: '缺同回合次序', key: { playerId: 'A', gameRound: 6 }, value: { cause: 'armor' }, status: 400 },
  { condition: '不在本房间的选手', key: { playerId: 'Z', gameRound: 6, occurrence: 1 }, value: { cause: 'armor' }, status: 400 },
];
for (const { condition, key, value, status } of invalid) test(`threshold loss: ${condition} → rejected`, () => {
  const f = fixture(), before = structuredClone(f.room);
  assert.throws(() => f.record(key, value), { status });
  assert.deepEqual(f.room, before);
});

test('threshold loss: same player, round and order recorded twice → second is rejected', () => {
  const f = fixture(), key = { playerId: 'A', gameRound: 6, occurrence: 1 };
  f.record(key, { cause: 'armor' });
  assert.throws(() => f.record(key, { cause: 'ice_block' }), { status: 409 });
});

test('threshold loss: nothing recorded → no rows and not proven complete (no automatic source)', () => {
  const rows = fixture().list({ playerId: 'A' });
  assert.deepEqual(rows.items, []); assert.equal(rows.state, 'unknown');
});
