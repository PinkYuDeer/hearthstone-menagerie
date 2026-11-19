import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { room, sessions, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// The old view told everyone only whether the God was bound; the bound seat learned nothing more until settlement.
test('对局中所有视角只知道共生是否已绑定；被共生者和观战者都看不到共生对象，裁判可见', () => {
  const input = room();
  setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).draft.godAnimalKey = 'skunk';
  stored(input).decisions.godBinding = { playerId: 'C', gameRound: 8, at };
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at });
  for (const [role, token] of [['judge', 'judge'], ['bound', 'player-C'], ['other', 'player-A'], ['observer', null]]) {
    const { display } = engine.getRoomPage('room', token);
    assert.match(display.playing.symbiosisStatus, /^共生已绑定/, role);
    assert.equal(display.symbiosis.boundPlayerId, role === 'judge' ? 'C' : null, role);
    assert.equal(display.symbiosis.animalKey, role === 'judge' ? 'skunk' : null, role);
  }
});
