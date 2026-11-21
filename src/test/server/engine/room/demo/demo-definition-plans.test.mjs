import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoController, DemoEngine } from '#server/tournament/demo.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture() {
  const engine = new DemoEngine({}, { randomInt: max => max - 1,
    demoAnimalRefreshNow: () => Date.parse('2026-11-13T00:00:00.000Z') });
  const judge = engine.createSession({ role: 'judge', name: 'IntentJudge#1001' });
  const room = engine.createRoom(judge.token, { title: 'Pure demo intent boundary' });
  const controller = new DemoController(engine, { random: () => 0.25 });
  for (let seat = 1; seat <= 8; seat++) controller.fillSeat(room.id, judge.token, seat);
  controller.act(room.id, judge.token, { type: 'draw' });
  const input = engine.getPrivateRoom(room.id);
  const player = stored(input).players[0];
  const source = { playerId: player.id, animalKey: stored(input).draft.picks[player.id], token: player.sessionToken };
  return { engine, judge, room, controller, input, source };
}

test('动物demo上下文是无认证信息的只读快照，命令意图的owner认证由driver独立绑定', () => {
  const f = fixture(), before = f.engine.serialize();
  const context = f.controller.demoContext(f.input, f.source, {
    request: { id: 'context-only', payload: { targetId: stored(f.input).players[1].id } },
    own: [], purpose: 'report',
  });
  assert.equal(context.source.token, undefined);
  assert.equal(stored(f.input).creator.sessionToken, f.judge.token);
  assert.equal(context.room.judgeSessionToken, undefined);
  assert.equal(stored(context.room).creator.sessionToken, undefined);
  assert.ok(stored(context.room).players.every(player => player.sessionToken === undefined));
  assert.equal(context.helpers.state, undefined);
  assert.equal(context.helpers.marked('unwritten'), false);
  assert.equal(Object.isFrozen(stored(context.room).live), true);
  assert.equal(Object.isFrozen(context.request.payload), true);
  assert.throws(() => { stored(context.room).draft.picks[f.source.playerId] = 'changed'; }, TypeError);
  assert.deepEqual(f.engine.serialize(), before);

  const owner = stored(f.input).players.find(player => stored(f.input).draft.picks[player.id] === 'wolf');
  const source = { playerId: owner.id, animalKey: 'wolf', token: owner.sessionToken };
  const request = { id: 'intent-preview', playerId: owner.id, animalKey: 'wolf', status: 'approved',
    payload: { targetIds: stored(f.input).players.filter(player => player.id !== owner.id).slice(0, 3).map(player => player.id) } };
  const intent = f.controller.animalPlans(f.input, source, f.judge.token, {
    purpose: 'report', request, animalKey: 'wolf',
  })[0];
  assert.ok(intent);
  assert.equal(intent.token, owner.sessionToken);
  assert.equal(intent.payload.type, 'record_combat');
  assert.equal(intent.payload.revision, undefined, 'the ordinary command wrapper owns the live revision');
  assert.deepEqual(f.engine.serialize(), before, 'requesting a pure plan never executes it');
});
