import { stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '#test/server/support/demo-tutorials.mjs';

test('automatic demo polls its observer to a finished three-round room', () => {
  const f = fixture({ accountId: 'acc-auto', seed: 31 });
  f.action({ type: 'demo_mode', mode: 'auto' });
  assert.ok(f.entry.observer, 'auto mode owns an observer controller');
  for (let guard = 0; guard < 4000 && stored(f.raw()).phase !== 'finished'; guard++) {
    f.clock.now += 1_000;
    f.entry.nextAt = 0;
    f.entry.observer.tick();
  }
  assert.equal(f.entry.error, '');
  const finished = stored(f.raw());
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.games.length, 3);
  const snapshot = f.read().room;
  assert.equal(snapshot.demo.mode, 'auto');
  assert.equal(snapshot.demo.observer?.viewLabel, '辅助裁判');
  assert.equal(snapshot.demo.observer?.canNext, false);
  assert.equal(f.entry.graduation, null, 'automatic demonstration never grants a certificate');
});
