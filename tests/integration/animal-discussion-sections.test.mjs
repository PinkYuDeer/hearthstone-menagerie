import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const animal = overrides => ({ kind: 'new', title: '水獭', animalName: '带有收益和代价的新动物', ...overrides });
const combined = (positive, negative) => [positive ? `正收益部分\n${positive}` : '', negative ? `负收益部分\n${negative}` : ''].filter(Boolean).join('\n\n');

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-animal-discussion-sections-'));
  let server;
  async function start() {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  async function stop() {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, { user, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        ...(user?.cookie ? { Cookie: user.cookie } : {}),
        ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
    return { data, cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await api('/api/auth/register', { body: { name, password: 'Animal-Section-Test!2026', inviteCode }, expected: 201 });
    const user = { ...result.data.account, cookie: result.cookie };
    user.token = (await api('/api/session', { user, body: { role: 'player' }, expected: 201 })).data.token;
    return user;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('分段开发#1234', bootstrap.code);
  const owner = await register('动物分段#1201', server.accounts.createInvite(dev.id).code);
  return { api, owner, dev, get db() { return server.accounts.db; }, async restart() { await stop(); await start(); } };
}

test('animal section HTTP create and edit persist independently across restart, then legacy edit and deletion clear rows', async t => {
  const h = await fixture(t);
  const addition = (await h.api('/api/discussions', { user: h.owner, expected: 201, body: animal({ positiveBody: '奖励一枚石头', negativeBody: '丢失石头扣分' }) })).data.discussion;
  const adjustmentPayload = animal({ kind: 'change', animalId: 1, title: '动物技能调整', positiveBody: '新的积分奖励', negativeBody: '' });
  const adjustment = (await h.api('/api/discussions', { user: h.owner, expected: 201, body: adjustmentPayload })).data.discussion;
  const legacy = (await h.api('/api/discussions', { user: h.owner, expected: 201, body: animal({ title: '原有动物建议', body: '原有单段正文' }) })).data.discussion;
  assert.equal(addition.body, combined(addition.positiveBody, addition.negativeBody));
  assert.equal(adjustment.negativeBody, '');
  assert.equal(legacy.positiveBody, null);
  assert.equal(legacy.negativeBody, null);
  const path = `/api/discussions/${addition.id}`;
  const commentResult = (await h.api(`${path}/comments`, { user: h.dev, expected: 201, body: { body: '建议说明技能发生的具体阶段。' } })).data.discussion;
  assert.equal(commentResult.positiveBody, addition.positiveBody);
  const edited = (await h.api(path, {
    user: h.owner, method: 'PATCH', body: animal({ positiveBody: '', negativeBody: '失去石头需要支付两分', revision: addition.revision }),
  })).data.discussion;
  assert.equal(edited.positiveBody, '');
  assert.equal(edited.negativeBody, '失去石头需要支付两分');
  assert.equal(edited.body, combined('', edited.negativeBody));
  await h.api(path, { user: h.owner, method: 'PATCH', expected: 409, body: animal({ positiveBody: '过时奖励', revision: addition.revision }) });
  await h.restart();
  const restored = (await h.api(path, { user: h.owner })).data.discussion;
  assert.equal(restored.positiveBody, '');
  assert.equal(restored.negativeBody, edited.negativeBody);
  assert.equal(restored.body, edited.body);
  assert.equal(restored.revision, edited.revision);
  assert.equal(restored.comments.length, 1);
  const searched = (await h.api('/api/discussions?q=' + encodeURIComponent('支付两分'), { user: h.owner })).data.items;
  assert.deepEqual(searched.map(item => item.id), [addition.id]);
  assert.equal(searched[0].positiveBody, '');
  assert.equal(searched[0].negativeBody, edited.negativeBody);
  const restoredChange = (await h.api(`/api/discussions/${adjustment.id}`, { user: h.owner })).data.discussion;
  assert.equal(restoredChange.positiveBody, adjustment.positiveBody);
  assert.equal(restoredChange.negativeBody, '');
  const restoredLegacy = (await h.api(`/api/discussions/${legacy.id}`, { user: h.owner })).data.discussion;
  assert.equal(restoredLegacy.body, '原有单段正文');
  assert.equal(restoredLegacy.positiveBody, null);
  const cleared = (await h.api(path, { user: h.owner, method: 'PATCH', body: animal({ body: '切回单段动物正文', revision: edited.revision }) })).data.discussion;
  assert.equal(cleared.positiveBody, null);
  assert.equal(cleared.negativeBody, null);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections WHERE topic_id = ?').get(addition.id).n, 0);
  await h.restart();
  const restoredCleared = (await h.api(path, { user: h.owner })).data.discussion;
  assert.equal(restoredCleared.body, '切回单段动物正文');
  assert.equal(restoredCleared.positiveBody, null);
  await h.api(`/api/discussions/${adjustment.id}`, { user: h.owner, method: 'DELETE', body: { revision: adjustment.revision } });
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections').get().n, 0);
  assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('HTTP rejects empty, invalid or nonanimal section input without changing the saved proposal', async t => {
  const h = await fixture(t);
  for (const fields of [
    { positiveBody: '', negativeBody: '' }, { positiveBody: ' \n ' }, { negativeBody: 4 },
    { positiveBody: '奖励\0' }, { positiveBody: '奖励', negativeBody: '代价\u200b' },
    { positiveBody: '正'.repeat(2500), negativeBody: '负'.repeat(2487) },
  ]) await h.api('/api/discussions', { user: h.owner, expected: 400, body: animal(fields) });
  for (const kind of ['mechanism', 'website', 'achievement']) {
    await h.api('/api/discussions', {
      user: h.owner, expected: 400,
      body: { kind, requestType: 'new', title: '新方案', animalName: '介绍', body: '原有正文', negativeBody: '不能给其他类别的字段' },
    });
  }
  const topic = (await h.api('/api/discussions', { user: h.owner, expected: 201, body: animal({ positiveBody: '原有奖励' }) })).data.discussion;
  await h.api(`/api/discussions/${topic.id}`, {
    user: h.owner, method: 'PATCH', expected: 400, body: animal({ positiveBody: '', negativeBody: '', revision: topic.revision }),
  });
  const saved = (await h.api(`/api/discussions/${topic.id}`, { user: h.owner })).data.discussion;
  assert.equal(saved.positiveBody, '原有奖励');
  assert.equal(saved.negativeBody, '');
  assert.equal(saved.body, combined('原有奖励', ''));
  assert.equal(saved.revision, topic.revision);
});
