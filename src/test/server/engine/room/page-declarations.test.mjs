import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';
import { animalKeys } from '#test/server/support/animals.mjs';
import { confirmEntryNotices } from '#test/server/support/room.mjs';

function pregame(godAnimalKey, options = {}) {
  const s = contractRoom({}, options);
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: godAnimalKey });
  const roomId = s.roomId;
  const rows = actor => s.engine.getRoomPage(roomId, actor?.token).registrations;
  const offer = (actor, type, fields = {}) => rows(actor).find(row => row.command?.type === type
    && Object.entries(fields).every(([key, value]) => row.command.payload[key] === value));
  const submit = (actor, row, fields) => {
    assert.ok(row?.command, 'expected an offered declaration command');
    s.act(row.command.type, { ...row.command.payload, ...fields }, actor);
  };
  return { s, rows, offer, submit };
}

test('猴子竞猜每行的选手字段是本房间选手下拉，照这份表单提交八人名次被接受', () => {
  const { s, offer, submit } = pregame('monkey');
  const row = offer(s.judge, 'request_god_skill', { kind: 'use' });
  const item = row.form.properties.payload.properties.predictions.items;
  assert.equal(item.properties.playerId.choicesFrom, 'participants');
  assert.equal(item.properties.rank.choicesFrom, undefined, 'only a player reference becomes a picker');
  publicRoomSample('declaration-pregame-god-monkey', { registrations: [row] });
  const ids = Array.from({ length: 8 }, (_, seat) => s.id(seat));
  submit(s.judge, row, { payload: { predictions: ids.map((playerId, index) => ({ playerId, rank: 8 - index })) } });
  assert.ok(!offer(s.judge, 'request_god_skill', { kind: 'use' }), 'the prediction was accepted and spent the charge');
});

test('原生与共生复制：本人填动物表单，裁判能更正/裁定，提交或撤回后同一清单更新', () => {
  const { s, rows, offer, submit } = pregame('parrot');
  const owner = s.players[0], other = s.players[1], judge = s.judge;
  const request = offer(owner, 'request_skill');
  assert.equal(request.status, 'required');
  const waiting = rows(judge).find(row => row.kind === 'declaration' && row.status === 'waiting' && row.subject.playerId === s.id(0));
  assert.ok(waiting.blocking);
  publicRoomSample('declaration-pregame-player-required', { registrations: [request] });
  publicRoomSample('declaration-pregame-judge-waiting', { registrations: [waiting] });
  submit(owner, request, { payload: { targetId: s.id(1) } });
  const completed = rows(owner).find(row => row.kind === 'declaration' && row.status === 'completed');
  assert.deepEqual(completed.values.payload, { targetId: s.id(1) });
  publicRoomSample('declaration-pregame-player-completed', { registrations: [completed] });
  const requestId = completed.subject.useId;
  assert.ok(!offer(owner, 'request_skill'), 'the charge has been spent');
  for (const actor of [other, null]) assert.ok(!rows(actor).some(row => row.subject.useId === requestId));
  submit(owner, offer(owner, 'revise_skill', { requestId }), { payload: { targetId: s.id(2) } });
  const accept = offer(judge, 'resolve_skill', { requestId, approved: true });
  submit(judge, accept, { payload: accept.values.payload, note: '已核对' });
  const reject = offer(judge, 'resolve_skill', { requestId, approved: false });
  publicRoomSample('declaration-pregame-judge-review', { registrations: [reject] });
  submit(judge, reject, {});
  assert.ok(offer(owner, 'request_skill'));
  assert.ok(!offer(owner, 'revise_skill', { requestId }));
  const copy = offer(judge, 'request_god_skill', { kind: 'copy' });
  assert.ok(!offer(judge, 'request_god_skill', { kind: 'use' }));
  submit(judge, copy, { payload: { targetId: s.id(0) } });
  const borrowed = offer(judge, 'request_god_skill', { kind: 'use' });
  assert.equal(borrowed.subject.animalKey, request.subject.animalKey);
  const stranger = s.engine.createSession({ name: '旁观裁判#1001', role: 'judge' });
  s.act('join_judge', {}, stranger);
  assert.ok(!offer(stranger, 'request_god_skill'), 'auxiliary judge cannot submit a God declaration');
  submit(judge, borrowed, { payload: { targetId: s.id(1) } });
  const used = rows(judge).find(row => row.kind === 'declaration' && row.status === 'completed' && row.subject.useId !== requestId
    && row.subject.animalKey === borrowed.subject.animalKey);
  assert.ok(!offer(stranger, 'revise_skill', { requestId: used.subject.useId }));
  submit(judge, offer(judge, 'withdraw_skill', { requestId: used.subject.useId }), {});
  assert.ok(offer(judge, 'request_god_skill', { kind: 'use' }));
});

test('局中发动机会由真实战斗时钟与抑制决定，不让玩家看到别人或上帝的表单', () => {
  const god = 'electric-eel';
  const allowedAnimalKeys = [...new Set(['cat', ...animalKeys, god])];
  const { s, offer, submit } = pregame(god, { allowedAnimalKeys });
  const judge = s.judge, cat = s.players[0];
  confirmEntryNotices(s);
  s.start();
  s.act('bind_god', { gameRound: 8, playerId: s.id(7) });
  const setClock = (gameRound, phase) => {
    const row = offer(judge, 'record_rule_fact', { kind: 'game.clock' }) ??
      s.engine.getRoomPage(s.roomId, judge.token).registrations.find(row => row.command?.type === 'revise_rule_fact'
        && row.subject.factKind === 'game.clock');
    submit(judge, row, { key: {}, value: { gameRound, phase }, operationId: 'declaration-clock-' + gameRound + phase, note: '时钟核对' });
  };
  assert.ok(!offer(judge, 'request_god_skill'), 'no clock');
  setClock(9, 'recruit');
  assert.ok(!offer(judge, 'request_god_skill'), 'not combat');
  setClock(9, 'combat');
  const ready = offer(judge, 'request_god_skill');
  assert.equal(ready.status, 'available');
  assert.ok(!offer(cat, 'request_god_skill'));
  publicRoomSample('declaration-playing-god-available', { registrations: [ready] });
  submit(judge, ready, { payload: { targetId: s.id(0), gameRound: 9 } });
  assert.ok(!offer(judge, 'request_god_skill'), 'already used this round');
  assert.ok(offer(cat, 'request_skill'), 'next-round suppression has not started');
  setClock(10, 'combat');
  assert.ok(!offer(cat, 'request_skill'), 'suppressed during this round');
  assert.ok(offer(judge, 'request_god_skill'), 'another target can be chosen in a different round');
});

test('上帝席位移交给已进房的另一位裁判后，只有接手的裁判拿到并能提交共生声明，原裁判提交被拒绝', () => {
  const { s, offer, submit } = pregame('monkey');
  const heir = s.engine.createSession({ name: '接手裁判#1001', role: 'judge' });
  s.act('join_judge', {}, heir);
  assert.ok(offer(s.judge, 'request_god_skill', { kind: 'use' }));
  assert.ok(!offer(heir, 'request_god_skill'));
  const transfer = s.engine.getRoomPage(s.roomId, s.judge.token).control.actions
    .find(action => action.command.type === 'transfer_god' && action.command.payload.judgeName === '接手裁判#1001');
  submit(s.judge, transfer, {});
  assert.ok(!offer(s.judge, 'request_god_skill'), 'the original judge no longer holds the God seat');
  const row = offer(heir, 'request_god_skill', { kind: 'use' });
  const predictions = Array.from({ length: 8 }, (_, seat) => ({ playerId: s.id(seat), rank: seat + 1 }));
  assert.throws(() => s.act(row.command.type, { ...row.command.payload, payload: { predictions } }), { status: 403 });
  submit(heir, row, { payload: { predictions } });
  assert.ok(!offer(heir, 'request_god_skill', { kind: 'use' }), 'the heir\'s declaration was accepted and spent the charge');
});
