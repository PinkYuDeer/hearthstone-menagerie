import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { catalogAnimalId } from '#server/engine/animal-catalog.mjs';

const PASSWORD = 'Guard-Http-2026-Strong!';
const topicInput = { kind: 'change', title: '改名注销议题', animalId: catalogAnimalId('fox'), body: '改名与注销后的署名' };

async function fixture(t) {
  const engine = createTestEngine();
  const judge = engine.createSession({ name: 'LifecycleJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Lifecycle fixture', plannedRounds: 3 });
  const author = engine.createSession({ name: 'LifecycleAuthor#1001', role: 'player' });
  const reader = engine.createSession({ name: 'LifecycleReader#1001', role: 'player' });
  const h = await httpFixture(t, { engine, room }, { authenticated: true });
  const developer = await h.register(author);
  const inviteCode = () => h.server.accounts.createInvite(developer.id, { tier: 'ordinary' }).code;
  const account = await h.register(reader, inviteCode());
  return { ...h, author, reader, account, inviteCode };
}

const pageStatus = async (h, path, cookie) => (await fetch(`http://127.0.0.1:${h.server.address().port}${path}`,
  { redirect: 'manual', headers: { Cookie: cookie } })).status;
const detailOf = result => { assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data.discussion; };

test('匿名首页直接显示登录表单，带房间号的链接保留登录后的去向', async t => {
  const h = await httpFixture(t, { engine: createTestEngine() }, { authenticated: true });
  const origin = `http://127.0.0.1:${h.server.address().port}`;
  const request = (path, options) => fetch(origin + path, { redirect: 'manual', ...options });
  const root = await request('/'), login = await request('/auth?returnTo=%2F');
  assert.equal(root.status, 200);
  assert.equal(root.headers.get('cache-control'), 'no-store');
  assert.equal(root.headers.get('content-security-policy'), login.headers.get('content-security-policy'));
  assert.equal(await root.text(), await login.text());
  const head = await request('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  for (const path of ['/?room=example', '/arena?room=example']) {
    const response = await request(path);
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get('location'), origin).searchParams.get('returnTo'), path);
  }
  const name = 'Entry#1001';
  await h.register({ name });
  const signedIn = await h.request('/api/auth/login', { body: { name, password: PASSWORD } });
  const resumed = await request('/auth?returnTo=%2F', { headers: { Cookie: signedIn.cookie } });
  assert.equal(resumed.status, 303);
  assert.equal(resumed.headers.get('location'), '/');
});

test('a renamed account keeps its comment, edit right and vote; old cookie and room session stop working', async t => {
  const h = await fixture(t);
  const topic = (await h.request('/api/discussions', { actor: h.author, body: topicInput })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  await h.request(path, { actor: h.reader, body: { body: '改名前的留言' } });
  await h.request(`${path}/vote`, { actor: h.reader, body: { reason: '改名前留下的一条完整支持理由' } });
  const login = await h.request('/api/auth/login', { body: { name: h.reader.name, password: PASSWORD } });
  const renamed = await h.request('/api/account/rename', { cookie: login.cookie,
    body: { name: 'LifecycleRenamed#1001', currentPassword: PASSWORD, expectedAccountId: h.account.id } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.equal(renamed.data.account.name, 'LifecycleRenamed#1001');
  assert.equal((await h.request('/api/account', { cookie: login.cookie })).status, 401, 'old account cookie is revoked');
  assert.equal((await h.request(path, { actor: h.reader, cookie: renamed.cookie })).status, 403, 'old-name room session is signed out');
  const session = await h.request('/api/session', { cookie: renamed.cookie, body: { role: 'player' } });
  assert.equal(session.status, 201, JSON.stringify(session.data));
  const detail = detailOf(await h.request(path, { actor: session.data, cookie: renamed.cookie }));
  assert.deepEqual(detail.comments.map(comment => [comment.author.name, comment.author.profileUrl, comment.canEdit]),
    [['LifecycleRenamed#1001', `/u/${h.account.id}`, true]]);
  assert.equal(detail.votedByMe, true);
  assert.deepEqual(detail.boosts.map(boost => boost.author.name), ['LifecycleRenamed#1001']);
  assert.equal((await h.request('/api/account/rename', { cookie: renamed.cookie,
    body: { name: h.author.name, currentPassword: PASSWORD, expectedAccountId: h.account.id } })).data.code, 'ACCOUNT_EXISTS');
});

test('a deletion that hides the signature → 已注销账号 everywhere, no profile page; re-registering the name needs acknowledgement', async t => {
  const h = await fixture(t);
  const topic = (await h.request('/api/discussions', { actor: h.author, body: topicInput })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  await h.request(path, { actor: h.reader, body: { body: '注销前的留言' } });
  const login = await h.request('/api/auth/login', { body: { name: h.reader.name, password: PASSWORD } });
  const viewer = await h.request('/api/auth/login', { body: { name: h.author.name, password: PASSWORD } });
  assert.equal(await pageStatus(h, `/u/${h.account.id}`, viewer.cookie), 200);
  const unconfirmed = await h.request('/api/account/delete', { cookie: login.cookie,
    body: { currentPassword: PASSWORD, hideSignature: true, expectedAccountId: h.account.id } });
  assert.equal(unconfirmed.data.code, 'DELETION_CONFIRMATION_REQUIRED');
  const deleted = await h.request('/api/account/delete', { cookie: login.cookie,
    body: { currentPassword: PASSWORD, hideSignature: true, confirmation: '注销账户', expectedAccountId: h.account.id } });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal((await h.request('/api/auth/login', { body: { name: h.reader.name, password: PASSWORD } })).status, 401);
  assert.equal(await pageStatus(h, `/u/${h.account.id}`, viewer.cookie), 404);
  const detail = detailOf(await h.request(path, { actor: h.author }));
  assert.deepEqual(detail.comments.map(comment => [comment.author.name, comment.author.status, comment.author.profileUrl ?? null]),
    [['已注销账号', 'deleted', null]]);
  assert.deepEqual((await h.request(`/api/auth/registration-info?name=${encodeURIComponent(h.reader.name)}`)).data,
    { previouslyDeleted: true, inheritDiscussionSignature: true });
  const body = { name: h.reader.name, password: PASSWORD, inviteCode: h.inviteCode() };
  assert.equal((await h.request('/api/auth/register', { body })).data.code, 'REGISTRATION_ACK_REQUIRED');
  const again = await h.request('/api/auth/register', { body: { ...body, acknowledgePreviousSignature: true } });
  assert.equal(again.status, 201, JSON.stringify(again.data));
  assert.notEqual(again.data.account.id, h.account.id);
  const inherited = detailOf(await h.request(path, { actor: h.author })).comments[0].author;
  assert.equal(inherited.name, '已注销账号', 'the old owner hid its signature; inheriting edit rights keeps it hidden');
});
