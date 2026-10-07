import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, access, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';

async function start(dataFile) {
  const server = await createServer({ dataFile });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function stop(server) {
  server.closeEventStreams?.();
  server.closeAllConnections?.();
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

test('SQLite WAL persistence stores rooms independently and restores after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-sqlite-persistence-'));
  let currentServer = null;
  t.after(async () => {
    if (currentServer) await stop(currentServer);
    await rm(directory, { recursive: true, force: true });
  });
  const dataFile = join(directory, 'rooms.json');
  let harness = await start(dataFile);
  currentServer = harness.server;
  const sessionResponse = await fetch(`${harness.base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'SQLite 裁判', role: 'judge' }) });
  assert.equal(sessionResponse.status, 201);
  const judge = await sessionResponse.json();
  const roomResponse = await fetch(`${harness.base}/api/rooms`, { method: 'POST', headers: { authorization: `Bearer ${judge.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'WAL 测试房间' }) });
  assert.equal(roomResponse.status, 201);
  const room = (await roomResponse.json()).room;
  const secondRoomResponse = await fetch(`${harness.base}/api/rooms`, { method: 'POST', headers: { authorization: `Bearer ${judge.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: '第二个房间' }) });
  assert.equal(secondRoomResponse.status, 201);
  const secondRoom = (await secondRoomResponse.json()).room;
  const renameResponse = await fetch(`${harness.base}/api/rooms/${room.id}/actions`, { method: 'POST', headers: { authorization: `Bearer ${judge.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'rename_room', title: 'WAL 修改后的房间', revision: room.revision }) });
  assert.equal(renameResponse.status, 200);
  await stop(harness.server);
  currentServer = null;

  await assert.rejects(access(dataFile, constants.F_OK));
  await access(`${dataFile}.sqlite`, constants.F_OK);
  const db = new DatabaseSync(`${dataFile}.sqlite`);
  const stored = Object.fromEntries(db.prepare('SELECT id, state FROM rooms').all().map(row => [row.id, JSON.parse(row.state)]));
  db.close();
  assert.equal(Object.keys(stored).length, 2);
  assert.equal(stored[room.id].title, 'WAL 修改后的房间');
  assert.equal(stored[secondRoom.id].title, '第二个房间');

  harness = await start(dataFile);
  currentServer = harness.server;
  assert.equal(harness.server.tournamentEngine.listRooms().find(item => item.id === room.id)?.title, 'WAL 修改后的房间');
});
