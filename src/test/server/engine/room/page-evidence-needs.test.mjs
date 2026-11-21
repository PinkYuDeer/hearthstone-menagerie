import assert from 'node:assert/strict';
import test from 'node:test';
import { declare, rank, sourceScenario } from '#test/server/support/room.mjs';

const needs = (s, actor) => s.engine.getRoomPage(s.roomId, actor?.token).registrations.filter(row => row.id.startsWith('need:'));

test('无伴侣时推导缺的事实只对裁判列为补证项；照补证项登记后列表清空，局后才能进入结算', () => {
  const s = sourceScenario('wolf', 'native');
  declare(s, { targetIds: [s.id(1), s.id(2), s.id(3)] });
  s.start();
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]);
  s.act('finish_game');
  const [need, ...others] = needs(s, s.judge);
  assert.deepEqual(others, []);
  assert.equal(need.status, 'required');
  assert.equal(need.command.payload.kind, 'kill.coverage');
  assert.deepEqual(need.values.key, { playerId: s.id(0), metric: 'kills', fromRound: 1, throughRound: 20 });
  for (const actor of [s.players[0], s.players[1], null]) assert.deepEqual(needs(s, actor), []);
  assert.throws(() => s.prepare(), { status: 409 });
  s.act(need.command.type, { ...need.command.payload, key: need.values.key,
    value: { closed: true, complete: true, noTrigger: true }, operationId: 'need-wolf-kill-coverage' });
  assert.deepEqual(needs(s, s.judge), []);
  s.prepare();
  assert.equal(s.stored().phase, 'settlement');
});
