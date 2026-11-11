import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { RoomEngine, RoomError } from '#server/engine/room/engine.mjs';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { createAccountHttp } from '#server/accounts/account-http.mjs';
import { createRoomTransactions, persistFullState } from '#server/http/room-store.mjs';
import { createSessionHttp } from '#server/http/routes/sessions.mjs';

async function fixture(t, { authenticated = false, legacyName = null } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE rooms (id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE sessions (token TEXT PRIMARY KEY,state TEXT NOT NULL)`);
  const engine = new RoomEngine();
  if (legacyName) engine.createSession({ name: legacyName, role: 'player' });
  const accounts = new AccountStore(db);
  const { transaction } = createRoomTransactions({ engine, store: { db } });
  const calls = [], commits = [], migrations = [];
  function json(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  }
  async function bodyJson(request) {
    try { return JSON.parse(Buffer.concat(await Array.fromAsync(request)).toString('utf8')); }
    catch { throw new RoomError('Invalid test HTTP JSON'); }
  }
  const bearer = request => /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
  const accountHttp = createAccountHttp({ accounts, engine, json, bodyJson, enabled: authenticated });
  const sessionHttp = createSessionHttp({ engine, authEnabled: authenticated, json, bodyJson, bearer,
    transaction: (...args) => { calls.push(args[3]); return transaction(...args); },
    migrateDiscussionIdentity: (before, after) => { migrations.push({ before, after, inTransaction: db.isTransaction }); },
    onIdentityCommitted: result => { commits.push({ result, inTransaction: db.isTransaction }); } });
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      await accountHttp.authenticate(request, response);
      if (await accountHttp.handle(request, response, url)) return;
      if (await sessionHttp(request, response, url)) return;
      json(response, 404, { unmatched: true });
    } catch (error) {
      json(response, error.status ?? 500, { error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    db.close();
  });
  async function request(path, { method, actor, body, cookie } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  }
  async function register(name) {
    const result = await accounts.register({ name, password: 'Session-Http-Test-2026!', inviteCode: accounts.bootstrapInvite().code });
    return { account: result.account, cookie: `zoo_account=${result.token}` };
  }
  return { db, engine, accounts, calls, commits, migrations, request, register };
}

test('赛事身份HTTP：请求载荷经解析后以sessions作用域持久化，GET投影和方法/未匹配边界不变', async t => {
  const h = await fixture(t);
  const created = await h.request('/api/session', { body: { name: 'SessionPlayer#1001', role: 'player' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.requiresBattleTag, false);
  assert.equal(created.data.name, 'SessionPlayer#1001');
  assert.equal(created.data.role, 'player');
  assert.equal(h.calls[0].scope, 'sessions');
  const saved = JSON.parse(h.db.prepare('SELECT state FROM sessions WHERE token = ?').get(created.data.token).state);
  assert.equal(saved.name, created.data.name);
  const read = await h.request('/api/session', { actor: created.data });
  assert.equal(read.status, 200);
  assert.deepEqual(read.data, { name: created.data.name, role: 'player', requiresBattleTag: false });
  assert.equal((await h.request('/api/session')).status, 403);
  const invalid = await h.request('/api/session', { body: { name: 'not-a-tag', role: 'player' } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.code, 'BATTLETAG_INVALID');
  for (const path of ['/api/session', '/api/session/identity']) {
    assert.equal((await h.request(path, { method: 'PUT', actor: created.data })).status, 405);
  }
  for (const path of ['/api/sessions', '/api/session/unknown']) {
    assert.deepEqual((await h.request(path)).data, { unmatched: true });
  }
});

test('赛事身份HTTP：原账号门禁先行，名称缺省/裁判资格/账号一致与旧NFD拼写保持原判断', async t => {
  const legacyName = 'Cafe\u0301#1001';
  const h = await fixture(t, { authenticated: true, legacyName });
  const anonymous = await h.request('/api/session', { body: { role: 'player' } });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.code, 'ACCOUNT_REQUIRED');
  const { account, cookie } = await h.register(legacyName.normalize('NFC'));
  const created = await h.request('/api/session', { cookie, body: { role: 'player' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.name, legacyName);
  const mismatch = await h.request('/api/session', { cookie, body: { name: 'SomeoneElse#1001', role: 'player' } });
  assert.equal(mismatch.status, 403);
  const judge = await h.request('/api/session', { cookie, body: { role: 'judge' } });
  assert.equal(judge.status, 403);
  assert.equal(judge.data.code, 'JUDGE_TUTORIAL_REQUIRED');
  h.accounts.grantTutorialAchievement(account.id, 'judge');
  assert.equal((await h.request('/api/session', { cookie, body: { role: 'judge' } })).status, 201);
  assert.equal((await h.request('/api/session/identity', {
    cookie, actor: created.data, body: { name: 'SomeoneElse#1001' },
  })).status, 403);
});

test('赛事身份HTTP：identity传递原跨域锁及迁移/提交回调，返回持久化后的身份', async t => {
  const h = await fixture(t);
  const created = await h.request('/api/session', { body: { name: 'SessionJudge#1001', role: 'judge' } });
  assert.equal(created.status, 201);
  const actor = created.data;
  const room = h.engine.createRoom(actor.token, { title: 'Identity HTTP boundary' });
  persistFullState({ db: h.db }, h.engine.serialize());
  const changed = await h.request('/api/session/identity', { actor, body: { name: 'SessionRenamed#1001' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.name, 'SessionRenamed#1001');
  const options = h.calls.at(-1);
  assert.deepEqual(options.lockKeys, ['global', 'discussions', room.id]);
  assert.deepEqual(h.migrations, [{ before: actor.name, after: changed.data.name, inTransaction: true }]);
  assert.equal(h.commits.length, 1);
  assert.equal(h.commits[0].inTransaction, false);
  assert.equal(h.commits[0].result.session.name, changed.data.name);
  assert.deepEqual(h.commits[0].result.rooms.map(item => item.id), [room.id]);
  assert.equal(JSON.parse(h.db.prepare('SELECT state FROM sessions WHERE token = ?').get(actor.token).state).name,
    changed.data.name);
  assert.equal((await h.request('/api/session/identity', { actor })).status, 405);
});
