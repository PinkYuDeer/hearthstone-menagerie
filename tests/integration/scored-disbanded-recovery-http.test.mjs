import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createServer } from '../../server.mjs';

test('startup recovers scored disbanded archives into history once and preserves future dissolutions after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-disbanded-recovery-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  const stop = async () => { server.closeEventStreams?.(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); server = null; };
  t.after(async () => { if (server) await stop(); await rm(directory, { recursive: true, force: true }); });
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '归档裁判#1234', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: '历史恢复', plannedRounds: 3 });
  for (let i = 0; i < 8; i++) {
    const player = engine.createSession({ name: `恢复选手${i}#${1000 + i}`, role: 'player' });
    engine.action(created.id, player.token, { type: 'join', seat: i + 1, revision: engine.getPrivateRoom(created.id).revision });
  }
  const room = engine.getPrivateRoom(created.id), ids = room.players.map(player => player.id);
  const results = ids.map((playerId, i) => ({ playerId, rank: i + 1, baseScore: 8 - i, skillScore: 0, adjustment: 0, finalScore: 8 - i, note: '', trace: [] }));
  const godResult = { playerId: room.god.id, kind: 'god', judgeName: judge.name, finalScore: 0 };
  room.rounds = [{ number: 1, confirmedAt: '2026-10-20T12:00:00Z', rankings: ids, picks: Object.fromEntries(ids.map((id, i) => [id, i + 2])),
    bans: {}, skills: [], combatEvents: [], skillTrace: [], god: structuredClone(room.current.god), godResult, results }];
  room.phase = 'disbanded'; room.roundNumber = 2;
  room.totals = Object.fromEntries([...results, godResult].map(result => [result.playerId, result.finalScore]));
  delete engine.rooms[room.id];
  await writeFile(dataFile, JSON.stringify(engine.serialize()));
  let db = new DatabaseSync(`${dataFile}.sqlite`);
  db.exec('CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(room.id, JSON.stringify(room)); db.close();
  const start = async () => {
    server = await createServer({ dataFile, authEnabled: false, mengConfig: null });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  };
  const headers = { authorization: `Bearer ${judge.token}`, 'content-type': 'application/json' };
  let base = await start();
  let response = await fetch(`${base}/api/rooms/${room.joinCode}`, { headers });
  assert.equal(response.status, 200);
  const restored = (await response.json()).room;
  assert.equal(restored.phase, 'finished'); assert.equal(restored.roundNumber, 1);
  assert.deepEqual(restored.rounds[0].results, results); assert.deepEqual(restored.totals, room.totals);
  const listing = await (await fetch(`${base}/api/rooms`, { headers })).json();
  assert.equal(listing.rooms.filter(item => item.id === room.id && item.phase === 'finished').length, 1);
  // Restoring history does not consume the right to deliberately void a match.
  response = await fetch(`${base}/api/rooms/${room.id}/actions`, { method: 'POST', headers,
    body: JSON.stringify({ type: 'dissolve_room', revision: restored.revision, voidMatchConfirmed: true }) });
  assert.equal(response.status, 200);
  await stop(); base = await start();
  assert.equal((await fetch(`${base}/api/rooms/${room.id}`, { headers })).status, 404);
  db = new DatabaseSync(`${dataFile}.sqlite`, { readOnly: true });
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(room.id).state).phase, 'disbanded');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM disbanded_match_recoveries').get().n, 1);
  db.close();
});
