import { stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, entryLessons, fastForward } from '#test/server/support/demo-tutorials.mjs';

test('judge tutorial entry and three-round graduation', () => {
  const f = fixture({ accountId: 'acc-judge', seed: 30 });
  f.action({ type: 'demo_mode', mode: 'judge' });
  entryLessons(f, 'judge');
  const result = fastForward(f);
  assert.equal(result.finished, true);
  const finished = stored(f.raw());
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.games.length, 3);
  assert.ok(result.visitedPostgame, 'the judge tutorial covers the postgame review');
  const snapshot = f.rooms.snapshot(f.entry);
  assert.equal(snapshot.demo.mode, 'judge');
  assert.equal(snapshot.demo.graduation?.id, 'judge_tutorial');
  assert.equal(f.graduates.length, 1);
});

// Seed 2 ends physically at round 19 while a pufferfish blast projects round 18. The rooster's
// postgame check window must be the physical one the review reads, or the check can never close.
test('judge tutorial graduates when a pufferfish blast projects an earlier end than the physical game', () => {
  const f = fixture({ accountId: 'acc-judge-puffer', seed: 2 });
  f.action({ type: 'demo_mode', mode: 'judge' });
  entryLessons(f, 'judge');
  assert.equal(fastForward(f).finished, true);
  assert.equal(stored(f.raw()).phase, 'finished');
});
