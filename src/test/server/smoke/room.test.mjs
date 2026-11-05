import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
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
  const restored = new TournamentEngine(s.engine.serialize());
  assert.deepEqual(restored.getRoom(s.room.id).rounds[0], archive);
});
