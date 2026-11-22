import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';

function scenario() {
  const engine = new RoomEngine({}, { id: (() => { let n = 0; return () => `rollback-event-${++n}`; })(),
    joinCodeRandomInt: max => max - 1 });
  const judge = engine.createSession({ role: 'judge', name: 'RollbackJudge#1' });
  const room = engine.createRoom(judge.token, { title: 'Rollback persistence' });
  const player = engine.createSession({ role: 'player', name: 'RollbackPlayer#1' });
  return { engine, roomId: room.id, judge, players: [player] };
}

test('room save failure restores memory and returns the original error', async t => {
  const s = scenario(), h = await httpFixture(t, s);
  const before = await h.view(s.judge);
  // A second connection removes the table the next room write needs.
  const other = new DatabaseSync(join(h.directory, 'rooms.json.sqlite'));
  try { other.exec('DROP TABLE rooms'); } finally { other.close(); }
  const logged = [], original = console.error;
  console.error = (...args) => { logged.push(args[0]); };
  let failed;
  try { failed = await h.act('join', { seat: 1 }, s.players[0]); }
  finally { console.error = original; }
  assert.equal(failed.status, 500, JSON.stringify(failed.data));
  assert.ok(logged.some(error => /no such table: rooms/.test(error?.message)),
    `save failure was masked: ${logged.map(error => `${error?.code}:${error?.message}`).join(' | ')}`);
  assert.deepEqual(await h.view(s.judge), before);
});
