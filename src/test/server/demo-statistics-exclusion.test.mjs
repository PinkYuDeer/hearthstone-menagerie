import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { accountAnimals, accountPlayerRounds, accountStats } from '#server/accounts/account-stats.mjs';
import { animalStats } from '#server/engine/animal-stats.mjs';
import { godServiceEvents } from '#server/achievements/god-bureau.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createServer } from '#server/server.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { fixture, fastForward } from '#test/server/support/demo-tutorials.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const roleOf = pick => (typeof pick === 'object' ? pick?.animalKey : pick);

test('演示局不进入账号统计、动物统计和上帝服务：演示引擎由明确配置标记，服务器房间表里没有演示房', async t => {
  const f = fixture({ seed: 31 });
  assert.equal(fastForward(f).finished, true);
  const demo = f.entry.engine, finished = stored(f.raw());
  assert.equal(demo.options.isolatedDemo, true, 'isolated demos carry an explicit construction marker');
  const name = finished.players[0].name, roleId = roleOf(finished.games[0].records.draft.picks[finished.players[0].id]);

  // Control: the very same finished rooms, read as ordinary history, would be counted.
  const plain = { rooms: structuredClone(demo.rooms) };
  assert.ok(accountPlayerRounds(plain, name) > 0, 'control history counts the demo player rounds');
  assert.ok(accountStats(plain, name).matches.length > 0, 'control history lists the demo matches');
  const counted = animalStats(plain, roleId);
  assert.ok(counted.versions.reduce((sum, version) => sum + version.rounds, counted.unversioned.rounds) > 0,
    'control history counts the demo rounds for the animal');

  assert.equal(accountPlayerRounds(demo, name), 0);
  assert.deepEqual(accountStats(demo, name).matches, []);
  assert.deepEqual(accountAnimals(demo, name).animals, accountAnimals({ rooms: {} }, name).animals);
  assert.deepEqual(animalStats(demo, roleId), animalStats({ rooms: {} }, roleId));
  assert.deepEqual(godServiceEvents(demo), []);
  assert.throws(() => { new RoomEngine({}, {}).isolatedDemo = true; }, TypeError, 'engine fields cannot be added after construction');

  // The server feeds statistics from its own engine and archive; a demo room never enters either.
  const root = join(temporaryRoot, 'tmp', 'beta-guard-demo-stats');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 0, authEnabled: false });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    server.closeEventStreams(); server.closeAllConnections(); await new Promise(done => server.close(done));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/demo/rooms`, { method: 'POST' });
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.ok(created.room?.display?.roomId);
  assert.deepEqual([...server.tournamentEngine.roomIds()], [], 'the demo room lives only in its isolated engine');
});
