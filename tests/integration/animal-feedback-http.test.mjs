import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const path = '/api/animals/12/credit-feedback';
const password = 'Animal-Feedback-Test!2026';
const payload = overrides => ({ field: 'author', message: '请核实原始提案中的共同作者。', currentCredit: '当前作者#1200', requestId: randomUUID(), ...overrides });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-animal-feedback-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server = await createServer({ dataFile, mengConfig: null });
  const start = async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  async function request(target, { user, method, body, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${target}`, {
      method: method || (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
      headers: { ...(user ? { Cookie: user.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json(), cacheControl: response.headers.get('Cache-Control'), allow: response.headers.get('Allow'),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password, inviteCode } });
    assert.equal(result.status, 201);
    return { ...result.data.account, cookie: result.cookie };
  }
  const dev = await register('开发者#1200', invite.code);
  return { request, dev, get server() { return server; },
    async user(name, tier = 'ordinary') {
      const invitation = server.accounts.createInvite(dev.id, { tier });
      return { ...await register(name, invitation.code), invitationId: invitation.id };
    },
    async restart() { await stop(); server = await createServer({ dataFile, mengConfig: null }); await start(); },
  };
}

test('uses invited account cookies, records the database identity and notifies authorized management', async t => {
  const h = await fixture(t), reporter = await h.user('反馈选手#1201'), other = await h.user('其他玩家#1202');
  const manager = await h.user('管理#1203', 'management');
  assert.equal((await h.request(path, { body: payload() })).status, 401);
  assert.equal((await h.request(path, { body: payload(), headers: { Authorization: `Bearer ${reporter.id}` } })).status, 401);
  const body = payload();
  const result = await h.request(path, { user: reporter, body: { ...body, accountId: h.dev.id, reporterName: h.dev.name, recipientNames: [other.name] } });
  assert.equal(result.status, 201);
  assert.equal(result.cacheControl, 'private, no-store');
  assert.equal(result.data.feedback.reporterName, reporter.name);
  assert.equal(result.data.feedback.animalId, 12);
  const readPath = `/api/animal-credit-feedback/${result.data.feedback.id}`;
  for (const user of [reporter, manager, h.dev]) {
    const read = await h.request(readPath, { user });
    assert.equal(read.status, 200);
    assert.deepEqual(read.data.feedback, result.data.feedback);
    assert.equal(read.cacheControl, 'private, no-store');
  }
  assert.equal((await h.request(readPath, { user: other })).status, 403);
  assert.equal((await h.request(readPath)).status, 401);
  for (const user of [manager, h.dev]) {
    const items = (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.kind === 'animal_credit_feedback');
    assert.equal(items.length, 1);
    assert.equal(items[0].url, `/animal.html?id=12&feedback=${result.data.feedback.id}#animal-credit-feedback`);
  }
  const unrelated = (await h.request('/api/account/notifications', { user: other })).data.items.filter(item => item.kind === 'animal_credit_feedback');
  assert.equal(unrelated.length, 0);
});

test('checks origin, JSON, route methods and payload bounds before saving', async t => {
  const h = await fixture(t), reporter = await h.user('反馈安全#1301');
  for (const headers of [{ Origin: 'https://elsewhere.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) {
    assert.equal((await h.request(path, { user: reporter, body: payload(), headers })).status, headers['Content-Type'] ? 415 : 403);
  }
  for (const body of [null, [], payload({ field: '__proto__' }), payload({ field: 'invalid' }), payload({ message: '' }), payload({ message: '字'.repeat(1001) }), payload({ requestId: 'bad' })]) {
    assert.equal((await h.request(path, { user: reporter, body })).status, 400);
  }
  for (const animal of ['0', '28', '01', 'unknown']) assert.equal((await h.request(`/api/animals/${animal}/credit-feedback`, { user: reporter, body: payload() })).status, 404);
  const invalidMethod = await h.request(path, { user: reporter });
  assert.equal(invalidMethod.status, 405);
  assert.equal(invalidMethod.allow, 'POST');
  const readMethod = await h.request(`/api/animal-credit-feedback/${randomUUID()}`, { user: reporter, method: 'POST', body: {} });
  assert.equal(readMethod.status, 405);
  assert.equal(readMethod.allow, 'GET');
  assert.equal((await h.request('/api/animal-credit-feedback/bad-id', { user: reporter })).status, 404);
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM animal_credit_feedback').get().count, 0);
});

test('retries do not duplicate reports or notifications and persist across restart', async t => {
  const h = await fixture(t), reporter = await h.user('反馈重试#1401'), body = payload({ field: 'optimizer' });
  const result = await h.request(path, { user: reporter, body });
  assert.equal(result.status, 201);
  const retry = await h.request(path, { user: reporter, body: { ...body, requestId: body.requestId.toUpperCase() } });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.data, { ...result.data, replayed: true });
  const conflict = await h.request(path, { user: reporter, body: { ...body, message: '更改的说明' } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.code, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
  const limited = await h.request(path, { user: reporter, body: payload() });
  assert.equal(limited.status, 429);
  assert.equal(limited.data.code, 'ANIMAL_FEEDBACK_RATE_LIMIT');
  await h.restart();
  const read = await h.request(`/api/animal-credit-feedback/${result.data.feedback.id}`, { user: reporter });
  assert.deepEqual(read.data.feedback, result.data.feedback);
  assert.equal((await h.request(path, { user: reporter, body })).status, 200);
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM animal_credit_feedback').get().count, 1);
  assert.equal(h.server.accounts.db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'animal_credit_feedback'").get().count, 1);
});

test('revision authorship reports retain revision context, permissions and idempotence across restart', async t => {
  const h = await fixture(t), reporter = await h.user('修订反馈#1451'), other = await h.user('无关玩家#1452');
  const body = payload({ field: 'revision', currentCredit: '修订者#1453',
    revisionId: 'animal-12-1013-adopted-42', revisionVersion: '1013', revisionSummary: '完善反弹积分与场内效果的结算方式' });
  const result = await h.request(path, { user: reporter, body });
  assert.equal(result.status, 201);
  for (const key of ['field', 'currentCredit', 'revisionId', 'revisionVersion', 'revisionSummary']) assert.equal(result.data.feedback[key], body[key]);
  const readPath = `/api/animal-credit-feedback/${result.data.feedback.id}`;
  assert.deepEqual((await h.request(readPath, { user: h.dev })).data.feedback, result.data.feedback);
  assert.equal((await h.request(readPath, { user: other })).status, 403);
  assert.equal((await h.request(readPath)).status, 401);
  const notices = (await h.request('/api/account/notifications', { user: h.dev })).data.items.filter(item => item.kind === 'animal_credit_feedback');
  assert.equal(notices.length, 1);
  assert.ok(notices[0].body.includes(body.revisionSummary));
  assert.equal(notices[0].url, `/animal.html?id=12&feedback=${result.data.feedback.id}&revision=${body.revisionId}#animal-credit-feedback`);
  await h.restart();
  assert.deepEqual((await h.request(readPath, { user: reporter })).data.feedback, result.data.feedback);
  assert.equal((await h.request(path, { user: reporter, body })).status, 200);
  for (const changes of [{ revisionId: 'another-revision' }, { revisionVersion: '1012' }, { revisionSummary: '另一项修订' }]) {
    const conflict = await h.request(path, { user: reporter, body: { ...body, ...changes } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
  }
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM animal_credit_feedback').get().count, 1);
  assert.equal(h.server.accounts.db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'animal_credit_feedback'").get().count, 1);
});

test('notification failure rolls back reports and a successful retry remains possible', async t => {
  const h = await fixture(t), reporter = await h.user('反馈回滚#1501'), body = payload();
  const db = h.server.accounts.db;
  db.exec(`CREATE TRIGGER fail_credit_notice BEFORE INSERT ON account_notifications
    WHEN NEW.kind = 'animal_credit_feedback' BEGIN SELECT RAISE(ABORT, 'simulated notification failure'); END`);
  assert.equal((await h.request(path, { user: reporter, body })).status, 500);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM animal_credit_feedback').get().count, 0);
  db.exec('DROP TRIGGER fail_credit_notice');
  assert.equal((await h.request(path, { user: reporter, body })).status, 201);
});
