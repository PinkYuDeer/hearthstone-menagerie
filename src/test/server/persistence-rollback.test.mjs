import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';

function scenario() {
  const engine = new RoomEngine({}, { id: (() => { let n = 0; return () => `rollback-event-${++n}`; })(),
    joinCodeRandomInt: max => max - 1 });
  const judge = engine.createSession({ role: 'judge', name: 'RollbackJudge#1' });
  const room = engine.createRoom(judge.token, { title: 'Rollback persistence' });
  const player = engine.createSession({ role: 'player', name: 'RollbackPlayer#1' });
  return { engine, room, judge, players: [player] };
}

test('room save failure restores memory and returns the original error', async t => {
  const s = scenario(), h = await httpFixture(t, s, { options: { persistenceMode: 'legacy' } });
  const before = await h.view(s.judge);
  const dataFile = join(h.directory, 'rooms.json');
  await rm(dataFile);
  await mkdir(dataFile);
  const logged = [], original = console.error;
  console.error = (...args) => { logged.push(args[0]); };
  let failed;
  try { failed = await h.act('join', { seat: 1 }, s.players[0]); }
  finally { console.error = original; }
  assert.equal(failed.status, 500, JSON.stringify(failed.data));
  assert.ok(logged.some(error => error?.code === 'EPERM' && /rename/.test(error.message)),
    `save failure was masked: ${logged.map(error => `${error?.code}:${error?.message}`).join(' | ')}`);
  assert.deepEqual(await h.view(s.judge), before);
});
