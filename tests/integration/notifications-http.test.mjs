import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const password = 'Notifications-Test!2026';
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-notifications-'));
  const dataFile = join(directory, 'rooms.json');
  let server = await createServer({ dataFile, mengConfig: null });
  const start = async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  async function request(path, { user, method, body, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: method || (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
      headers: { ...(user ? { Cookie: user.cookie } : {}), ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    return { status: response.status, data, cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password, inviteCode } });
    assert.equal(result.status, 201);
    const user = { ...result.data.account, cookie: result.cookie };
    const actor = await request('/api/session', { user, body: { role: 'player' } });
    assert.equal(actor.status, 201); user.token = actor.data.token;
    return user;
  }
  const dev = await register('开发者#1234', invite.code);
  async function user(name, tier = 'ordinary') {
    return register(name, server.accounts.createInvite(dev.id, { tier }).code);
  }
  return { request, dev, user, get server() { return server; },
    async restart() { await stop(); server = await createServer({ dataFile, mengConfig: null }); await start(); } };
}

test('reply notifications belong to authenticated accounts, remain after restart and only their owner can mark them read', async t => {
  const h = await fixture(t), author = await h.user('议题作者#1001'), commenter = await h.user('评论作者#1002'), replier = await h.user('回复作者#1003');
  for (const path of ['/api/account/notifications/summary', '/api/account/notifications']) assert.equal((await h.request(path)).status, 401);
  const created = await h.request('/api/discussions', { user: author, body: { kind: 'new', title: '小海豹', animalName: '一个提议', body: '技能正文' } });
  const topic = created.data.discussion;
  const commented = await h.request(`/api/discussions/${topic.id}`, { user: commenter, body: { body: '第一条评论' } });
  assert.equal(commented.status, 201);
  const parent = commented.data.discussion.comments[0];
  const reply = await h.request(`/api/discussions/${topic.id}`, { user: replier, body: { body: '回复评论', parentId: parent.id } });
  assert.equal(reply.status, 201);
  const replyId = reply.data.discussion.comments.find(item => item.parentId === parent.id).id;
  const own = await h.request(`/api/discussions/${topic.id}`, { user: author, body: { body: '作者自己的评论' } });
  assert.equal(own.status, 201);
  const history = (await h.request(`/api/account/notifications?accountId=${commenter.id}`, { user: author })).data;
  assert.equal(history.items.length, 2); assert.equal(history.unreadCount, 2);
  assert.ok(history.items.every(item => !('accountId' in item) && !('recipientName' in item)));
  const replyNotice = history.items.find(item => item.url?.includes(replyId));
  assert.ok(replyNotice); assert.match(replyNotice.url, /#comment-/);
  assert.equal((await h.request('/api/account/notifications', { user: commenter })).data.items.length, 1);
  assert.equal((await h.request('/api/account/notifications', { user: replier })).data.items.length, 0);
  assert.equal((await h.request('/api/account/notifications/read', { user: replier, body: { ids: [replyNotice.id] } })).status, 200);
  assert.equal((await h.request('/api/account/notifications/summary', { user: author })).data.unreadCount, 2);
  const first = await h.request('/api/account/notifications?limit=1', { user: author });
  assert.equal(first.data.items.length, 1); assert.equal(first.data.hasMore, true);
  const second = await h.request(`/api/account/notifications?limit=1&before=${first.data.nextCursor}`, { user: author });
  assert.notEqual(first.data.items[0].id, second.data.items[0].id);
  for (const query of ['limit=0', 'before=0', 'limit=NaN']) assert.equal((await h.request('/api/account/notifications?' + query, { user: author })).status, 400);
  assert.equal((await h.request('/api/account/notifications/read', { user: author, body: { all: true }, headers: { Origin: 'https://evil.invalid' } })).status, 403);
  await h.request('/api/account/notifications/read', { user: author, body: { ids: [replyNotice.id] } });
  await h.restart();
  const restarted = await h.request('/api/account/notifications', { user: author });
  assert.equal(restarted.data.items.length, 2); assert.equal(restarted.data.unreadCount, 1);
  assert.ok(restarted.data.items.find(item => item.id === replyNotice.id).readAt);
  await h.request('/api/account/notifications/read', { user: author, body: { all: true } });
  assert.equal((await h.request('/api/account/notifications/summary', { user: author })).data.unreadCount, 0);
});

test('system messages are restricted to developers and managers and delivered only to selected or all registered accounts', async t => {
  const h = await fixture(t), manager = await h.user('管理员#2001', 'management'), ordinary = await h.user('玩家#2002'), sponsor = await h.user('赞助#2003', 'sponsor');
  const system = '/api/account/notifications/system';
  for (const user of [ordinary, sponsor]) {
    assert.equal((await h.request('/api/account/notifications/summary', { user })).data.canPublish, false);
    assert.equal((await h.request(system, { user, body: { title: '伪造', body: '无权', canPublish: true, inviteTier: 'developer' } })).status, 403);
  }
  assert.equal((await h.request('/api/account/notifications/summary', { user: manager })).data.canPublish, true);
  assert.equal((await h.request(system, { user: manager, body: { title: '测试通知', body: '只给一个人', recipientName: ordinary.name } })).data.sent, 1);
  assert.equal((await h.request('/api/account/notifications', { user: ordinary })).data.items[0].body, '只给一个人');
  assert.equal((await h.request('/api/account/notifications', { user: sponsor })).data.items.filter(item => item.title === '测试通知').length, 0);
  assert.equal((await h.request(system, { user: h.dev, body: { title: '全站', body: '系统维护说明' } })).data.sent, 4);
  assert.equal((await h.request(system, { user: manager, body: { title: '不存在', body: '不能发送', recipientName: '不存在#12345' } })).status, 404);
  assert.equal((await h.request(system, { user: manager, body: { title: '', body: '必须有标题' } })).status, 400);
  const own = (await h.request('/api/account/notifications', { user: manager })).data;
  assert.equal(own.items.filter(item => item.title === '全站').length, 1);
});

test('notification status filters paginate five unread items without mixing read items or other accounts', async t => {
  const h = await fixture(t), owner = await h.user('分页选手#6001'), other = await h.user('旁观选手#6002');
  const notify = name => h.server.notificationStore.create({
    recipientName: name, kind: 'system', title: '分页通知', body: '验证未读通知筛选。',
  });
  const ids = Array.from({ length: 11 }, () => notify(owner.name).id);
  const readIds = ids.filter((_, index) => index % 3 === 0);
  await h.request('/api/account/notifications/read', { user: owner, body: { ids: readIds } });
  const otherNotice = notify(other.name);
  const unreadIds = ids.filter(id => !readIds.includes(id)).reverse();
  const first = await h.request('/api/account/notifications?status=unread&limit=5', { user: owner });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.items.map(row => row.id), unreadIds.slice(0, 5));
  assert.ok(first.data.items.every(row => row.readAt === null));
  assert.equal(first.data.unreadCount, 7);
  assert.equal(first.data.hasMore, true);
  const second = await h.request(`/api/account/notifications?status=unread&limit=5&before=${first.data.nextCursor}`, { user: owner });
  assert.deepEqual(second.data.items.map(row => row.id), unreadIds.slice(5));
  assert.equal(second.data.hasMore, false);
  assert.equal(second.data.nextCursor, null);
  const history = await h.request('/api/account/notifications?status=all', { user: owner });
  assert.deepEqual(history.data, (await h.request('/api/account/notifications', { user: owner })).data);
  assert.equal(history.data.items.length, 11);
  assert.equal(history.data.items.filter(row => row.readAt).length, readIds.length);
  const isolated = await h.request(`/api/account/notifications?status=unread&limit=5&accountId=${owner.id}`, { user: other });
  assert.deepEqual(isolated.data.items.map(row => row.id), [otherNotice.id]);
  for (const status of ['', 'read', 'UNREAD', "unread' OR 1=1"]) {
    assert.equal((await h.request('/api/account/notifications?status=' + encodeURIComponent(status), { user: owner })).status, 400);
  }
  await h.request('/api/account/notifications/read', { user: owner, body: { all: true } });
  assert.deepEqual((await h.request('/api/account/notifications?status=unread&limit=5', { user: owner })).data, {
    items: [], unreadCount: 0, hasMore: false, nextCursor: null,
  });
  assert.equal((await h.request('/api/account/notifications?status=all', { user: owner })).data.items.length, 11);
});

test('management removal requires a reason, prevents forged rights and notifies authors including replies to removed comments', async t => {
  const h = await fixture(t), manager = await h.user('管理员#3001', 'management'), author = await h.user('作者#3002'), commenter = await h.user('评论者#3003'), replier = await h.user('回复者#3004');
  const created = await h.request('/api/discussions', { user: author, body: { kind: 'new', title: '不当议题', animalName: '测试', body: '测试内容' } });
  const topic = created.data.discussion;
  const commentResult = await h.request(`/api/discussions/${topic.id}`, { user: commenter, body: { body: '测试留言' } });
  const comment = commentResult.data.discussion.comments[0];
  await h.request(`/api/discussions/${topic.id}`, { user: replier, body: { body: '测试回复', parentId: comment.id } });
  const path = `/api/discussions/${topic.id}/comments/${comment.id}`;
  assert.equal((await h.request(path, { user: author, method: 'DELETE', body: { revision: comment.revision, reason: '伪造权限', canModerateDiscussions: true } })).status, 403);
  assert.equal((await h.request(path, { user: manager, method: 'DELETE', body: { revision: comment.revision } })).status, 400);
  assert.equal((await h.request(path, { user: manager, method: 'DELETE', body: { revision: comment.revision + 1, reason: '不当内容' } })).status, 409);
  const before = (await h.request(`/api/discussions/${topic.id}`, { user: manager })).data.discussion;
  assert.equal(before.canModerate, true); assert.equal(before.comments.length, 2);
  const removed = await h.request(path, { user: manager, method: 'DELETE', body: { revision: comment.revision, reason: '不当言论' } });
  assert.equal(removed.status, 200); assert.equal(removed.data.discussion.comments.length, 0);
  for (const user of [commenter, replier]) {
    const notices = (await h.request('/api/account/notifications', { user })).data.items;
    const moderation = notices.filter(item => item.kind === 'moderation');
    assert.equal(moderation.length, 1); assert.match(moderation[0].body, /不当言论/);
  }
  // Adopted topics remain protected for authors, but moderator removal can
  // remove abusive content without silently changing the scoring rules.
  h.server.notificationStore.db.prepare("UPDATE discussion_topics SET status='accepted' WHERE id=?").run(topic.id);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { user: author, method: 'DELETE', body: { revision: topic.revision } })).status, 409);
  const deletion = await h.request(`/api/discussions/${topic.id}`, { user: manager, method: 'DELETE', body: { revision: topic.revision, reason: '议题不当' } });
  assert.equal(deletion.status, 200);
  assert.equal((await h.request(`/api/discussions/${topic.id}`, { user: author })).status, 404);
  const notices = (await h.request('/api/account/notifications', { user: author })).data.items;
  assert.ok(notices.some(item => item.kind === 'moderation' && item.body.includes('议题不当')));
  const logs = h.server.notificationStore.db.prepare('SELECT * FROM discussion_moderation_logs').all();
  assert.equal(logs.length, 3); assert.ok(logs.every(row => JSON.stringify(row).includes(manager.name)));
});

test('adoption system notices include participants and achievement links, and comment withdrawal restores controls without repeating rewards', async t => {
  const h = await fixture(t), owner = await h.user('提议者#4001'), writer = await h.user('留言者#4002'), replier = await h.user('回复者#4003');
  const topic = (await h.request('/api/discussions', { user: owner, body: { kind: 'new', title: '小海豹', animalName: '一个提议', body: '技能内容' } })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  const comment = (await h.request(path, { user: writer, body: { body: '完善意见' } })).data.discussion.comments[0];
  await h.request(path, { user: writer, body: { body: '更多意见' } });
  await h.request(path, { user: replier, body: { body: '补充回复', parentId: comment.id } });
  const adoptPath = `${path}/comments/${comment.id}/adopt`, withdrawPath = `${path}/comments/${comment.id}/withdraw-adoption`;
  let accepted = (await h.request(adoptPath, { user: owner, body: { revision: comment.revision } })).data.discussion.comments.find(item => item.id === comment.id);
  assert.ok(accepted.acceptedAt); assert.equal(accepted.canWithdrawAdoption, true);
  const notice = (await h.request('/api/account/notifications', { user: writer })).data.items.find(item => item.title === '留言已被采纳');
  assert.equal(notice.kind, 'system'); assert.equal(notice.url, `/discussions?topic=${topic.id}#comment-${comment.id}`);
  assert.equal((await h.request(`${path}/comments/${comment.id}/vote`, { user: replier, body: { direction: 'up' } })).status, 200);
  assert.equal((await h.request(withdrawPath, { user: writer, body: { revision: accepted.revision, canWithdrawAdoption: true } })).status, 403);
  assert.equal((await h.request(withdrawPath, { user: owner, body: { revision: accepted.revision + 1 } })).status, 409);
  let withdrawn = (await h.request(withdrawPath, { user: owner, body: { revision: accepted.revision } })).data.discussion.comments.find(item => item.id === comment.id);
  assert.equal(withdrawn.acceptedAt, null); assert.equal(withdrawn.canAdopt, true);
  assert.equal((await h.request(`${path}/comments/${comment.id}`, { user: writer, body: { revision: withdrawn.revision, body: '修订意见' }, method: 'PATCH' })).status, 200);
  withdrawn = (await h.request(path, { user: owner })).data.discussion.comments.find(item => item.id === comment.id);
  accepted = (await h.request(adoptPath, { user: owner, body: { revision: withdrawn.revision } })).data.discussion.comments.find(item => item.id === comment.id);
  const db = h.server.notificationStore.db;
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM account_invite_rewards WHERE account_id=? AND kind='comment_author'").get(writer.id).n, 1);
  assert.equal((await h.request(`/api/discussions/${topic.id}/adopt`, { user: h.dev, body: { revision: topic.revision } })).status, 200);
  const ownerNotes = (await h.request('/api/account/notifications', { user: owner })).data.items;
  assert.ok(ownerNotes.some(item => item.title === '议题已被采纳' && item.kind === 'system' && item.url === `/discussions?topic=${topic.id}`));
  assert.ok(ownerNotes.some(item => item.title.includes('共同创作者') && item.url === '/profile#achievements'));
  for (const user of [writer, replier]) {
    const notices = (await h.request('/api/account/notifications', { user })).data.items;
    assert.equal(notices.filter(item => item.title === '你参与留言的议题已被采纳').length, 1);
  }
  assert.equal((await h.request(`${path}/comments/${comment.id}/vote`, { user: replier, body: { direction: 'down' } })).status, 200);
  assert.equal((await h.request(withdrawPath, { user: owner, body: { revision: accepted.revision } })).status, 200);
  const writerNotes = (await h.request('/api/account/notifications', { user: writer })).data.items;
  assert.equal(writerNotes.filter(item => item.title === '留言采纳已撤回').length, 2);
  await h.restart();
  assert.equal((await h.request('/api/account/notifications', { user: writer })).data.items.length, writerNotes.length);
});

test('startup backfills historical adoption and certifications while preserving live notices and read state', async t => {
  const h = await fixture(t), owner = await h.user('历史作者#5001', 'beta'), writer = await h.user('历史留言#5002');
  const topic = (await h.request('/api/discussions', { user: owner, body: { kind: 'new', title: '旧动物', animalName: '旧提议', body: '技能内容' } })).data.discussion;
  const comment = (await h.request(`/api/discussions/${topic.id}`, { user: writer, body: { body: '旧建议' } })).data.discussion.comments[0];
  const db = h.server.notificationStore.db;
  const at = '2026-10-01T12:00:00.000Z';
  db.prepare("UPDATE discussion_topics SET status='applied', accepted_at=?, revision=42 WHERE id=?").run(at, topic.id);
  db.prepare('UPDATE discussion_comments SET accepted_at=? WHERE id=?').run(at, comment.id);
  h.server.accounts.grantTutorialAchievement(owner.id, 'player');
  h.server.accounts.grantTutorialAchievement(owner.id, 'judge');
  // Simulate the old service, where these records existed before notifications.
  db.prepare('DELETE FROM account_notifications WHERE account_id=?').run(owner.id);
  const developerNotice = (await h.request('/api/account/notifications', { user: h.dev })).data.items[0];
  await h.request('/api/account/notifications/read', { user: h.dev, body: { all: true } });
  await h.restart();
  const notes = (await h.request('/api/account/notifications', { user: owner })).data.items;
  assert.equal(notes.length, 5);
  assert.ok(notes.every(item => item.kind === 'system'));
  assert.equal(notes.filter(item => item.url === '/profile#achievements').length, 4);
  const writerNotes = (await h.request('/api/account/notifications', { user: writer })).data.items;
  assert.equal(writerNotes.length, 2);
  assert.ok(writerNotes.every(item => item.kind === 'system' && item.url.endsWith(`#comment-${comment.id}`)));
  const devNotes = (await h.request('/api/account/notifications', { user: h.dev })).data.items;
  assert.equal(devNotes.length, 1); assert.equal(devNotes[0].id, developerNotice.id); assert.ok(devNotes[0].readAt);
  await h.request('/api/account/notifications/read', { user: owner, body: { all: true } });
  await h.restart();
  assert.equal((await h.request('/api/account/notifications', { user: owner })).data.items.length, notes.length);
  assert.equal((await h.request('/api/account/notifications/summary', { user: owner })).data.unreadCount, 0);
});

test('only administrators can search invited recipients and send atomic deduplicated multi-recipient notifications', async t => {
  const h = await fixture(t), manager = await h.user('管理员#4001', 'management'), ordinary = await h.user('玩家甲#4002'), other = await h.user('玩家乙#4003');
  const recipients = '/api/account/notifications/recipients';
  const system = '/api/account/notifications/system';
  assert.equal((await h.request(recipients + '?q=玩')).status, 401);
  assert.equal((await h.request(recipients + '?q=玩', { user: ordinary })).status, 403);
  assert.equal((await h.request(recipients + '?q=玩', { user: manager, body: {} })).status, 405);
  assert.equal((await h.request(recipients + '?q=', { user: manager })).status, 400);
  const lookup = await h.request(recipients + '?q=' + encodeURIComponent('玩'), { user: manager });
  assert.equal(lookup.status, 200);
  assert.deepEqual(lookup.data.recipients.map(row => row.name).sort(), [ordinary.name, other.name].sort());
  assert.ok(lookup.data.recipients.every(row => Object.keys(row).join(',') === 'name'));
  assert.deepEqual((await h.request(recipients + '?q=%25', { user: h.dev })).data.recipients, []);
  const payload = { title: '多选通知', body: '只给选中的两个人', recipientNames: [ordinary.name, other.name, ordinary.name] };
  assert.equal((await h.request(system, { user: ordinary, body: { ...payload, canPublish: true } })).status, 403);
  const result = await h.request(system, { user: manager, body: payload });
  assert.equal(result.status, 200); assert.equal(result.data.sent, 2);
  for (const user of [ordinary, other]) assert.equal((await h.request('/api/account/notifications', { user })).data.items.length, 1);
  assert.equal((await h.request('/api/account/notifications', { user: h.dev })).data.items.filter(item => item.title === payload.title).length, 0);
  for (const recipientNames of [[], [ordinary.name, '不存在#4999']]) {
    const failed = await h.request(system, { user: h.dev, body: { ...payload, recipientNames } });
    assert.equal(failed.status, recipientNames.length ? 404 : 400);
  }
  assert.equal((await h.request(system, { user: h.dev, body: { ...payload, recipientName: ordinary.name } })).status, 400);
  for (const user of [ordinary, other]) assert.equal((await h.request('/api/account/notifications', { user })).data.items.length, 1);
});
