import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, entryLessons, fastForward } from '#test/server/support/demo-tutorials.mjs';

test('judge tutorial entry and three-round graduation', () => {
  const f = fixture({ accountId: 'acc-judge', seed: 30 });
  f.action({ type: 'demo_mode', mode: 'judge' });
  entryLessons(f, 'judge');
  const result = fastForward(f);
  assert.equal(result.finished, true);
  const finished = f.raw();
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.rounds.length, 3);
  assert.ok(result.visitedPostgame, 'the judge tutorial covers the postgame review');
  const snapshot = f.rooms.snapshot(f.entry);
  assert.equal(snapshot.demo.mode, 'judge');
  assert.equal(snapshot.demo.graduation?.id, 'judge_tutorial');
  assert.equal(f.graduates.length, 1);
});
