import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer } from '../../server.mjs';
import { AccountHistoryIdentities } from '../../lib/account-history-identities.mjs';
import { gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const PASSWORD = 'Lifecycle-Test!2026';
const OLD_NAME = '历史选手#1234', NEW_NAME = '更名选手#5678';
const TOPIC = { kind: 'new', title: '林鹿', animalName: '林间跃动', body: '这是用来验证账户归属与公开署名的独立测试议题。' };

async function fixture(t) {
  const root = resolve(workPath('tmp', 'account-lifecycle-tests'));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'fixture-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolveClose => server.close(resolveClose));
    if (!resolve(directory).startsWith(root + sep)) throw new Error('Test cleanup path escaped its fixture root');
    await rm(directory, { recursive: true, force: true });
  });
  async function request(path, { cookie, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual',
      headers: { ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const source = await response.text();
    let data; try { data = JSON.parse(source); } catch { data = source; }
    return { status: response.status, data, headers: response.headers,
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await request('/api/auth/register', { body: { name: '独立管理员#9999', password: PASSWORD, inviteCode: invite.code } });
  assert.equal(dev.status, 201);
  server.accounts.grantTutorialAchievement(dev.data.account.id, 'judge');
  const register = async (name = OLD_NAME, { tier = 'ordinary', ...extra } = {}) => {
    const invitation = server.accounts.createInvite(dev.data.account.id, { tier });
    return request('/api/auth/register', { body: { name, password: PASSWORD, inviteCode: invitation.code, ...extra } });
  };
  return { server, request, dev, register, origin };
}

async function stalledWrite(t, h, path, { user, actor, body, method = 'POST' }) {
  const source = JSON.stringify(body);
  // Wait for the server's body reader, proving authentication already ran.
  const reading = new Promise(resolveReading => h.server.prependOnceListener('request', incoming => {
    const listener = name => {
      if (name !== 'readable') return;
      incoming.off('newListener', listener);
      resolveReading();
    };
    incoming.on('newListener', listener);
  }));
  let send;
  const result = new Promise((resolveResult, reject) => {
    send = httpRequest(h.origin + path, { method, headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(source),
      Origin: h.origin, Cookie: user.cookie, ...actor?.headers,
    } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolveResult({ status: response.statusCode,
        data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    send.on('error', reject);
    send.write(source.slice(0, 1));
  });
  t.after(() => send.destroy());
  await reading;
  return () => { send.end(source.slice(1)); return result; };
}

async function session(h, user, role = 'player') {
  const response = await h.request('/api/session', { cookie: user.cookie, body: { role } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return { token: response.data.token, headers: { Authorization: `Bearer ${response.data.token}` } };
}

async function seededMatch(h, user, score = 7, confirmedAt = new Date().toISOString()) {
  const judge = await session(h, h.dev, 'judge');
  const created = await h.request('/api/rooms', { cookie: h.dev.cookie, headers: judge.headers, body: { title: '账户生命周期隔离赛事', plannedRounds: 2 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const player = await session(h, user);
  const joined = await h.request(`/api/rooms/${created.data.room.id}/actions`, { cookie: user.cookie, headers: player.headers,
    body: { type: 'join', seat: 1, revision: created.data.room.revision } });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  const room = h.server.tournamentEngine.getPrivateRoom(created.data.room.id);
  const playerId = room.players[0].id;
  room.phase = 'finished';
  room.roundNumber = 1;
  room.finishedAt = confirmedAt;
  room.rounds = [{ number: 1, confirmedAt: room.finishedAt, picks: { [playerId]: 21 },
    results: [{ playerId, finalScore: score, baseScore: score, rank: 1, trace: [] }],
    achievementReports: [{ playerId, status: 'approved', coinCap: 99 }] }];
  room.current.picks = { [playerId]: 21 };
  room.current.skillResults = [];
  // A completed-score fixture avoids replaying a whole eight-player match;
  // production joins, authentication and account lifecycle remain real HTTP.
  h.server.accounts.db.prepare('UPDATE rooms SET state=? WHERE id=?').run(JSON.stringify(room), room.id);
  const identities = new AccountHistoryIdentities(h.server.accounts.db, {
    resolveAccount: (name, options) => h.server.accounts.resolveHistoricalAccount(name, options),
  });
  identities.syncRoom(room);
  h.server.accounts.grantGameplayAchievements(gameplayAchievementEvents(room));
  return { room, player, playerId };
}

const renameBody = (user, name = NEW_NAME, extra = {}) => ({
  name, currentPassword: PASSWORD, expectedAccountId: user.data.account.id, ...extra,
});
const deleteBody = (user, hideSignature, extra = {}) => ({
  currentPassword: PASSWORD, hideSignature, confirmation: '注销账户', expectedAccountId: user.data.account.id, ...extra,
});

test('requests authenticated before rename or deletion cannot write after their body finishes', async t => {
  const h = await fixture(t);
  for (const action of ['rename', 'delete']) {
    const user = await h.register(`延迟${action}#1234`), actor = await session(h, user);
    const topic = await h.request('/api/discussions', { cookie: user.cookie, headers: actor.headers, body: TOPIC });
    assert.equal(topic.status, 201);
    const id = topic.data.discussion.id;
    const create = await stalledWrite(t, h, '/api/discussions', { user, actor, body: { ...TOPIC, title: '不可创建' } });
    const edit = await stalledWrite(t, h, '/api/discussions/' + id, { user, actor, method: 'PATCH', body: { ...TOPIC, body: '不可修改原文' } });
    const comment = await stalledWrite(t, h, '/api/discussions/' + id + '/comments', { user, actor, body: { body: '不可追加留言' } });
    const visit = await stalledWrite(t, h, '/api/account/visit', { user, body: { page: '/discussions' } });
    const changed = await h.request('/api/account/' + action, { cookie: user.cookie,
      body: action === 'rename' ? renameBody(user, '更改后的延迟账户#1234') : deleteBody(user, true) });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    for (const finish of [create, edit, comment, visit]) assert.equal((await finish()).status, 401, action);
    const db = h.server.accounts.db;
    assert.equal(db.prepare('SELECT body FROM discussion_topics WHERE id=?').get(id).body, TOPIC.body);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_comments WHERE topic_id=?').get(id).n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM discussion_topics WHERE title='不可创建'").get().n, 0);
  }
});

test('rename retains account ID and immutable history while a later owner of the old name starts fresh', async t => {
  const h = await fixture(t), user = await h.register();
  assert.equal(user.status, 201);
  const { room, playerId } = await seededMatch(h, user, 7, '2026-10-12T10:00:00.000Z');
  const before = structuredClone({ players: room.players, rounds: room.rounds });
  const originalStats = await h.request('/api/account/stats', { cookie: user.cookie });
  assert.equal(originalStats.data.summary.totalScore, 7);
  assert.equal((await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user, NEW_NAME, { currentPassword: 'Incorrect-Password!2026' }) })).status, 403);
  assert.equal((await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user, NEW_NAME, { expectedAccountId: h.dev.data.account.id }) })).status, 409);
  assert.equal((await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user, h.dev.data.account.name) })).status, 409);
  assert.equal((await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user), headers: { Origin: 'https://foreign.invalid' } })).status, 403);
  const renamed = await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user) });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.equal(renamed.data.account.id, user.data.account.id);
  assert.equal(renamed.data.account.name, NEW_NAME);
  assert.equal((await h.request('/api/auth/me', { cookie: user.cookie })).data.account, null);
  const stats = await h.request('/api/account/stats', { cookie: renamed.cookie });
  assert.deepEqual(stats.data.summary, originalStats.data.summary);
  assert.deepEqual({ players: room.players, rounds: room.rounds }, before, 'changing a login name never rewrites a recorded tournament');
  assert.equal(room.players.find(player => player.id === playerId).name, OLD_NAME);
  assert.equal((await h.request('/api/auth/login', { body: { name: OLD_NAME, password: PASSWORD } })).status, 401);
  assert.equal((await h.request('/api/auth/login', { body: { name: NEW_NAME, password: PASSWORD } })).status, 200);
  const replacement = await h.register();
  assert.equal(replacement.status, 201);
  assert.notEqual(replacement.data.account.id, user.data.account.id);
  assert.equal((await h.request('/api/account/stats', { cookie: replacement.cookie })).data.summary.rounds, 0);
  assert.equal(h.server.accounts.db.prepare(`SELECT COUNT(*) AS count FROM account_website_visit_days
    WHERE account_id=? AND business_day='2026-10-12'`).get(replacement.data.account.id).count, 0,
  'reused names cannot inherit old tournament attendance as private site visit records');
  h.server.accounts.grantGameplayAchievements(gameplayAchievementEvents(room));
  assert.equal(h.server.accounts.profile(replacement.data.account.id).achievements.some(item => ['golden_miner', 'million_pounds'].includes(item.id)), false);
  await seededMatch(h, replacement, -2);
  assert.equal((await h.request('/api/account/stats', { cookie: replacement.cookie })).data.summary.totalScore, -2);
  assert.equal((await h.request('/api/account/stats', { cookie: renamed.cookie })).data.summary.totalScore, 7);
  assert.equal((await h.request('/api/auth/me', { cookie: h.dev.cookie })).data.account.id, h.dev.data.account.id);
});

test('deletion verifies password and confirmation, revokes old credentials, hides identity and requires signature-inheritance acknowledgement', async t => {
  const h = await fixture(t), user = await h.register(OLD_NAME, { tier: 'sponsor' });
  const { room, player, playerId } = await seededMatch(h, user);
  const selected = await h.request('/api/account/skins', { cookie: user.cookie, method: 'PUT', body: { skinId: 'starry-god', accountName: OLD_NAME } });
  assert.equal(selected.status, 200);
  assert.equal((await h.request('/api/account/delete', { cookie: user.cookie, body: deleteBody(user, true, { confirmation: '' }) })).status, 400);
  assert.equal((await h.request('/api/account/delete', { cookie: user.cookie, body: deleteBody(user, true, { currentPassword: 'Incorrect-Password!2026' }) })).status, 403);
  assert.equal((await h.request('/api/auth/me', { cookie: user.cookie })).data.account.id, user.data.account.id);
  const deleted = await h.request('/api/account/delete', { cookie: user.cookie, body: deleteBody(user, true) });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal(deleted.data.deleted, true);
  assert.equal((await h.request('/api/auth/me', { cookie: user.cookie })).data.account, null);
  assert.equal((await h.request('/api/auth/login', { body: { name: OLD_NAME, password: PASSWORD } })).status, 401);
  assert.equal((await h.request('/api/session', { cookie: h.dev.cookie, headers: player.headers })).status, 403);
  assert.equal((await h.request('/api/profile?name=' + encodeURIComponent(OLD_NAME), { cookie: h.dev.cookie })).status, 404);
  assert.equal((await h.request('/api/profile?id=' + encodeURIComponent(user.data.account.id), { cookie: h.dev.cookie })).status, 404);
  const history = await h.request('/api/rooms/' + room.id, { cookie: h.dev.cookie });
  assert.equal(history.status, 200);
  assert.equal(history.data.room.players.find(item => item.id === playerId).name, '已注销账号');
  assert.equal(history.data.room.players.find(item => item.id === playerId).profileUrl ?? null, null);
  const info = await h.request('/api/auth/registration-info?name=' + encodeURIComponent(OLD_NAME));
  assert.equal(info.status, 200);
  assert.equal(info.data.previouslyDeleted, true);
  assert.equal(info.data.inheritDiscussionSignature, true);
  const missingAcknowledgement = await h.register();
  assert.equal(missingAcknowledgement.status, 409);
  const replacement = await h.register(OLD_NAME, { acknowledgePreviousSignature: true });
  assert.equal(replacement.status, 201, JSON.stringify(replacement.data));
  assert.notEqual(replacement.data.account.id, user.data.account.id);
  assert.equal((await h.request('/api/account/stats', { cookie: replacement.cookie })).data.summary.rounds, 0);
  assert.equal((await h.request('/api/account/skins', { cookie: replacement.cookie })).data.selectedSkinId, 'default');
  assert.equal(replacement.data.account.achievements.some(item => ['sponsor', 'golden_miner', 'million_pounds'].includes(item.id)), false);
  assert.equal((await h.request('/api/rooms/' + room.id, { cookie: replacement.cookie })).data.room.players.find(item => item.id === playerId).name, '已注销账号');
  assert.equal((await h.request('/api/auth/me', { cookie: h.dev.cookie })).data.account.id, h.dev.data.account.id);
});

test('public forum attribution follows rename and explicit re-registration restores the former content ownership', async t => {
  const h = await fixture(t), user = await h.register();
  const author = await session(h, user);
  const created = await h.request('/api/discussions', { cookie: user.cookie, headers: author.headers, body: TOPIC });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const topicId = created.data.discussion.id;
  const commented = await h.request(`/api/discussions/${topicId}/comments`, { cookie: user.cookie, headers: author.headers, body: { body: '这是原作者留下的公开评论，需要随账户更名展示。' } });
  assert.equal(commented.status, 201);
  const renamed = await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user) });
  assert.equal(renamed.status, 200);
  const renamedAuthor = await session(h, renamed);
  const renamedTopic = await h.request('/api/discussions/' + topicId, { cookie: renamed.cookie, headers: renamedAuthor.headers });
  assert.equal(renamedTopic.data.discussion.author.name, NEW_NAME);
  assert.equal(renamedTopic.data.discussion.comments[0].author.name, NEW_NAME);
  assert.equal(renamedTopic.data.discussion.canEdit, true);
  assert.equal((await h.request('/api/account/delete', { cookie: renamed.cookie, body: deleteBody(renamed, false) })).status, 200);
  const deletedTopic = await h.request('/api/discussions/' + topicId, { cookie: h.dev.cookie });
  assert.equal(deletedTopic.data.discussion.author.name, NEW_NAME);
  const replacement = await h.register(NEW_NAME, { acknowledgePreviousSignature: true });
  assert.equal(replacement.status, 201);
  const restoredAuthor = await session(h, replacement);
  const restored = await h.request('/api/discussions/' + topicId, { cookie: replacement.cookie, headers: restoredAuthor.headers });
  assert.equal(restored.data.discussion.canEdit, true);
  assert.equal(restored.data.discussion.comments[0].canEdit, true);
  const edited = await h.request('/api/discussions/' + topicId, { cookie: replacement.cookie, headers: restoredAuthor.headers,
    method: 'PATCH', body: { ...TOPIC, body: TOPIC.body + ' 重新注册后修改。', revision: restored.data.discussion.revision } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal((await h.request('/api/account/stats', { cookie: replacement.cookie })).data.summary.rounds, 0);
});

test('an active participant must leave before rename or deletion, and an explicitly departed player is no longer blocked', async t => {
  const h = await fixture(t), user = await h.register();
  const { room, player, playerId } = await seededMatch(h, user);
  room.phase = 'playing';
  assert.equal((await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user) })).data.code, 'ACCOUNT_IN_ACTIVE_ROOM');
  assert.equal((await h.request('/api/account/delete', { cookie: user.cookie, body: deleteBody(user, false) })).data.code, 'ACCOUNT_IN_ACTIVE_ROOM');
  const left = await h.request(`/api/rooms/${room.id}/actions`, { cookie: user.cookie, headers: player.headers,
    body: { type: 'leave', revision: room.revision } });
  assert.equal(left.status, 200, JSON.stringify(left.data));
  assert.equal(h.server.tournamentEngine.getPrivateRoom(room.id).players.find(item => item.id === playerId).membership, 'left');
  const renamed = await h.request('/api/account/rename', { cookie: user.cookie, body: renameBody(user) });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
});

test('same-name registration cannot recover the former referee or departed player through a fresh room token', async t => {
  const h = await fixture(t), user = await h.register(OLD_NAME, { tier: 'developer' });
  const { room, player, playerId } = await seededMatch(h, user);
  assert.equal((await h.request('/api/account/delete', { cookie: h.dev.cookie, body: deleteBody(h.dev, false) })).status, 200);
  const invite = h.server.accounts.createInvite(user.data.account.id, { tier: 'developer' });
  const replacement = await h.request('/api/auth/register', { body: { name: h.dev.data.account.name, password: PASSWORD,
    inviteCode: invite.code, acknowledgePreviousSignature: true } });
  assert.equal(replacement.status, 201);
  h.server.accounts.grantTutorialAchievement(replacement.data.account.id, 'judge');
  const actor = await session(h, replacement, 'judge');
  const viewed = await h.request('/api/rooms/' + room.id, { cookie: replacement.cookie, headers: actor.headers });
  assert.equal(viewed.status, 200);
  assert.equal(h.server.tournamentEngine.isJudge(room, h.server.tournamentEngine.session(actor.token)), false);
  assert.equal((await h.request(`/api/rooms/${room.id}/actions`, { cookie: replacement.cookie, headers: actor.headers,
    body: { type: 'rename_room', title: '不可冒用旧裁判', revision: room.revision } })).status, 403);
  const activeRoom = h.server.tournamentEngine.getPrivateRoom(room.id);
  activeRoom.phase = 'playing';
  assert.equal((await h.request(`/api/rooms/${room.id}/actions`, { cookie: user.cookie, headers: player.headers,
    body: { type: 'leave', revision: activeRoom.revision } })).status, 200);
  assert.equal((await h.request('/api/account/delete', { cookie: user.cookie, body: deleteBody(user, false) })).status, 200);
  const nextInvite = h.server.accounts.createInvite(replacement.data.account.id);
  const nextPlayer = await h.request('/api/auth/register', { body: { name: OLD_NAME, password: PASSWORD,
    inviteCode: nextInvite.code, acknowledgePreviousSignature: true } });
  const nextActor = await session(h, nextPlayer);
  const recovered = await h.request(`/api/rooms/${room.id}/actions`, { cookie: nextPlayer.cookie, headers: nextActor.headers,
    body: { type: 'rejoin', revision: h.server.tournamentEngine.getPrivateRoom(room.id).revision } });
  assert.equal(recovered.status, 403);
  assert.equal(h.server.tournamentEngine.getPrivateRoom(room.id).players.find(item => item.id === playerId).membership, 'left');
});
