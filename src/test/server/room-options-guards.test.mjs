import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createServer } from '#server/server.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// A three-game sequential draft needs six bans, eight picks and one unused God ability.
const FIFTEEN = ['elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox',
  'bear', 'skunk', 'pangolin', 'panda', 'hedgehog', 'dog'];
// Stage 10: pools list animalKeys; a former catalog number (27 = dog) is no longer an animal identity.
const MESSAGE = { message: '可用动物池必须包含至少 15 个互不重复的合法动物' };

test('G25 可用动物池少于15只、重复或含非法身份时引擎启动报错，合法的15只池可以建房', () => {
  for (const pool of [FIFTEEN.slice(0, 14), [...FIFTEEN.slice(0, 14), FIFTEEN[0]], [...FIFTEEN.slice(0, 14), 29],
    [...FIFTEEN.slice(0, 14), 27], 'all', null])
    assert.throws(() => new RoomEngine({}, { allowedAnimalKeys: pool }), MESSAGE, JSON.stringify(pool));
  const engine = new RoomEngine({}, { allowedAnimalKeys: FIFTEEN });
  const judge = engine.createSession({ role: 'judge', name: 'PoolGuard#1001' });
  const room = engine.createRoom(judge.token, { title: 'pool guard', plannedRounds: 3 });
  assert.deepEqual(stored(engine.getPrivateRoom(room.id)).settings.allowedAnimalKeys, FIFTEEN);
  const open = new RoomEngine({}, {});
  const other = open.createRoom(open.createSession({ role: 'judge', name: 'PoolGuard#1002' }).token, { title: 'open pool' });
  assert.equal(stored(open.getPrivateRoom(other.id)).settings?.allowedAnimalKeys, undefined, 'no configured pool keeps the full roster');
});

test('G25 服务配置的可用动物池不足15只时服务启动失败', async t => {
  const root = join(temporaryRoot, 'tmp', 'beta-guard-room-options');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const dataFile = join(directory, 'rooms.json');
  await writeFile(dataFile, JSON.stringify({ version: 1, sessions: {}, rooms: {} }));
  await assert.rejects(createServer({ dataFile, authEnabled: false, mengConfig: null, presenceGraceMs: 0,
    engineOptions: { allowedAnimalKeys: FIFTEEN.slice(0, 9) } }), MESSAGE);
});
