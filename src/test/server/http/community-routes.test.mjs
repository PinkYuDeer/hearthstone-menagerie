import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { catalogAnimalId } from '#server/engine/animal-catalog.mjs';
import { startDiscussionExpiry } from '#server/http/routes/community.mjs';

const topicInput = { kind: 'change', title: 'HTTP边界议题', animalId: catalogAnimalId('fox'), body: '只验证社区请求边界' };
const supportReason = '这里提供一条完整的支持理由用于边界验证';

async function fixture(t, { authenticated = false, options = {} } = {}) {
  const engine = createTestEngine();
  const judge = engine.createSession({ name: 'CommunityJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'HTTP fixture', plannedRounds: 3 });
  const author = engine.createSession({ name: 'CommunityAuthor#1001', role: 'player' });
  const reader = engine.createSession({ name: 'CommunityReader#1001', role: 'player' });
  const h = await httpFixture(t, { engine, room }, { authenticated, options });
  async function send(method, path, { actor, body, cookie } = {}) {
    const response = await fetch(`http://127.0.0.1:${h.server.address().port}${path}`, { method,
      headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  }
  async function create(actor = author, body = topicInput) {
    const result = await h.request('/api/discussions', { actor, body });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data.discussion;
  }
  return { ...h, author, reader, room, send, create };
}

function discussion(result, status = 200) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  assert.ok(result.data.discussion);
  return result.data.discussion;
}

test('社区HTTP：路由匹配、数值查询和读写响应装饰保持原边界', async t => {
  const h = await fixture(t);
  assert.equal((await h.request('/api/discussions', { body: topicInput })).status, 401);
  assert.equal((await h.request('/api/discussions', { actor: { token: 'invalid' }, body: topicInput })).status, 401);
  const created = await h.create();
  assert.equal(Object.hasOwn(created, 'animalStats'), false, 'writes retain the store response without read decoration');
  const path = `/api/discussions/${created.id}`;
  const anonymous = discussion(await h.request(path));
  assert.equal(anonymous.canEdit, false);
  assert.equal(anonymous.animalStats, null);
  assert.equal(discussion(await h.request(path, { actor: h.author })).canEdit, true);
  assert.equal(discussion(await h.request(path, { actor: { token: 'invalid' } })).canEdit, false);
  const query = new URLSearchParams({ kind: 'change', q: topicInput.title, animalId: String(topicInput.animalId),
    page: '1', limit: '1', recommendations: 'selected', recommendationId: created.id });
  const listed = await h.request(`/api/discussions?${query}`, { actor: h.author });
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.data.items.map(item => item.id), [created.id]);
  assert.equal(listed.data.items[0].animalStats, null);
  assert.deepEqual(listed.data.recommendations.map(item => item.id), [created.id]);
  assert.equal(listed.data.recommendations[0].animalStats, null);
  for (const parameter of ['animalId', 'page', 'limit']) {
    assert.equal((await h.request(`/api/discussions?${parameter}=1.5`)).status, 400);
  }
  for (const route of ['/api/discussions/not-a-uuid', `${path}/unknown`, `${path}/comments/not-a-uuid`,
    `${path}/boosts/not-a-uuid`, '/api/discussionsX']) assert.equal((await h.request(route)).status, 404);
  for (const [method, route] of [['PUT', '/api/discussions'], ['HEAD', path], ['PUT', path],
    ['GET', `${path}/vote`], ['GET', `${path}/adopt`], ['GET', `${path}/withdraw-adoption`],
    ['GET', `${path}/comments/${created.id}`], ['GET', `${path}/comments/${created.id}/vote`],
    ['GET', `${path}/comments/${created.id}/adopt`], ['GET', `${path}/boosts/${created.id}`]]) {
    assert.equal((await h.send(method, route, { actor: h.author })).status, 405);
  }
  const failed = await h.request('/api/discussions', { actor: h.author, body: { ...topicInput, body: '' } });
  assert.equal(failed.status, 400);
  const updated = discussion(await h.send('PATCH', path, {
    actor: h.author, body: { ...topicInput, revision: created.revision, title: 'HTTP边界更新' },
  }));
  assert.equal(updated.title, 'HTTP边界更新');
  const removed = await h.send('DELETE', path, { actor: h.author, body: { revision: updated.revision } });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.data, { id: created.id, deleted: true });
  assert.equal((await h.request('/api/demo/rooms', { body: {} })).status, 201, 'unmatched requests reach the next domain');
});

test('社区HTTP：评论增改删与投票载荷按独立子路由交给store，无body支持重试不变为撤回', async t => {
  const h = await fixture(t);
  const topic = await h.create();
  const path = `/api/discussions/${topic.id}`;
  let detail = discussion(await h.request(path, { actor: h.reader, body: { body: 'HTTP留言' } }), 201);
  let comment = detail.comments.find(item => item.author.name === h.reader.name);
  assert.ok(comment);
  const commentPath = `${path}/comments/${comment.id}`;
  detail = discussion(await h.send('PATCH', commentPath, {
    actor: h.reader, body: { revision: comment.revision, body: 'HTTP留言更新' },
  }));
  comment = detail.comments.find(item => item.id === comment.id);
  assert.equal(comment.body, 'HTTP留言更新');
  detail = discussion(await h.request(`${commentPath}/vote`, { actor: h.author, body: { direction: 'down' } }));
  assert.equal(detail.commentId, comment.id);
  assert.equal(detail.votedDirection, 'down');
  detail = discussion(await h.request(`${path}/vote`, { actor: h.reader, body: { reason: supportReason } }));
  assert.equal(detail.votedByMe, true);
  assert.equal(detail.boosts.length, 1);
  detail = discussion(await h.send('POST', `${path}/vote`, { actor: h.reader }));
  assert.equal(detail.votedByMe, true);
  assert.equal(detail.boosts.length, 1);
  detail = discussion(await h.request(`${path}/vote`, { actor: h.reader, body: { voted: false } }));
  assert.equal(detail.votedByMe, false);
  assert.equal(detail.boosts.length, 0);
  detail = discussion(await h.send('DELETE', commentPath, { actor: h.reader, body: { revision: comment.revision } }));
  assert.equal(detail.comments.some(item => item.id === comment.id), false);
});

test('社区HTTP：网站账号门禁在前，开发者采纳与管理能力不从赛事角色或payload取得', async t => {
  const h = await fixture(t, { authenticated: true });
  const anonymous = await h.request('/api/discussions');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.code, 'ACCOUNT_REQUIRED');
  const developer = await h.register(h.author);
  const invite = h.server.accounts.createInvite(developer.id, { tier: 'ordinary' });
  await h.register(h.reader, invite.code);
  const topic = await h.create();
  const path = `/api/discussions/${topic.id}`;
  assert.equal(discussion(await h.request(path, { actor: h.author })).canModerate, true);
  assert.equal(discussion(await h.request(path, { actor: h.reader })).canModerate, false);
  assert.equal((await h.request(path, { actor: { ...h.reader, token: h.author.token } })).status, 403);
  assert.equal((await h.request(`${path}/adopt`, {
    actor: h.reader, body: { revision: topic.revision, canAdoptTopics: true, canModerateDiscussions: true, role: 'judge' },
  })).status, 403);
  let detail = discussion(await h.request(path, { actor: h.reader, body: { body: '可采纳的HTTP留言' } }), 201);
  let comment = detail.comments.find(item => item.author.name === h.reader.name);
  const commentPath = `${path}/comments/${comment.id}`;
  detail = discussion(await h.request(`${commentPath}/adopt`, { actor: h.author, body: { revision: comment.revision } }));
  comment = detail.comments.find(item => item.id === comment.id);
  assert.ok(comment.acceptedAt);
  detail = discussion(await h.request(`${commentPath}/withdraw-adoption`, {
    actor: h.author, body: { revision: comment.revision },
  }));
  assert.equal(detail.comments.find(item => item.id === comment.id).acceptedAt, null);
  detail = discussion(await h.request(`${path}/adopt`, { actor: h.author, body: { revision: detail.revision } }));
  assert.equal(detail.status, 'accepted');
  detail = discussion(await h.request(`${path}/withdraw-adoption`, { actor: h.author, body: { revision: detail.revision } }));
  assert.equal(detail.status, 'pending');
  detail = discussion(await h.request(`${path}/vote`, { actor: h.reader, body: { reason: supportReason } }));
  const boost = detail.boosts[0];
  const login = await h.request('/api/auth/login', { body: { name: h.author.name, password: 'Guard-Http-2026-Strong!' } });
  assert.equal(login.status, 200);
  detail = discussion(await h.send('DELETE', `${path}/boosts/${boost.id}`, {
    actor: h.author, cookie: login.cookie, body: { reason: 'HTTP管理删除理由' },
  }));
  assert.equal(detail.boosts.some(item => item.id === boost.id), false);
});

test('社区HTTP：抽出actor后身份迁移仍与原session入口相连，作者归属和投票理由保持可读', async t => {
  const h = await fixture(t);
  const topic = await h.create();
  const path = `/api/discussions/${topic.id}`;
  discussion(await h.request(path, { actor: h.reader, body: { body: '迁移前留言' } }), 201);
  discussion(await h.request(`${path}/vote`, { actor: h.reader, body: { reason: supportReason } }));
  const renamed = await h.request('/api/session/identity', { actor: h.reader, body: { name: 'CommunityRenamed#1001' } });
  assert.equal(renamed.status, 200);
  const detail = discussion(await h.request(path, { actor: renamed.data }));
  assert.equal(detail.votedByMe, true);
  assert.equal(detail.boosts[0].author.name, renamed.data.name);
  assert.equal(detail.comments[0].author.name, renamed.data.name);
  const reconnect = await h.request('/api/session', { body: { name: h.author.name, role: 'player' } });
  assert.equal(reconnect.status, 201);
  assert.equal(discussion(await h.request(path, { actor: reconnect.data })).canEdit, true);
});

test('社区HTTP：有body与无body投票均在store写入前执行原Oracle保护', async t => {
  const h = await fixture(t, { options: { oracleGate: { enabled: true, capOrigin: 'https://cap.example', siteKey: 'http-test',
    secret: 'community-http-cap-secret', hashingSecret: 'community-http-independent-hashing-secret',
    fetchImpl: () => { throw new Error('HTTP boundary test must not call an external Cap service'); } } } });
  // A real room UUID is a valid route identifier but not a discussion. Oracle
  // must reject the request before a store lookup could return not-found.
  const path = `/api/discussions/${h.room.id}/vote`;
  for (const result of [await h.request(path, { actor: h.reader, body: {} }), await h.send('POST', path, { actor: h.reader })]) {
    assert.equal(result.status, 428);
    assert.equal(result.data.code, 'ORACLE_REQUIRED');
    assert.equal(result.data.oracle.action, 'discussion.write');
  }
});

test('社区过期编排：受控timer沿用讨论队列、双停止检查与错误日志，close清同timer', async t => {
  const timers = [], cleared = [], queued = [], logs = [];
  let stopping = false, expired = 0;
  t.mock.method(globalThis, 'setInterval', (callback, milliseconds) => {
    const timer = { callback, milliseconds, unref() { this.unrefed = true; } };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', timer => { cleared.push(timer); });
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const runtime = startDiscussionExpiry({ discussionStore: { expireTopics: () => { expired++; } },
    isStopping: () => stopping, queueMutation: (operation, key) => {
      const done = Promise.withResolvers();
      queued.push({ operation, key, done });
      return done.promise;
    } });
  assert.equal(timers.length, 1);
  const timer = timers[0];
  assert.equal(timer.unrefed, true);
  timer.callback();
  assert.equal(queued[0].key, 'discussions');
  queued[0].operation();
  queued[0].done.resolve();
  assert.equal(expired, 1);
  stopping = true;
  timer.callback();
  assert.equal(queued.length, 1);
  stopping = false;
  timer.callback();
  stopping = true;
  queued[1].operation();
  queued[1].done.resolve();
  assert.equal(expired, 1, 'a callback queued before shutdown checks the stop flag again before touching the store');
  stopping = false;
  timer.callback();
  const failure = new Error('synthetic expiry queue failure');
  queued[2].done.reject(failure);
  await Promise.resolve();
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1], failure);
  runtime.close();
  assert.deepEqual(cleared, [timer]);
});
