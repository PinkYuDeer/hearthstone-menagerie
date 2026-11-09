import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { secondRound, settle } from '#test/server/support/room.mjs';

test('G23/G24 public draft → settlement → archive remains immutable in next game', () => {
  const s = secondRound(['deer', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat'], 'weasel');
  const archive = structuredClone(s.room.rounds[0]);
  s.act('start_game');
  settle(s);
  assert.equal(s.room.phase, 'settlement');
  assert.equal(s.room.current.skillResults.length, 8);
  s.act('confirm_settlement');
  assert.equal(s.room.roundNumber, 3);
  assert.deepEqual(s.room.rounds[0], archive);
  const restored = createTestEngine(s.engine.serialize());
  // Read the same judge view the archive was captured from: the anonymous view
  // intentionally removes the God's private manual binding.
  assert.deepEqual(restored.getRoom(s.room.id, s.judge.token).rounds[0], archive);
});
