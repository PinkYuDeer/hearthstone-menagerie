import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { createServer } from '../../server.mjs';

async function harness(t, { seed = null, persistenceMode = 'sqlite' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-battletag-'));
  const dataFile = join(directory, 'rooms.json');
  const sqliteFile = `${dataFile}.sqlite`;
  if (seed) await writeFile(dataFile, JSON.stringify(seed.state));
  if (seed?.discussions) {
    const db = new DatabaseSync(sqliteFile);
    const discussions = new DiscussionStore(db);
    seed.discussions(discussions);
    db.close();
  }
  let server, base;
  const controllers = new Set();
  const stop = async () => {
    for (const controller of controllers) controller.abort();
    controllers.clear();
    if (!server?.listening) return;
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  };
  const start = async () => {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode, presenceGraceMs: 60000 });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const api = async (path, { token, body, status = 200, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const events = async (id, token) => {
    const controller = new AbortController();
    controllers.add(controller);
    const response = await fetch(`${base}/api/rooms/${id}/events?token=${encodeURIComponent(token)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const initial = decoder.decode((await reader.read()).value);
    assert.match(initial, /data: \{"room":/);
    return { async next() { return decoder.decode((await reader.read()).value); }, close() { controller.abort(); controllers.delete(controller); } };
  };
  return { api, events, start, stop, get server() { return server; } };
}

test('real HTTP login rejects nicknames and normalizes valid BattleTags for both roles', async t => {
  const h = await harness(t);
  for (const role of ['player', 'judge']) {
    for (const name of ['昵称', '#123', '名字#', '名字##123', '名字 #123', '名字#１２３', '名\u200B字#123']) {
      const result = await h.api('/api/session', { body: { role, name }, status: 400 });
      assert.equal(result.code, 'BATTLETAG_INVALID');
    }
    const actor = await h.api('/api/session', { body: { role, name: ' 名字#123 ' }, status: 201 });
    assert.equal(actor.name, '名字#123');
    assert.equal(actor.requiresBattleTag, false);
    assert.deepEqual(await h.api('/api/session', { token: actor.token }), { name: '名字#123', role, requiresBattleTag: false });
  }
});

function legacyFixture() {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '旧裁判', role: 'judge' });
  const player = engine.createSession({ name: '旧选手', role: 'player' });
  const another = engine.createSession({ name: '另一个#123', role: 'player' });
  const created = engine.createRoom(judge.token, { title: '不中断补全身份' });
  engine.action(created.id, player.token, { type: 'join', seat: 1, revision: created.revision });
  engine.action(created.id, another.token, { type: 'join', seat: 2, revision: engine.rooms[created.id].revision });
  const room = engine.rooms[created.id];
  room.current.picks[room.players[0].id] = 12;
  room.current.skills = [{ id: 'kept-skill', playerId: room.players[0].id, kind: 'ability', roleId: 12, payload: { targetId: room.players[1].id }, status: 'pending', submittedBy: { name: player.name, role: 'player', playerId: room.players[0].id } }];
  room.totals[room.players[0].id] = 4.5;
  return { engine, judge, player, another, room, state: engine.serialize() };
}

test('legacy sessions stay readable but cannot mutate rooms, skills or discussions until corrected', async t => {
  const fixture = legacyFixture();
  const h = await harness(t, { seed: fixture });
  assert.equal((await h.api('/api/session', { token: fixture.player.token })).requiresBattleTag, true);
  assert.equal((await h.api(`/api/rooms/${fixture.room.id}`, { token: fixture.player.token })).room.id, fixture.room.id);
  await h.api('/api/discussions', { token: fixture.player.token });
  const blocked = [
    ['/api/rooms', fixture.judge, { title: '不能创建' }],
    [`/api/rooms/${fixture.room.id}/actions`, fixture.player, { type: 'leave', revision: fixture.room.revision }],
    [`/api/rooms/${fixture.room.id}/attachments`, fixture.player, {}],
    ['/api/discussions', fixture.player, { kind: 'new', title: '新动物', animalName: '一句话', body: '正文' }],
  ];
  for (const [path, actor, body] of blocked) {
    const result = await h.api(path, { token: actor.token, body, status: 428 });
    assert.equal(result.code, 'BATTLETAG_REQUIRED');
    assert.equal(result.requiresBattleTag, true);
  }
  const invalid = await h.api('/api/session/identity', { token: fixture.player.token, body: { name: '仍旧昵称' }, status: 400 });
  assert.equal(invalid.code, 'BATTLETAG_INVALID');
  assert.equal(h.server.tournamentEngine.session(fixture.player.token).name, fixture.player.name);
});

test('identity completion retains seats and skill targets, publishes the new ID, and persists across restart', async t => {
  const fixture = legacyFixture();
  const h = await harness(t, { seed: fixture });
  const privateBefore = structuredClone(h.server.tournamentEngine.rooms[fixture.room.id]);
  const stream = await h.events(fixture.room.id, fixture.player.token);
  const corrected = await h.api('/api/session/identity', { token: fixture.player.token, body: { name: ' 新选手#5558 ' } });
  assert.deepEqual(corrected, { token: fixture.player.token, name: '新选手#5558', role: 'player', requiresBattleTag: false });
  assert.match(await stream.next(), /新选手#5558/);
  stream.close();
  const privateAfter = h.server.tournamentEngine.rooms[fixture.room.id];
  assert.equal(privateAfter.players[0].id, privateBefore.players[0].id);
  assert.equal(privateAfter.players[0].sessionToken, privateBefore.players[0].sessionToken);
  assert.equal(privateAfter.players[0].seat, privateBefore.players[0].seat);
  assert.deepEqual(privateAfter.current.picks, privateBefore.current.picks);
  assert.deepEqual(privateAfter.current.skills[0].payload, privateBefore.current.skills[0].payload);
  assert.equal(privateAfter.current.skills[0].submittedBy.name, corrected.name);
  assert.deepEqual(privateAfter.totals, privateBefore.totals);
  const judge = await h.api('/api/session/identity', { token: fixture.judge.token, body: { name: '新裁判#888' } });
  const currentRoom = h.server.tournamentEngine.rooms[fixture.room.id];
  assert.equal(h.server.tournamentEngine.isJudge(currentRoom, h.server.tournamentEngine.session(judge.token)), true);
  assert.equal(currentRoom.god.name, judge.name);
  await h.stop();
  await h.start();
  assert.equal((await h.api('/api/session', { token: corrected.token })).requiresBattleTag, false);
  assert.equal((await h.api(`/api/rooms/${fixture.room.id}`, { token: judge.token })).room.judgeName, judge.name);
  const { room } = await h.api(`/api/rooms/${fixture.room.id}`);
  await h.api(`/api/rooms/${fixture.room.id}/actions`, { token: judge.token, body: { type: 'rename_room', title: '仍有裁判权限', revision: room.revision } });
});

test('identity completion also persists with legacy JSON room storage', async t => {
  const fixture = legacyFixture();
  const h = await harness(t, { seed: fixture, persistenceMode: 'legacy' });
  await h.api('/api/session/identity', { token: fixture.player.token, body: { name: '旧选手#5558' } });
  await h.stop();
  await h.start();
  assert.deepEqual(await h.api('/api/session', { token: fixture.player.token }), { name: '旧选手#5558', role: 'player', requiresBattleTag: false });
  const room = (await h.api(`/api/rooms/${fixture.room.id}`, { token: fixture.player.token })).room;
  assert.equal(room.players[0].name, '旧选手#5558');
  assert.equal(room.totals[room.players[0].id], 4.5);
});

test('completion preserves discussion ownership and migrates topic and comment votes without duplication', async t => {
  const fixture = legacyFixture();
  let topic;
  const h = await harness(t, { seed: { ...fixture, discussions(store) {
    topic = store.create(fixture.player, { kind: 'new', title: '测试动物', animalName: '简介', body: '原帖保留' });
    const comment = store.addComment(topic.id, fixture.player, { body: '原评论保留' }).comments[0];
    store.setVote(topic.id, fixture.player, true, '这个动物能让比赛更有趣也更加公平');
    store.setCommentVote(topic.id, comment.id, fixture.player, 'up');
  } } });
  const corrected = await h.api('/api/session/identity', { token: fixture.player.token, body: { name: '新选手#5558' } });
  let view = (await h.api(`/api/discussions/${topic.id}`, { token: corrected.token })).discussion;
  assert.equal(view.canEdit, true);
  assert.equal(view.author.name, corrected.name);
  assert.equal(view.votedByMe, true);
  assert.equal(view.voteCount, 0);
  assert.equal(view.boosts.length, 1);
  assert.equal(view.boosts[0].author.name, corrected.name);
  assert.equal(view.boosts[0].body, '这个动物能让比赛更有趣也更加公平');
  assert.equal(view.comments[0].canEdit, true);
  assert.equal(view.comments[0].votedDirection, 'up');
  assert.equal(view.comments[0].upVoteCount, 1);
  await h.api(`/api/discussions/${topic.id}`, { method: 'PATCH', token: corrected.token, body: { ...view, title: '修改仍然有效', revision: view.revision } });
  await h.stop();
  await h.start();
  view = (await h.api(`/api/discussions/${topic.id}`, { token: corrected.token })).discussion;
  assert.equal(view.canEdit, true);
  assert.equal(view.votedByMe, true);
  assert.equal(view.voteCount, 0);
  assert.equal(view.boosts.length, 1);
  assert.equal(view.boosts[0].author.name, corrected.name);
  assert.equal(view.comments[0].votedDirection, 'up');
});

test('completion merges both names into one Boost using the latest reason and keeps cancellation aligned', async t => {
  const fixture = legacyFixture();
  const nextName = '新选手#5558';
  let topic;
  const h = await harness(t, { seed: { ...fixture, discussions(store) {
    topic = store.create(fixture.judge, { kind: 'new', title: '另一动物', animalName: '简介', body: '支持这个议题' });
    store.setVote(topic.id, { ...fixture.player, name: nextName, token: 'existing-name-token' }, true, '这是较旧但也有效的另一身份支持理由');
    store.db.prepare('UPDATE discussion_boosts SET created_at = ? WHERE topic_id = ? AND author_name = ?')
      .run('2026-10-01T01:00:00.000Z', topic.id, nextName);
    store.setVote(topic.id, fixture.player, true, '这是旧名字留下的最新支持理由需要保留');
    store.db.prepare('UPDATE discussion_boosts SET created_at = ? WHERE topic_id = ? AND author_name = ?')
      .run('2026-10-02T01:00:00.000Z', topic.id, fixture.player.name);
  } } });

  const corrected = await h.api('/api/session/identity', { token: fixture.player.token, body: { name: nextName } });
  let view = (await h.api(`/api/discussions/${topic.id}`, { token: corrected.token })).discussion;
  assert.equal(view.voteCount, 1);
  assert.equal(view.votedByMe, true);
  assert.equal(view.boosts.length, 1);
  assert.equal(view.boosts[0].author.name, nextName);
  assert.equal(view.boosts[0].body, '这是旧名字留下的最新支持理由需要保留');
  await h.stop();
  await h.start();
  view = (await h.api(`/api/discussions/${topic.id}`, { token: corrected.token })).discussion;
  assert.equal(view.boosts.length, 1);
  assert.equal(view.boosts[0].author.name, nextName);

  view = (await h.api(`/api/discussions/${topic.id}/vote`, {
    token: corrected.token, body: { voted: false },
  })).discussion;
  assert.equal(view.voteCount, 0);
  assert.equal(view.votedByMe, false);
  assert.equal(view.boosts.length, 0);
});

test('offline judge-entered names remain usable while renaming a logged-in identity requires a BattleTag', async t => {
  const h = await harness(t);
  const judge = await h.api('/api/session', { body: { name: '裁判#100', role: 'judge' }, status: 201 });
  const player = await h.api('/api/session', { body: { name: '选手#200', role: 'player' }, status: 201 });
  let room = (await h.api('/api/rooms', { token: judge.token, body: { title: '手动登记' }, status: 201 })).room;
  room = (await h.api(`/api/rooms/${room.id}/actions`, { token: judge.token, body: { type: 'set_seat', seat: 1, name: '临时昵称', revision: room.revision } })).room;
  room = (await h.api(`/api/rooms/${room.id}/actions`, { token: player.token, body: { type: 'join', seat: 2, revision: room.revision } })).room;
  const seated = room.players.find(item => item.name === player.name);
  const invalid = await h.api(`/api/rooms/${room.id}/actions`, { token: judge.token, body: { type: 'rename', playerId: seated.id, name: '不完整昵称', revision: room.revision }, status: 400 });
  assert.equal(invalid.code, 'BATTLETAG_INVALID');
  assert.equal((await h.api('/api/session', { token: player.token })).name, player.name);
});
