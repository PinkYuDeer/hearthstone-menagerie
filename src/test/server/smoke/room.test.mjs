import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { secondRound, settle } from '#test/server/support/room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

test('G23/G24 public draft → settlement → archive remains immutable in next game', () => {
  const s = secondRound(['deer', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat'], 'weasel');
  const archive = structuredClone(s.stored().games[0]);
  s.start();
  settle(s);
  assert.equal(s.stored().phase, 'settlement');
  assert.equal(s.stored().live.skillResults.length, 8);
  s.act('confirm_settlement');
  assert.equal(s.stored().game, 3);
  assert.deepEqual(s.stored().games[0], archive);
  const restored = createTestEngine(s.engine.serialize());
  assert.deepEqual(stored(restored.getPrivateRoom(s.roomId)).games[0], archive);
});
