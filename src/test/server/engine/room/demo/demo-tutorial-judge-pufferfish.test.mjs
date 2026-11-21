import { stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, entryLessons, fastForward } from '#test/server/support/demo-tutorials.mjs';

test('judge tutorial graduates when a pufferfish blast projects an earlier end than the physical game', () => {
  const f = fixture({ accountId: 'acc-judge-puffer', seed: 2 });
  f.action({ type: 'demo_mode', mode: 'judge' });
  entryLessons(f, 'judge');
  assert.equal(fastForward(f).finished, true);
  assert.equal(stored(f.raw()).phase, 'finished');
});
