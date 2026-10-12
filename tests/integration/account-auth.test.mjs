import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';

const PASSWORD = 'Only-A-Test!2026';
async function fixture(t, state) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-account-http-'));
  const dataFile = join(directory, 'rooms.json');
  if (state) await writeFile(dataFile, JSON.stringify(state));
  const server = await createServer({ dataFile, mengConfig: null, presenceGraceMs: 3600000 });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { cookie, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, headers: response.headers, cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  return { server, origin, request, invite, dataFile };
}
async function developer(h) {
  const result = await h.request('/api/auth/register', { body: { name: '开发者#1234', password: PASSWORD, inviteCode: h.invite.code } });
  assert.equal(result.status, 201); return result;
}

test('default service gates all pages, APIs and static assets before loading the inline authentication document', async t => {
  const h = await fixture(t);
  for (const path of ['/', '/manual.html#reflection-rules', '/arena?r=ABC123', '/discussions?topic=x', '/profile', '/meng/']) {
    const response = await h.request(path); assert.equal(response.status, 303, path);
    const redirect = new URL(response.headers.get('location'), h.origin);
    assert.equal(redirect.pathname, '/auth'); assert.ok(redirect.searchParams.get('returnTo').startsWith('/'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const path of ['/assets/forest-entry/loader-poster.webp', '/css/styles.css', '/js/roles.js', '/manual.pdf', '/api/info', '/api/rooms', '/api/discussions', '/api/demo/rooms', '/favicon.ico']) assert.equal((await h.request(path)).status, 401, path);
  const auth = await h.request('/auth?returnTo=%2Farena%3Fr%3DABC123');
  assert.equal(auth.status, 200); assert.match(auth.data, /身份认证/); assert.match(auth.data, /All Rights Reserved/);
  assert.doesNotMatch(auth.data, /<(?:script|img|iframe)\b[^>]*\bsrc\s*=/i);
  assert.doesNotMatch(auth.data, /<link\b[^>]*href\s*=\s*["'](?!data:)/i);
  assert.doesNotMatch(auth.data, /@import|url\(\s*["']?https?:/i);
  assert.match(auth.headers.get('content-security-policy'), /default-src 'none'/);
});

test('invite registration, passwords and HttpOnly session unlock pages and preserve the room destination', async t => {
  const h = await fixture(t), dev = await developer(h);
  assert.match(dev.headers.get('set-cookie'), /HttpOnly/); assert.match(dev.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal(dev.data.account.inviteTier, 'developer'); assert.equal(dev.data.account.remaining, null);
  assert.equal(JSON.stringify(dev.data).includes(PASSWORD), false); assert.equal(Object.hasOwn(dev.data, 'token'), false);
  for (const path of ['/', '/profile', '/arena?r=ABC123', '/discussions', '/css/styles.css']) assert.equal((await h.request(path, { cookie: dev.cookie })).status, 200, path);
  const returned = await h.request('/auth?returnTo=%2Farena%3Fr%3DABC123', { cookie: dev.cookie });
  assert.equal(returned.status, 303); assert.equal(returned.headers.get('location'), '/arena?r=ABC123');
  assert.equal((await h.request('/auth?returnTo=//evil.example', { cookie: dev.cookie })).headers.get('location'), '/');
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: 'Wrong-Password2026' } })).status, 401);
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: PASSWORD } })).status, 200);
});

test('ordinary accounts can redeem permission upgrades; children cannot distribute and quotas/expiry are server enforced', async t => {
  const h = await fixture(t), dev = await developer(h);
  const invite = (await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } })).data.invite;
  const user = await h.request('/api/auth/register', { body: { name: '普通玩家#1000', password: PASSWORD, inviteCode: invite.code } });
  assert.equal(user.status, 201); assert.equal(user.data.account.canInvite, false);
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: {} })).status, 403);
  const upgrade = (await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'beta' } })).data.invite;
  const upgraded = await h.request('/api/account/redeem', { cookie: user.cookie, body: { inviteCode: upgrade.code } });
  assert.equal(upgraded.status, 200); assert.equal(upgraded.data.account.remaining, 2);
  for (let index = 0; index < 2; index++) {
    const child = await h.request('/api/account/invites', { cookie: user.cookie, body: { tier: 'ordinary', expiresAt: null } });
    assert.equal(child.status, 201); assert.ok(Date.parse(child.data.invite.expiresAt) - Date.now() < 7 * 86400000 + 1000);
  }
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: {} })).status, 403);
  assert.equal((await h.request('/api/account/invites', { cookie: user.cookie, body: { tier: 'developer' } })).status, 403);
  assert.equal((await h.request('/api/auth/register', { body: { name: '重复兑换#1234', password: PASSWORD, inviteCode: invite.code } })).status, 400);
});

test('authenticated accounts cannot forge another tournament identity, use another bearer or mutate through a foreign origin', async t => {
  const h = await fixture(t), dev = await developer(h);
  const own = await h.request('/api/session', { cookie: dev.cookie, body: { name: dev.data.account.name, role: 'judge' } });
  assert.equal(own.status, 201);
  assert.equal((await h.request('/api/session', { cookie: dev.cookie, body: { name: '其他选手#1234', role: 'judge' } })).status, 403);
  const other = h.server.tournamentEngine.createSession({ name: '其他选手#1234', role: 'judge' });
  assert.equal((await h.request('/api/rooms', { cookie: dev.cookie, headers: { Authorization: `Bearer ${other.token}` } })).status, 403);
  assert.equal((await h.request('/api/account/invites', { cookie: dev.cookie, body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await h.request('/api/auth/login', { body: { name: dev.data.account.name, password: PASSWORD }, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('forgotten passwords require the bound invitation and revoke old cookies; logout cannot restore the old session', async t => {
  const h = await fixture(t), dev = await developer(h);
  assert.equal((await h.request('/api/auth/recover', { body: { name: dev.data.account.name, inviteCode: 'incorrect', password: 'New-Test-Password2026' } })).status, 403);
  const reset = await h.request('/api/auth/recover', { body: { name: dev.data.account.name, inviteCode: h.invite.code, password: 'New-Test-Password2026' } });
  assert.equal(reset.status, 200); assert.equal((await h.request('/profile', { cookie: dev.cookie })).status, 303);
  assert.equal((await h.request('/api/auth/logout', { cookie: reset.cookie, body: {} })).status, 200);
  assert.equal((await h.request('/profile', { cookie: reset.cookie })).status, 303);
});

test('legacy cookies cannot log in; invitation registration with the same BattleTag retains seats and discussion ownership', async t => {
  const engine = new TournamentEngine(), old = engine.createSession({ name: '原选手#1234', role: 'player' });
  const oldJudge = engine.createSession({ name: '原裁判#5678', role: 'judge' });
  const originalRoom = engine.createRoom(oldJudge.token, { title: '原有赛事', plannedRounds: 3 });
  engine.action(originalRoom.id, old.token, { type: 'join', seat: 1, revision: originalRoom.revision });
  const originalPlayerId = engine.getPrivateRoom(originalRoom.id).players[0].id;
  const h = await fixture(t, engine.serialize()), legacyCookie = `zoo_discussion_token=${old.token}`;
  const migratedAccountId = h.server.accounts.findByName(old.name).id;
  const topicPayload = { kind: 'new', title: '驼鹿', animalName: '林间腾跃', body: '这是认证升级前留下的动物议题。' };
  const seedDb = new DatabaseSync(`${h.dataFile}.sqlite`);
  let topic, comment;
  try {
    const discussions = new DiscussionStore(seedDb);
    topic = discussions.create(old, topicPayload);
    comment = discussions.addComment(topic.id, old, { body: '这是认证升级前留下的评论。' }).comments[0];
  } finally { seedDb.close(); }
  const blocked = await h.request('/profile', { cookie: legacyCookie });
  assert.equal(blocked.status, 303); assert.equal(blocked.cookie, undefined);
  const me = await h.request('/api/auth/me', { cookie: legacyCookie });
  assert.equal(me.status, 200); assert.equal(me.data.account, null); assert.equal(me.cookie, undefined);
  assert.equal((await h.request('/api/session', { headers: { Authorization: `Bearer ${old.token}` } })).status, 401);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { cookie: legacyCookie, headers: { Authorization: `Bearer ${old.token}` } })).status, 401);
  assert.equal((await h.request('/api/auth/login', { body: { name: old.name, password: PASSWORD } })).status, 401);
  assert.equal((await h.request('/api/auth/register', { body: { name: old.name, password: PASSWORD, inviteCode: 'invalid' } })).status, 400);
  const dev = await developer(h);
  const invitation = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } });
  assert.equal(invitation.status, 201);
  const claimed = await h.request('/api/auth/register', { body: { name: old.name, password: PASSWORD, inviteCode: invitation.data.invite.code } });
  assert.equal(claimed.status, 201);
  assert.equal(claimed.data.account.id, migratedAccountId);
  assert.equal(claimed.data.account.name, old.name);
  assert.equal(claimed.data.account.passwordSetupRequired, false);
  assert.equal(claimed.data.account.recoveryInviteBound, true);
  const restored = await h.request('/api/session', { cookie: claimed.cookie, body: { name: old.name, role: 'player' } });
  assert.equal(restored.status, 201); assert.notEqual(restored.data.token, old.token);
  const actorHeaders = { Authorization: `Bearer ${restored.data.token}` };
  const rejoined = await h.request(`/api/rooms/${originalRoom.id}/actions`, { cookie: claimed.cookie, headers: actorHeaders, body: { type: 'join', seat: 1, revision: h.server.tournamentEngine.getPrivateRoom(originalRoom.id).revision } });
  assert.equal(rejoined.status, 200);
  assert.equal(rejoined.data.room.players[0].id, originalPlayerId);
  assert.equal(rejoined.data.room.players[0].name, old.name);
  const inherited = await h.request(`/api/discussions/${topic.id}`, { cookie: claimed.cookie, headers: actorHeaders });
  assert.equal(inherited.status, 200);
  assert.equal(inherited.data.discussion.canEdit, true);
  assert.equal(inherited.data.discussion.author.name, old.name);
  assert.equal(inherited.data.discussion.comments[0].canEdit, true);
  const updated = await h.request(`/api/discussions/${topic.id}`, { cookie: claimed.cookie, headers: actorHeaders, method: 'PATCH', body: { ...topicPayload, body: '通过邀请码重新认证后更新原有议题。', revision: topic.revision } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.discussion.id, topic.id);
  assert.equal(updated.data.discussion.author.name, old.name);
  assert.equal(updated.data.discussion.body, '通过邀请码重新认证后更新原有议题。');
  const updatedComment = await h.request(`/api/discussions/${topic.id}/comments/${comment.id}`, { cookie: claimed.cookie, headers: actorHeaders, method: 'PATCH', body: { body: '通过邀请码重新认证后更新原有评论。', revision: comment.revision } });
  assert.equal(updatedComment.status, 200);
  assert.equal(updatedComment.data.discussion.comments[0].body, '通过邀请码重新认证后更新原有评论。');
  const outsider = await h.request('/api/session', { cookie: dev.cookie, body: { name: dev.data.account.name, role: 'judge' } });
  assert.equal(outsider.status, 201);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { cookie: dev.cookie, headers: { Authorization: `Bearer ${outsider.data.token}` }, method: 'PATCH', body: { ...topicPayload, revision: updated.data.discussion.revision } })).status, 403);
  assert.equal((await h.request('/profile', { cookie: legacyCookie })).status, 303);
  assert.equal((await h.request('/api/auth/me', { cookie: legacyCookie })).data.account, null);
  assert.equal((await h.request('/api/auth/login', { body: { name: old.name, password: PASSWORD } })).status, 200);
  assert.equal((await h.request('/api/auth/logout', { cookie: claimed.cookie, body: {} })).status, 200);
  assert.equal((await h.request('/profile', { cookie: legacyCookie })).status, 303);
});

test('dissolving a room archives personal confirmed results and excludes private unfinished gameplay', async t => {
  const h = await fixture(t), dev = await developer(h);
  const judge = await h.request('/api/session', { cookie: dev.cookie, body: { name: dev.data.account.name, role: 'judge' } });
  assert.equal(judge.status, 201);
  const judgeHeaders = { Authorization: `Bearer ${judge.data.token}` };
  const created = await h.request('/api/rooms', { cookie: dev.cookie, headers: judgeHeaders, body: { title: '归档统计回归赛事', plannedRounds: 3 } });
  assert.equal(created.status, 201);
  const roomId = created.data.room.id;
  const invitation = await h.request('/api/account/invites', { cookie: dev.cookie, body: { tier: 'ordinary' } });
  assert.equal(invitation.status, 201);
  const user = await h.request('/api/auth/register', { body: { name: '统计选手#5678', password: PASSWORD, inviteCode: invitation.data.invite.code } });
  assert.equal(user.status, 201);
  const player = await h.request('/api/session', { cookie: user.cookie, body: { name: user.data.account.name, role: 'player' } });
  assert.equal(player.status, 201);
  const seated = await h.request(`/api/rooms/${roomId}/actions`, { cookie: user.cookie, headers: { Authorization: `Bearer ${player.data.token}` }, body: { type: 'join', seat: 1, revision: created.data.room.revision } });
  assert.equal(seated.status, 200);
  const liveRoom = h.server.tournamentEngine.getPrivateRoom(roomId);
  const playerId = liveRoom.players[0].id;
  const otherId = 'private-other-player';
  liveRoom.players.push({ id: otherId, name: '他人#9999', number: 2, seat: 2, sessionToken: 'private-other-session' });
  liveRoom.phase = 'playing'; liveRoom.roundNumber = 3;
  liveRoom.rounds = [
    { number: 1, confirmedAt: '2026-10-12T10:00:00Z', picks: { [playerId]: 21, [otherId]: 12 }, results: [
      { playerId, rank: 1, baseScore: 9, skillScore: 2, adjustment: -0.5, finalScore: 10.5, trace: [{ playerId, roleId: 21, effectRound: 7, label: '刺猬·反甲', delta: 2 }, { playerId: otherId, roleId: 12, label: '他人反弹私有明细', delta: 5 }] },
      { playerId: otherId, rank: 2, baseScore: 7, skillScore: 0, adjustment: 0, finalScore: 7, trace: [{ playerId: otherId, label: '另一人的积分明细', delta: 1 }] },
    ] },
    { number: 2, confirmedAt: '2026-10-12T11:00:00Z', picks: { [playerId]: 23, [otherId]: 22 }, results: [
      { playerId, rank: 3, baseScore: 3, skillScore: 2, adjustment: 0.5, finalScore: 5.5, trace: [{ playerId, roleId: 23, effectRound: 9, label: '猫头鹰·梦呓', delta: 2 }] },
      { playerId: otherId, rank: 1, baseScore: 9, skillScore: 0, adjustment: 0, finalScore: 9, trace: [] },
    ] },
  ];
  liveRoom.current.picks = { [playerId]: 25, [otherId]: 12 };
  liveRoom.current.skills = [{ id: 'private-current-skill', playerId: otherId, roleId: 12, payload: { targetId: playerId }, summary: '当前局尚未揭晓的秘密' }];
  liveRoom.current.skillResults = [{ playerId, finalScore: 999 }];
  const before = await h.request('/api/account/stats', { cookie: user.cookie });
  assert.equal(before.status, 200);
  assert.deepEqual(before.data.summary, { tournaments: 1, rounds: 2, wins: 1, totalScore: 16, averageScore: 8 });
  assert.deepEqual(before.data.animals.map(animal => animal.name), ['刺猬', '猫头鹰']);
  const dissolved = await h.request(`/api/rooms/${roomId}/actions`, { cookie: dev.cookie, headers: judgeHeaders, body: { type: 'dissolve_room', revision: liveRoom.revision } });
  assert.equal(dissolved.status, 200);
  assert.deepEqual(dissolved.data, { deleted: true, roomId });
  assert.equal(Object.hasOwn(h.server.tournamentEngine.rooms, roomId), false);
  assert.equal((await h.request(`/api/rooms/${roomId}`, { cookie: user.cookie })).status, 404);
  const after = await h.request('/api/account/stats', { cookie: user.cookie });
  assert.equal(after.status, 200);
  assert.deepEqual(after.data.summary, before.data.summary);
  assert.deepEqual(after.data.animals, before.data.animals);
  assert.deepEqual(after.data.matches[0], { ...before.data.matches[0], status: 'disbanded' });
  assert.equal(after.data.matches[0].joinCode, created.data.room.joinCode);
  assert.deepEqual(after.data.matches[0].details.map(detail => detail.finalScore), [10.5, 5.5]);
  assert.deepEqual(after.data.matches[0].details[0].skillDetails, [{ roleId: 21, label: '刺猬·反甲', delta: 2, effectRound: 7 }]);
  const serialized = JSON.stringify(after.data);
  for (const secret of ['private-current-skill', '当前局尚未揭晓的秘密', 'private-other-session', '他人反弹私有明细', '另一人的积分明细', '999']) assert.equal(serialized.includes(secret), false, secret);
  const nonparticipant = await h.request('/api/account/stats', { cookie: dev.cookie });
  assert.equal(nonparticipant.status, 200);
  assert.equal(nonparticipant.data.summary.rounds, 0);
  assert.equal(nonparticipant.data.summary.totalScore, 0);
  assert.deepEqual(nonparticipant.data.matches[0].details, []);
});
