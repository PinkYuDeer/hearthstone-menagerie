import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';

test('裁判按本局清单登记、更正和撤回实际回合；本人和旁观者没有裁判表单', () => {
  const s = contractRoom();
  const roomId = s.room.id;
  const forms = token => s.engine.getRoomPage(roomId, token).registrations.filter(row => row.subject.factKind === 'game.clock');
  const clock = () => forms(s.judge.token);
  const send = (entry, fields, operationId) => s.act(entry.command.type, { ...entry.command.payload, ...fields, operationId });
  assert.deepEqual(clock(), []);
  s.act('draw');
  s.act('advance');
  const [add] = clock();
  assert.equal(add.status, 'available');
  publicRoomSample('fact-clock-pregame-judge-available', { registrations: [add] });
  send(add, { key: {}, value: { gameRound: 1, phase: 'recruit' } }, 'page-clock-create-001');
  const [edit] = clock();
  assert.equal(edit.status, 'completed');
  publicRoomSample('fact-clock-pregame-judge-completed', { registrations: [edit] });
  for (const token of [s.players[0].token, null]) assert.deepEqual(forms(token), []);
  send(edit, { ...edit.values, value: { gameRound: 2, phase: 'combat' }, note: '核对画面' }, 'page-clock-revise-001');
  const [changed, withdraw] = clock();
  assert.deepEqual(changed.values.value, { gameRound: 2, phase: 'combat' });
  send(withdraw, { note: '看错了对局' }, 'page-clock-withdraw-001');
  assert.deepEqual(clock(), [add]);
});
