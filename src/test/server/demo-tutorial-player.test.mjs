import { stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, entryLessons, fastForward } from '#test/server/support/demo-tutorials.mjs';

test('player tutorial entry and three-round graduation', () => {
  const f = fixture({ accountId: 'acc-player', seed: 30 });
  f.action({ type: 'demo_mode', mode: 'player' });
  entryLessons(f, 'player');
  const result = fastForward(f);
  assert.equal(result.finished, true);
  const finished = stored(f.raw());
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.games.length, 3);
  assert.ok(finished.games.every(round => round.results.length === 8));
  assert.ok(result.visitedPostgame, 'the player tutorial still shows the postgame lesson');
  const snapshot = f.rooms.snapshot(f.entry);
  assert.equal(snapshot.demo.mode, 'player');
  assert.equal(snapshot.demo.graduation?.id, 'player_tutorial');
  assert.equal(f.entry.graduation?.mode, 'player');
  assert.equal(f.graduates.length, 1);
});
