import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { at, ids, physicalFact, room, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

test('局后三视角看同一份已确认的点数；共生与宿主不因公开动画而暴露，撤销确认后不再展示', () => {
  const input = room({ phase: 'postgame' });
  setStored(input, 'game', 2);
  setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).draft.godAnimalKey = 'koi';
  stored(input).draft.picks.A = 'weasel';
  stored(input).decisions.godBinding = { playerId: 'A', gameRound: 1, at };
  for (const [i, playerId] of ids.entries()) physicalFact(input, 'placement.final', { playerId }, { rank: i + 1 }, `place-${playerId}`);
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 18 });
  let seq = 0, calls = 0;
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at, id: () => `private-event-${++seq}`,
    randomInt: () => [1, 4][calls++] });
  const page = token => engine.getRoomPage('room', token);
  const act = (command, data) => engine.action('room', 'judge', {
    ...command.payload, ...data, type: command.type, revision: engine.roomRevision('room') });
  assert.deepEqual(page(null).display.postgame.rolls, []);
  const request = page('judge').registrations.find(row => row.command?.type === 'request_god_skill');
  act(request.command, { payload: {}, operationId: 'private-god-operation-001' });
  const locked = page('judge').display.postgame;
  assert.deepEqual(locked.rolls.map(row => row.dice), [[2, 5]]);
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-A'], ['observer', null]]) {
    const { display, registrations, control } = page(token);
    assert.deepEqual(display.postgame, locked);
    assert.deepEqual(Object.keys(display.postgame.rolls[0]).sort(), ['dice', 'id']);
    assert.doesNotMatch(JSON.stringify(display.postgame), /private|GOD|koi|symbiosis|playerId|useId|animalKey|operationId/);
    if (role !== 'judge') {
      assert.equal(display.symbiosis.boundPlayerId, null);
      assert.equal(display.symbiosis.animalKey, null);
      assert.ok(!registrations.some(r => r.subject.animalKey === 'koi'));
    }
    const work = registrations.filter(row => row.id === 'declare:A:use' || row.id === 'waive:postgame'
      || row.status === 'waiting' && row.kind === 'declaration');
    publicRoomSample(`postgame-display-${role}`, { display: { stage: display.stage, viewingAs: display.viewingAs,
      participants: display.participants.slice(0, 2), postgame: display.postgame }, registrations: work, control });
  }
  const reject = page('judge').registrations.find(row => row.command?.type === 'resolve_skill' && row.command.payload.approved === false);
  act(reject.command, {});
  assert.deepEqual(page(null).display.postgame.rolls, []);
  assert.equal(calls, 2, '读取与更正不重掷');
});
