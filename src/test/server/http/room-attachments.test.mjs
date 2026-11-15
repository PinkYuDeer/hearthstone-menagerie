import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, readdir, rename, rm, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { createRoomAttachments } from '#server/http/room-attachments.mjs';
import { createRoomTransactions } from '#server/http/room-store.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

async function directory(t) {
  const parent = join(temporaryRoot, 'tmp', 'room-attachments');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'case-'));
  t.after(async () => {
    if (!resolve(root).startsWith(resolve(parent) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

async function fixture(t) {
  const root = await directory(t);
  const s = sourceScenario('fox', 'native');
  s.start();
  const skill = declare(s, { gameRound: 3, effectiveRound: 4 });
  const { engine } = s;
  const { viewerFor } = createRoomView({ storedRoom: id => engine.storedRoom(id),
    session: token => engine.session(token), isJudge: (room, actor) => engine.isJudge(room, actor) });
  const { queueMutation } = createRoomTransactions({ engine });
  const capabilities = { root, uuid, queueMutation, session: token => engine.session(token),
    storedRoom: id => engine.storedRoom(id), isJudge: (room, actor) => engine.isJudge(room, actor),
    ownedPlayer: (room, actor) => engine.ownedPlayer(room, actor), viewerFor };
  const attachments = await createRoomAttachments(capabilities);
  const upload = (actor = s.players[0]) => attachments.storeAttachment(s.room.id, actor.token, skill.id,
    '证据.png', 'image/png', image);
  return { root, s, skill, attachments, capabilities, upload };
}

test('附件加载：缺失metadata不触发延迟engine能力；非法记录拒绝启动且不修改磁盘', async t => {
  const root = await directory(t);
  const notReady = () => { throw new Error('engine is not constructed'); };
  const capabilities = { root, uuid, queueMutation: notReady, session: notReady, storedRoom: notReady,
    isJudge: notReady, ownedPlayer: notReady, viewerFor: notReady };
  const empty = await createRoomAttachments(capabilities);
  assert.equal(empty.getAttachment(randomUUID()), undefined);
  const id = randomUUID();
  const valid = { id, roomId: randomUUID(), requestId: randomUUID(), name: 'proof', mimeType: 'image/png', size: image.length,
    uploadedBy: { name: 'Owner#1', role: 'player', playerId: randomUUID() } };
  const cases = [
    { version: 2, attachments: {} },
    { version: 1, attachments: [] },
    ...[{ id: randomUUID() }, { roomId: '../room' }, { requestId: 'request' }, { mimeType: 'text/plain' },
      { size: 0 }, { name: null }, { uploadedBy: { name: 'Owner#1', role: 'observer' } },
      { uploadedBy: { name: 'Owner#1', role: 'player', playerId: '../player' } }]
      .map(patch => ({ version: 1, attachments: { [id]: { ...valid, ...patch } } })),
  ];
  for (const state of cases) {
    const text = JSON.stringify(state);
    await writeFile(join(root, 'metadata.json'), text);
    await assert.rejects(createRoomAttachments(capabilities), /读取截图附件失败/);
    assert.equal(await readFile(join(root, 'metadata.json'), 'utf8'), text);
  }
  await writeFile(join(root, 'metadata.json'), JSON.stringify({ version: 1, attachments: { [id]: valid } }));
  assert.deepEqual((await createRoomAttachments(capabilities)).getAttachment(id), valid);
});

test('附件存储：公开动作产生申请后校验提交者，落盘重载与resolver绑定原申请和上传归属', async t => {
  const f = await fixture(t);
  const { s, skill, attachments } = f;
  assert.equal(s.privateRoom().current.records.receipts.declarationReceipts.some(row => row.id === skill.id), false);
  assert.equal(attachments.uploadContext(s.room.id, s.players[0].token, skill.id).uploadedBy.playerId, s.id(0));
  assert.equal(attachments.uploadContext(s.room.id, s.judge.token, skill.id).uploadedBy.role, 'judge');
  assert.throws(() => attachments.uploadContext(s.room.id, s.players[2].token, skill.id), { status: 403 });
  assert.throws(() => attachments.uploadContext(s.room.id, s.players[0].token, 'bad-request'), { status: 400 });
  assert.throws(() => attachments.uploadContext(s.room.id, s.players[0].token, randomUUID()), { status: 404 });
  const before = s.engine.serialize();
  const uploaded = await f.upload();
  assert.equal(s.privateRoom().current.records.receipts.declarationReceipts.some(row => row.id === skill.id), false);
  assert.equal(uploaded.requestId, skill.id);
  assert.equal(uploaded.uploadedBy.playerId, s.id(0));
  assert.equal(uploaded.createdAt, undefined);
  assert.deepEqual(await readFile(attachments.attachmentFile(attachments.getAttachment(uploaded.id))), image);
  const loaded = await createRoomAttachments(f.capabilities);
  const room = s.engine.storedRoom(s.room.id);
  assert.deepEqual(loaded.attachmentResolver(room, s.players[0], skill, [uploaded.id]), [uploaded]);
  assert.deepEqual(loaded.attachmentResolver(room, s.judge, skill, [uploaded.id]), [uploaded]);
  assert.throws(() => loaded.attachmentResolver(room, s.players[2], skill, [uploaded.id]), { status: 403 });
  assert.throws(() => loaded.attachmentResolver(room, s.players[0], { ...skill, id: randomUUID() }, [uploaded.id]), { status: 400 });
  assert.throws(() => loaded.attachmentResolver(room, s.players[0], skill, [uploaded.id, uploaded.id]), { status: 400 });
  assert.throws(() => loaded.attachmentResolver(room, s.players[0], skill, [randomUUID()]), { status: 400 });
  await unlink(loaded.attachmentFile(loaded.getAttachment(uploaded.id)));
  assert.throws(() => loaded.attachmentResolver(room, s.players[0], skill, [uploaded.id]), { status: 400 });
  assert.deepEqual(s.engine.serialize(), before, 'uploads do not mutate the room record');
});

test('附件原子写：metadata替换失败不发布内存记录，并清理新截图与两类临时文件', async t => {
  const f = await fixture(t);
  const original = await f.upload();
  const metadata = join(f.root, 'metadata.json');
  const backup = join(f.root, 'metadata-test-backup.json');
  const saved = await readFile(metadata, 'utf8');
  const beforeFiles = await readdir(join(f.root, f.s.room.id));
  await rename(metadata, backup);
  await mkdir(metadata);
  await assert.rejects(f.upload());
  assert.deepEqual(await readdir(join(f.root, f.s.room.id)), beforeFiles);
  assert.deepEqual((await readdir(f.root)).sort(), [f.s.room.id, 'metadata-test-backup.json', 'metadata.json'].sort());
  assert.deepEqual(f.attachments.getAttachment(original.id), JSON.parse(saved).attachments[original.id]);
  await rm(metadata, { recursive: true });
  await rename(backup, metadata);
  await f.upload();
  const next = JSON.parse(await readFile(metadata, 'utf8'));
  assert.equal(Object.keys(next.attachments).length, 2, 'failed upload was never published in memory');
  assert.equal(next.attachments[original.id].id, original.id);
  assert.equal((await readdir(f.root)).some(name => name.endsWith('.tmp')), false);
});

test('附件队列：同一申请并发上传在共享队列内重检16张上限，失败不增加磁盘记录', async t => {
  const f = await fixture(t);
  const results = await Promise.allSettled(Array.from({ length: 17 }, () => f.upload()));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 16);
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 409);
  const state = JSON.parse(await readFile(join(f.root, 'metadata.json'), 'utf8'));
  assert.equal(Object.keys(state.attachments).length, 16);
  assert.equal((await readdir(join(f.root, f.s.room.id))).length, 16);
});
