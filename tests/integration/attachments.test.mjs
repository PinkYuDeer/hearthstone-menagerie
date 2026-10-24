import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, mkdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createServer } from '../../server.mjs';
import { prepareEntryNoticesAsync, completeEntryNoticesAsync } from '../helpers/integration-entry-notices.mjs';
import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const JPEG = Buffer.from([255, 216, 255, 224, 0, 4, 255, 217]);
const WEBP = Buffer.from('524946460c000000574542505650384c00000000', 'hex');

function forViewer(attachment, actor) {
  const url = new URL(attachment.url, 'http://localhost');
  url.searchParams.set('token', actor.token);
  return { ...attachment, url: `${url.pathname}${url.search}` };
}

async function harness(t, { autoConfirmScoreSkills = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-attachments-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  let base;
  async function start() {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, draftWorkflowVersion: 2, executionWorkflowVersion: 1, autoConfirmScoreSkills } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  }
  async function upload(game, actor, requestId, { body = PNG, name = '阵容截图.png', mimeType = 'image/png', status = 201, duplex } = {}) {
    const response = await fetch(`${base}/api/rooms/${game.room.id}/attachments`, { method: 'POST', headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), 'X-Skill-Request': requestId, 'X-File-Name': encodeURIComponent(name), 'Content-Type': mimeType }, body, ...(duplex ? { duplex } : {}) });
    const value = await response.json();
    assert.equal(response.status, status, `upload: ${JSON.stringify(value)}`);
    return value;
  }
  return { api, upload, directory, dataFile, get base() { return base; }, async restart() { await stop(); await start(); } };
}

async function fixture(h, title = '截图测试') {
  const judge = await h.api('/api/session', { method: 'POST', body: { name: `${title}裁判#1000`, role: 'judge' }, status: 201 });
  const actors = [];
  let { room } = await h.api('/api/rooms', { method: 'POST', token: judge.token, body: { title, plannedRounds: 1 }, status: 201 });
  async function action(actor, type, payload = {}, status = 200) {
    const value = await h.api(`/api/rooms/${room.id}/actions`, { method: 'POST', token: actor.token, body: hawkArmorAction(room, actor, { type, revision: room.revision, ...payload }), status });
    if (value.room) room = (await h.api(`/api/rooms/${room.id}`, { token: judge.token })).room;
    return value;
  }
  for (let seat = 1; seat <= 8; seat++) {
    const actor = await h.api('/api/session', { method: 'POST', body: { name: `${title}选手${seat}#1000`, role: 'player' }, status: 201 });
    actors.push(actor);
    await action(actor, 'join', { seat });
  }
  await action(judge, 'begin_ban');
  for (const [index, playerId] of room.current.banOrder.entries()) await action(judge, 'ban', { playerId, roles: [index + 1] });
  await action(judge, 'advance');
  await action(judge, 'draw');
  await action(judge, 'advance');
  assert.equal(room.phase, 'pregame');
  const fox = room.players.find((player) => room.current.picks[player.id] === 16);
  const target = room.players.find((player) => room.current.picks[player.id] === 12);
  const actorFor = (player) => actors.find((actor) => actor.name === player.name);
  await action(actorFor(fox), 'request_skill', { payload: { targetId: target.id } });
  const requestId = room.current.skills.at(-1).id;
  await action(judge, 'require_skill_evidence', { requestId, required: true });
  return { judge, actors, fox, target, actorFor, requestId, action, get room() { return room; } };
}

test('screenshots are authorized, safely served, attached to replies and available after restart', async (t) => {
  const h = await harness(t);
  const game = await fixture(h);
  const actor = game.actorFor(game.target);
  const { attachment } = await h.upload(game, actor, game.requestId);
  assert.deepEqual(attachment.uploadedBy, { name: actor.name, role: 'player', playerId: game.target.id });
  assert.equal(attachment.requestId, game.requestId);
  assert.equal(attachment.name, '阵容截图.png');
  assert.equal(attachment.mimeType, 'image/png');
  assert.equal(attachment.size, PNG.length);
  assert.equal(attachment.url, `/api/rooms/${game.room.id}/attachments/${attachment.id}?token=${actor.token}`);
  assert.equal(JSON.stringify(attachment).includes(h.directory), false);
  const image = await fetch(`${h.base}${attachment.url}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.ok(image.headers.get('content-disposition').startsWith('inline;'));
  assert.ok(image.headers.get('content-disposition').includes(encodeURIComponent('阵容截图.png')));
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  const head = await fetch(`${h.base}${attachment.url}`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  for (const method of ['GET', 'HEAD']) for (const source of [{ 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }]) {
    const denied = await fetch(`${h.base}${attachment.url}`, { method, headers: { ...source, Range: 'bytes=0-10', 'If-None-Match': '*' } });
    assert.equal(denied.status, 403, method + ' cross-site attachment'); assert.equal(denied.headers.get('etag'), null);
    assert.doesNotMatch(denied.headers.get('content-type') ?? '', /image/); await denied.body?.cancel();
  }
  const sameOrigin = await fetch(`${h.base}${attachment.url}`, { method: 'HEAD', headers: { Origin: h.base, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(sameOrigin.status, 200);
  await game.action(game.judge, 'require_skill_evidence', { requestId: game.requestId, required: true });
  await game.action(game.judge, 'resolve_skill', { requestId: game.requestId, approved: true }, 409);
  await game.action(actor, 'reply_skill', { requestId: game.requestId, note: '当前阵容已提交', attachments: [attachment.id] });
  assert.deepEqual(game.room.current.skills.find(item => item.id === game.requestId).replies[0].attachments, [forViewer(attachment, game.judge)]);
  await h.restart();
  const restored = await h.api(`/api/rooms/${game.room.id}`, { token: game.judge.token });
  assert.deepEqual(restored.room.current.skills.find(item => item.id === game.requestId).replies[0].attachments, [forViewer(attachment, game.judge)]);
  const restoredImage = await fetch(`${h.base}${attachment.url}`);
  assert.equal(restoredImage.status, 200);
  assert.deepEqual(Buffer.from(await restoredImage.arrayBuffer()), PNG);
  // Same screenshot can be referenced again after the metadata cache is rebuilt.
  await game.action(actor, 'reply_skill', { requestId: game.requestId, note: '重启后核对', attachments: [attachment.id] });
  await game.action(game.judge, 'resolve_skill', { requestId: game.requestId, approved: true });
  assert.equal(game.room.current.skills.find(item => item.id === game.requestId).status, 'approved');
  const saved = JSON.parse(await readFile(join(h.directory, 'attachments', 'metadata.json'), 'utf8'));
  assert.equal(saved.attachments[attachment.id].roomId, game.room.id);
  assert.deepEqual(await readdir(join(h.directory, 'attachments', game.room.id)), [`${attachment.id}.png`]);
});

test('only current request participants may upload and forged or borrowed attachments cannot be replied with', async (t) => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const game = await fixture(h);
  const owner = game.actorFor(game.fox);
  const target = game.actorFor(game.target);
  const uninvolved = game.actors.find((actor) => ![owner.name, target.name].includes(actor.name));
  const outsider = await h.api('/api/session', { method: 'POST', body: { name: '其他房间裁判#1000', role: 'judge' }, status: 201 });
  await h.upload(game, null, game.requestId, { status: 403 });
  await h.upload(game, outsider, game.requestId, { status: 403 });
  await h.upload(game, uninvolved, game.requestId, { status: 403 });
  await h.upload(game, target, randomUUID(), { status: 404 });
  const { attachment } = await h.upload(game, target, game.requestId);
  await game.action(owner, 'reply_skill', { requestId: game.requestId, note: '借用他人的图', attachments: [attachment.id] }, 403);
  await game.action(target, 'reply_skill', { requestId: game.requestId, note: '伪造图', attachments: [randomUUID()] }, 400);
  await game.action(target, 'reply_skill', { requestId: game.requestId, attachments: [attachment.id, attachment.id] }, 400);
  const wolf = game.room.players.find((player) => game.room.current.picks[player.id] === 17);
  await game.action(game.actorFor(wolf), 'request_skill', { payload: { targetIds: [game.target.id, ...game.room.players.filter(player => ![wolf.id, game.target.id].includes(player.id) && game.room.current.picks[player.id] !== 11).slice(0, 2).map(player => player.id)] } });
  const otherRequest = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'require_skill_evidence', { requestId: otherRequest, required: true });
  await game.action(target, 'reply_skill', { requestId: otherRequest, note: '另一次申请的图', attachments: [attachment.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId: game.requestId, note: '裁判可引用本申请的图', attachments: [attachment.id] });
  const otherRoom = await fixture(h, '另一房间');
  const wrongRoom = await fetch(`${h.base}/api/rooms/${otherRoom.room.id}/attachments/${attachment.id}`);
  assert.equal(wrongRoom.status, 404);
  await otherRoom.action(otherRoom.judge, 'reply_skill', { requestId: otherRoom.requestId, note: '跨房间图', attachments: [attachment.id] }, 400);
  const traversal = await fetch(`${h.base}/api/rooms/${game.room.id}/attachments/%2e%2e%2frooms.json`);
  assert.equal(traversal.status, 404);
  await game.action(game.judge, 'kick', { playerId: game.target.id });
  await h.upload(game, target, game.requestId, { status: 403 });
});

test('image format spoofing, unsafe filenames and uploads over 6 MiB are rejected', async (t) => {
  const h = await harness(t);
  const game = await fixture(h);
  const actor = game.actorFor(game.target);
  for (const body of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('<html><script>alert(1)</script></html>'), Buffer.alloc(0)]) {
    await h.upload(game, actor, game.requestId, { body, status: 415 });
  }
  await h.upload(game, actor, game.requestId, { mimeType: 'image/svg+xml', status: 415 });
  await h.upload(game, actor, game.requestId, { mimeType: 'image/jpeg', status: 415 });
  await h.upload(game, actor, game.requestId, { name: '../escape.png', status: 400 });
  await h.upload(game, actor, game.requestId, { name: 'bad\r\n.png', status: 400 });
  await h.upload(game, actor, game.requestId, { body: Buffer.alloc(6 * 1024 * 1024 + 1), status: 413 });
  const chunked = Readable.from([Buffer.alloc(3 * 1024 * 1024), Buffer.alloc(3 * 1024 * 1024 + 1)]);
  await h.upload(game, actor, game.requestId, { body: chunked, duplex: 'half', status: 413 });
  for (const [mimeType, body] of [['image/jpeg', JPEG], ['image/webp', WEBP]]) {
    const { attachment } = await h.upload(game, actor, game.requestId, { mimeType, body });
    const response = await fetch(`${h.base}${attachment.url}`);
    assert.equal(response.headers.get('content-type'), mimeType);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);
  }
});

test('per-request upload limits and per-reply screenshot limits prevent unbounded uploads', async (t) => {
  const h = await harness(t);
  const game = await fixture(h);
  const actor = game.actorFor(game.target);
  const ids = [];
  for (let i = 0; i < 16; i++) ids.push((await h.upload(game, actor, game.requestId)).attachment.id);
  await h.upload(game, actor, game.requestId, { status: 409 });
  await h.upload(game, game.judge, game.requestId, { status: 409 });
  await game.action(actor, 'reply_skill', { requestId: game.requestId, attachments: ids.slice(0, 5) }, 400);
  await game.action(actor, 'reply_skill', { requestId: game.requestId, attachments: ids.slice(0, 4) });
  const files = await readdir(join(h.directory, 'attachments', game.room.id));
  assert.equal(files.length, 16);
  assert.equal(files.some((file) => file.endsWith('.tmp')), false);
});

test('failed metadata persistence removes the uploaded file and permits a clean retry', async (t) => {
  const h = await harness(t);
  const game = await fixture(h);
  const actor = game.actorFor(game.target);
  const metadataFile = join(h.directory, 'attachments', 'metadata.json');
  await mkdir(metadataFile, { recursive: true });
  t.mock.method(console, 'error', () => {});
  await h.upload(game, actor, game.requestId, { status: 500 });
  assert.deepEqual(await readdir(join(h.directory, 'attachments', game.room.id)), []);
  const entries = await readdir(join(h.directory, 'attachments'));
  assert.equal(entries.some((file) => file.endsWith('.tmp')), false);
  await rmdir(metadataFile);
  const { attachment } = await h.upload(game, actor, game.requestId);
  await unlink(join(h.directory, 'attachments', game.room.id, `${attachment.id}.png`));
  await game.action(actor, 'reply_skill', { requestId: game.requestId, attachments: [attachment.id] }, 400);
  assert.equal((await fetch(`${h.base}${attachment.url}`)).status, 404);
});

test('spider lethal scoring never sends forced-elimination notices or grants unrequested killer screenshot access over HTTP', async (t) => {
  const h = await harness(t);
  const game = await fixture(h, '蜘蛛联动截图');
  // The deterministic first-round pool does not include spider. Complete it and
  // draft spider normally in an added round; never seed or mutate server state.
  await game.action(game.judge, 'require_skill_evidence', { requestId: game.requestId, required: false });
  await game.action(game.judge, 'resolve_skill', { requestId: game.requestId, approved: true });
  await prepareEntryNoticesAsync(game);
  await game.action(game.judge, 'start_game');
  await completeEntryNoticesAsync(game);
  for (const [index, player] of game.room.players.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId: player.id });
  await game.action(game.judge, 'finish_game');
  await game.action(game.judge, 'prepare_settlement');
  await game.action(game.judge, 'confirm_settlement');
  await game.action(game.judge, 'add_overtime');
  assert.equal(game.room.roundNumber, 2);
  const banOrder = [...game.room.current.banOrder];
  for (const [index, playerId] of banOrder.entries()) await game.action(game.judge, 'ban', { playerId, roles: index === 0 ? [1, 2, 3, 4] : [5, 6, 7, 8] });
  await game.action(game.judge, 'advance');
  const draft = [18, 10, 12, 17, 11, 20, 14, 19];
  for (const [index, playerId] of game.room.current.pickOrder.entries()) await game.action(game.judge, 'pick', { playerId, roleId: draft[index] });
  await game.action(game.judge, 'advance');
  const spider = game.room.players.find(player => game.room.current.picks[player.id] === 18);
  const victim = game.room.players.find(player => game.room.current.picks[player.id] === 10);
  const killer = game.room.players.find(player => game.room.current.picks[player.id] === 12);
  const unrelated = game.room.players.find(player => game.room.current.picks[player.id] === 17);
  const killerActor = game.actorFor(killer);
  const unrelatedActor = game.actorFor(unrelated);
  await game.action(game.actorFor(spider), 'request_skill', { payload: { targetId: victim.id } });
  const requestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true });
  await game.action(game.judge, 'start_game');

  await h.upload(game, killerActor, requestId, { status: 403 });
  await game.action(killerActor, 'reply_skill', { requestId, note: '尚未发生击杀' }, 403);
  await game.action(game.judge, 'record_combat', { killerId: killer.id, victimId: victim.id, gameRound: 9, damage: 8, lethal: false });
  assert.equal(game.room.current.notices.some(notice => notice.requestId === requestId && notice.targetIds.includes(killer.id)), false);
  await h.upload(game, killerActor, requestId, { status: 403 });
  await game.action(killerActor, 'reply_skill', { requestId, note: '非致死伤害不触发蜘蛛' }, 403);

  await game.action(game.judge, 'record_combat', { killerId: killer.id, victimId: victim.id, gameRound: 10, damage: 15, lethal: true });
  const lethalEventId = game.room.current.combatEvents.at(-1).id;
  const notice = game.room.current.notices.find(item => item.requestId === requestId && item.eventId === lethalEventId);
  assert.equal(notice, undefined);
  assert.equal(game.room.current.skills.find(item => item.id === requestId).targetIds.includes(killer.id), false, 'notice recipients are not evidence collaborators');
  await h.upload(game, killerActor, requestId, { name: '击杀截图.png', status: 403 });
  await game.action(killerActor, 'reply_skill', { requestId, note: '通知对象不可窥探其他选手技能' }, 403);
  const { attachment } = await h.upload(game, game.actorFor(spider), requestId, { name: '申请人记录.png' });
  assert.equal(attachment.uploadedBy.playerId, spider.id);
  assert.equal(attachment.requestId, requestId);
  await game.action(game.actorFor(spider), 'reply_skill', { requestId, note: '申请人提交裁判核对', attachments: [attachment.id] });
  const reply = game.room.current.skills.find(item => item.id === requestId).replies.at(-1);
  assert.equal(reply.playerId, spider.id);
  assert.deepEqual(reply.attachments, [forViewer(attachment, game.judge)]);
  await h.upload(game, unrelatedActor, requestId, { status: 403 });
  await game.action(unrelatedActor, 'reply_skill', { requestId, note: '无关选手不能借联动回复' }, 403);

  const otherRoom = await fixture(h, '蜘蛛跨房隔离');
  await h.upload(otherRoom, killerActor, otherRoom.requestId, { status: 403 });
  await h.upload(game, otherRoom.actorFor(otherRoom.target), requestId, { status: 403 });
  assert.equal((await fetch(`${h.base}/api/rooms/${otherRoom.room.id}/attachments/${attachment.id}`)).status, 404);
  await otherRoom.action(otherRoom.judge, 'reply_skill', { requestId: otherRoom.requestId, note: '跨房间引用击杀者截图', attachments: [attachment.id] }, 400);

  await game.action(game.judge, 'remove_combat', { eventId: lethalEventId });
  assert.equal(game.room.current.combatEvents.length, 1, 'nonlethal damage remains recorded');
  assert.equal(game.room.current.notices.some(item => item.requestId === requestId && item.targetIds.includes(killer.id)), false);
  await h.upload(game, killerActor, requestId, { status: 403 });
  await game.action(killerActor, 'reply_skill', { requestId, note: '撤回击杀后不能继续回复', attachments: [attachment.id] }, 403);
  const retained = game.room.current.skills.find(item => item.id === requestId).replies;
  assert.equal(retained.length, 1, 'revoking new access keeps the already accepted audit reply');
  assert.deepEqual(retained[0].attachments, [forViewer(attachment, game.judge)]);
});
