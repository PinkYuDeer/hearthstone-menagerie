import { persistentRoom } from '#server/engine/room/records/persistence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { RoomEngine, RoomError } from '#server/engine/room/engine.mjs';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { createAccountHttp } from '#server/accounts/account-http.mjs';
import { createRoomTransactions, persistFullState } from '#server/http/room-store.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { createRoomAttachments } from '#server/http/room-attachments.mjs';
import { createRoomHttp } from '#server/http/routes/rooms.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

async function fixture(t, { authenticated = false, engine = new RoomEngine(), refreshCoins = null, callbacks = {} } = {}) {
  const parent = join(temporaryRoot, 'tmp', 'rooms-http');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'case-'));
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE rooms (id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE sessions (token TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE account_match_history (room_id TEXT PRIMARY KEY,state TEXT NOT NULL)`);
  const accounts = new AccountStore(db);
  const { transaction, queueMutation } = createRoomTransactions({ engine, store: { db } });
  const calls = [], options = [], events = [], pages = [];
  // Every room response is the page projection; record when the route renders it and for whom.
  const page = (...args) => {
    calls.push('view');
    pages.push(args);
    return engine.getRoomPage(...args);
  };
  const routeEngine = new Proxy(engine, { get: (target, key) => key === 'getRoomPage' ? page
    : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
  const view = createRoomView({ session: token => engine.session(token), isJudge: (room, actor) => engine.isJudge(room, actor),
    companionSelections: () => [], companionConnections: () => [], companionParty: () => null, companionMatchmaking: () => [],
    projectLiveStage: () => null });
  const attachments = await createRoomAttachments({ root, uuid, queueMutation, session: token => engine.session(token),
    storedRoom: id => engine.storedRoom(id), isJudge: (room, actor) => engine.isJudge(room, actor),
    ownedPlayer: (room, actor) => engine.ownedPlayer(room, actor), viewerFor: view.viewerFor });
  function json(response, status, data) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(data));
  }
  async function bodyJson(request) {
    calls.push('body');
    try { return JSON.parse(Buffer.concat(await Array.fromAsync(request)).toString('utf8')); }
    catch { throw new RoomError('Invalid test HTTP JSON'); }
  }
  const bearer = request => /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
  const accountHttp = createAccountHttp({ accounts, engine, json, bodyJson, enabled: authenticated });
  const roomHttp = createRoomHttp({ engine: routeEngine, authEnabled: authenticated, json, bodyJson, bearer, uuid, refreshCoins,
    transaction: (...args) => {
      calls.push('transaction');
      options.push(typeof args[0] === 'function' ? undefined : args[3]);
      return transaction(...args);
    },
    hasAccountName: name => accounts.findByName(name), prepareCardCatalogs: async snapshots => {
      calls.push(['prepare', snapshots]);
      return () => null;
    },
    loadRuleEvidence: () => undefined,
    viewerFor: view.viewerFor, actorForToken: view.actorForToken,
    synchronizePresence: id => calls.push(['presence', id, db.isTransaction]),
    publish: room => calls.push(['publish', room.id, db.isTransaction]),
    publishDeletion: id => calls.push(['deleted', id, db.isTransaction]),
    openEvents: (request, response, id, url) => {
      events.push({ request, response, id, url });
      json(response, 200, { opened: id, query: url.search });
    },
    grantRoomAchievements: room => calls.push(['achievements', room.id, db.isTransaction]),
    archiveRoom: (id, archive) => {
      calls.push(['archive', id, db.isTransaction]);
      db.prepare('INSERT INTO account_match_history VALUES (?, ?)').run(id, JSON.stringify(archive));
    },
    uploadContext: attachments.uploadContext, storeAttachment: attachments.storeAttachment,
    getAttachment: attachments.getAttachment, attachmentFile: attachments.attachmentFile, ...callbacks });
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      await accountHttp.authenticate(request);
      if (await accountHttp.handle(request, response, url)) return;
      if (await roomHttp(request, response, url)) return;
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
    if (!resolve(root).startsWith(resolve(parent) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(root, { recursive: true, force: true });
  });
  async function request(path, { method, actor, body, cookie, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, buffer,
      data: response.headers.get('content-type')?.startsWith('application/json') && buffer.length
        ? JSON.parse(buffer.toString('utf8')) : null };
  }
  let developerId;
  async function register(actor) {
    const inviteCode = developerId ? accounts.createInvite(developerId).code : accounts.bootstrapInvite().code;
    const result = await accounts.register({ name: actor.name, password: 'Rooms-Http-Test-2026!', inviteCode });
    developerId ??= result.account.id;
    if (actor.role === 'judge') accounts.grantTutorialAchievement(result.account.id, 'judge');
    return { account: result.account, cookie: `zoo_account=${result.token}` };
  }
  const action = (room, actor, type, payload = {}, extra = {}) => request(`/api/rooms/${room.id}/actions`, {
    actor, body: { type, revision: engine.roomRevision(room.id), ...payload }, ...extra });
  return { engine, db, accounts, root, attachments, request, register, action, calls, options, events, pages };
}

function lobby(engine) {
  const judge = engine.createSession({ name: 'RoomsJudge#1', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Rooms HTTP' });
  return { judge, room };
}

test('房间HTTP：列表/建房/短码读取与Bearer优先query、stream cookie及方法/未匹配边界', async t => {
  const h = await fixture(t);
  const { judge } = lobby(h.engine);
  assert.equal((await h.request('/api/rooms')).data.rooms.length, 1);
  const created = await h.request('/api/rooms', { actor: judge, body: { title: 'Created through HTTP' } });
  assert.equal(created.status, 201);
  const room = stored(h.engine.storedRoom(created.data.room.display.roomId));
  assert.equal(created.data.room.display.title, 'Created through HTTP');
  assert.equal(stored(JSON.parse(h.db.prepare('SELECT state FROM rooms WHERE id=?').get(room.id).state)).title, room.title);
  assert.deepEqual(h.calls.slice(-2), [['presence', room.id, false], 'view']);
  const read = await h.request(`/api/rooms/${room.joinCode}?token=wrong-token`, { actor: judge });
  assert.deepEqual(h.pages.at(-1), [room.id, judge.token]);
  assert.equal(read.status, 200);
  assert.deepEqual(read.data.room, h.engine.getRoomPage(room.id, judge.token));
  // The old `view=page` switch is ignored: the room endpoint always renders the page.
  const page = await h.request(`/api/rooms/${room.joinCode}?view=page`, { actor: judge });
  assert.deepEqual(page.data.room, read.data.room);
  assert.equal(page.data.streamId, read.data.streamId);
  assert.match(read.data.streamId, /^[a-f0-9]{24}$/);
  const cookie = read.headers.getSetCookie()[0];
  assert.ok(cookie.includes(`Path=/api/rooms/${room.id}/events; HttpOnly; SameSite=Lax`));
  assert.equal((await h.request(`/api/rooms/${room.id}?token=${judge.token}`)).status, 200);
  assert.equal((await h.request(`/api/rooms/${room.id}`)).data.streamId, undefined);
  for (const [path, method] of [['/api/rooms', 'PUT'], [`/api/rooms/${room.id}`, 'POST'],
    [`/api/rooms/${room.id}/actions`, 'GET'], [`/api/rooms/${room.id}/events`, 'POST'],
    [`/api/rooms/${room.id}/companion`, 'GET'], [`/api/rooms/${room.id}/attachments`, 'GET']]) {
    assert.equal((await h.request(path, { method, actor: judge })).status, 405);
  }
  assert.deepEqual((await h.request(`/api/rooms/${room.id}/unknown`)).data, { unmatched: true });
  const opened = await h.request(`/api/rooms/${room.joinCode}/events?viewer=selector`, { actor: judge });
  assert.deepEqual(opened.data, { opened: room.id, query: '?viewer=selector' });
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].request.method, 'GET');
  assert.equal(h.events[0].id, room.id);
  assert.equal(h.events[0].url.pathname, `/api/rooms/${room.joinCode}/events`);
});

test('房间HTTP：账号门禁先于body，认证名称保护与reply证据权限在transaction前拒绝', async t => {
  const s = sourceScenario('fox', 'native');
  s.start();
  const skill = declare(s, { gameRound: 3, effectiveRound: 4 });
  const h = await fixture(t, { authenticated: true, engine: s.engine });
  const denied = await h.request('/api/rooms', { body: '{' });
  assert.equal(denied.status, 401);
  assert.equal(h.calls.includes('body'), false);
  const judge = await h.register(s.judge);
  await h.register(s.players[0]);
  const before = s.engine.serialize();
  for (const [type, payload] of [['rename', { playerId: s.id(0), name: 'Replacement#1' }],
    ['set_seat', { seat: 1, name: 'Replacement#1' }]]) {
    const result = await h.action({ id: s.roomId }, s.judge, type, payload, { cookie: judge.cookie });
    assert.equal(result.status, 403);
  }
  const player = await h.register(s.players[2]);
  const reply = await h.action({ id: s.roomId }, s.players[2], 'reply_skill', { requestId: skill.id, note: 'not mine' }, player);
  assert.equal(reply.status, 403);
  assert.equal(h.calls.includes('transaction'), false);
  assert.deepEqual(s.engine.serialize(), before);
});

test('房间HTTP：rename清洗后trackSessions持久化，提交后presence再publish再view；解散同事务归档原快照', async t => {
  const h = await fixture(t);
  const { room, judge } = lobby(h.engine);
  const player = h.engine.createSession({ name: 'RoomsPlayer#1', role: 'player' });
  h.engine.action(room.id, player.token, { type: 'join', seat: 1, revision: h.engine.roomRevision(room.id) });
  persistFullState({ db: h.db }, h.engine.serialize());
  const playerId = stored(h.engine.storedRoom(room.id)).players[0].id;
  const renamed = await h.action(room, judge, 'rename', { playerId, name: '  Renamed#1  ' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.room.display.participants.find(row => row.id === playerId).name, 'Renamed#1');
  assert.equal(h.options.at(-1).trackSessions, true);
  assert.equal(JSON.parse(h.db.prepare('SELECT state FROM sessions WHERE token=?').get(player.token).state).name, 'Renamed#1');
  assert.deepEqual(h.calls.slice(-3), [['presence', room.id, false], ['publish', room.id, false], 'view']);
  const before = structuredClone(h.engine.storedRoom(room.id));
  const unconfirmed = await h.action(room, judge, 'dissolve_room');
  assert.equal(unconfirmed.status, 400, 'disbanding without ticking “确认作废此次对局” is refused');
  assert.ok(h.engine.storedRoom(room.id));
  const dissolved = await h.action(room, judge, 'dissolve_room', { voidMatchConfirmed: true });
  assert.equal(dissolved.status, 200);
  assert.deepEqual(dissolved.data, { deleted: true, roomId: room.id });
  assert.deepEqual(JSON.parse(h.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(room.id).state),
    setStored(persistentRoom(before), 'phase', 'disbanded'), 'the archive is the saved record, without the in-memory projection');
  assert.deepEqual(h.calls.slice(-2), [['archive', room.id, true], ['deleted', room.id, false]]);
});

test('房间HTTP：companion只接受原操作并检查revision，成功传trackSessions且持久化人机会话', async t => {
  const h = await fixture(t, { engine: new RoomEngine({}, { testRoomsEnabled: true, settlementGuard() {} }) });
  const { room, judge } = lobby(h.engine);
  const human = h.engine.createSession({ name: 'CompanionHuman#1', role: 'player' });
  h.engine.action(room.id, human.token, { type: 'join', seat: 1, revision: h.engine.roomRevision(room.id) });
  persistFullState({ db: h.db }, h.engine.serialize());
  const path = `/api/rooms/${room.id}/companion`;
  assert.equal((await h.request(path, { actor: judge, body: { type: 'unknown' } })).status, 400);
  assert.equal((await h.request(path, { actor: judge, body: { type: 'start_beta_test', revision: -1 } })).status, 409);
  const started = await h.request(path, { actor: judge,
    body: { type: 'start_beta_test', revision: h.engine.roomRevision(room.id) } });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.equal(started.data.room.display.participants.length, 8);
  assert.equal(h.options.at(-1).trackSessions, true);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 9);
  assert.deepEqual(h.calls.slice(-2), [['publish', room.id, false], 'view']);
});

test('房间HTTP：刷新账户门禁先于transaction，withOperationTime包裹persistExtra扣币及钱包响应', async t => {
  let now = Date.UTC(2026, 10, 11);
  const engine = new RoomEngine({}, { now: () => new Date(now).toISOString(), refreshAnimalEnabled: true,
    refreshCoinBalance: () => 10, refreshCoinBalanceAfterSpend: () => 9 });
  const { room, judge } = lobby(engine);
  const players = [];
  for (let seat = 1; seat <= 8; seat++) {
    const actor = engine.createSession({ name: `Refresh${seat}#1`, role: 'player' });
    players.push(actor);
    engine.action(room.id, actor.token, { type: 'join', seat, revision: engine.roomRevision(room.id) });
  }
  engine.action(room.id, judge.token, { type: 'draw', revision: engine.roomRevision(room.id) });
  const debit = [], order = [];
  let h;
  const refreshCoins = { withOperationTime: async operation => {
    order.push('enter');
    try { return await operation(); } finally { order.push('exit'); }
  }, consume: (accountId, options) => {
    assert.equal(h.db.isTransaction, true);
    order.push('consume');
    debit.push({ accountId, ...options });
  }, wallet: accountId => { order.push('wallet'); return { accountId, available: 9 }; } };
  h = await fixture(t, { authenticated: true, engine, refreshCoins });
  const player = await h.register(players[0]);
  const raw = engine.storedRoom(room.id), playerId = stored(raw).players.find(row => row.sessionToken === players[0].token).id;
  const payload = { expectedAnimalKey: stored(raw).draft.picks[playerId], operationId: 'http-refresh-operation-0001' };
  now = Date.parse(engine.animalRefreshAvailability(raw, playerId).opensAt);
  const result = await h.action(room, players[0], 'refresh_animal', payload, player);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(order, ['enter', 'consume', 'wallet', 'exit']);
  const receipt = stored(engine.storedRoom(room.id)).draft.refreshes[0];
  assert.deepEqual(debit, [{ accountId: player.account.id, amount: 1, idempotencyKey: `${room.id}:${receipt.operationId}`,
    reason: '首局动物刷新', metadata: { roomId: room.id, roundNumber: 1, playerId,
      fromAnimalKey: receipt.fromAnimalKey, toAnimalKey: receipt.toAnimalKey } }]);
  assert.deepEqual(result.data.refreshCoinWallet, { accountId: player.account.id, available: 9 });
  const disabled = await fixture(t, { engine });
  assert.equal((await disabled.action(room, players[0], 'refresh_animal', payload)).status, 403);
  assert.equal(disabled.calls.includes('transaction'), false);
});

test('房间截图HTTP：原上传权限与字节/GET/HEAD头、Bearer优先query、同源与缺文件边界', async t => {
  const s = sourceScenario('fox', 'native');
  s.start();
  const skill = declare(s, { gameRound: 3, effectiveRound: 4 });
  const h = await fixture(t, { engine: s.engine });
  const path = `/api/rooms/${s.roomId}/attachments`;
  const upload = (actor = s.players[0], extra = {}) => h.request(path, { actor, body: image,
    headers: { 'Content-Type': 'image/png', 'x-skill-request': skill.id, 'x-file-name': encodeURIComponent("证据'().png") }, ...extra });
  assert.equal((await upload(s.players[2], { body: Buffer.from('not an image') })).status, 403);
  assert.equal((await h.request('/api/rooms/not-a-uuid/attachments', { method: 'POST' })).status, 404);
  assert.equal(s.stored().receipts.declarationReceipts.some(row => row.id === skill.id), false);
  const created = await upload();
  assert.equal(created.status, 201);
  assert.equal(s.stored().receipts.declarationReceipts.some(row => row.id === skill.id), false);
  const replied = await h.action({ id: s.roomId }, s.players[0], 'reply_skill', { requestId: skill.id, note: 'first reply through HTTP' });
  assert.equal(replied.status, 200);
  const execution = s.stored().receipts.declarationReceipts.find(row => row.id === skill.id);
  assert.equal(execution.replies.length, 1);
  assert.equal(execution.replies[0].note, 'first reply through HTTP');
  assert.equal(execution.replies[0].playerId, s.id(0));
  assert.equal(s.stored().decisions.declarationReviews.find(row => row.id === skill.id).replies, undefined);
  const attachment = created.data.attachment;
  assert.ok(attachment.url.endsWith(`?token=${s.players[0].token}`));
  const read = await h.request(attachment.url);
  assert.equal(read.status, 200);
  assert.deepEqual(read.buffer, image);
  const expected = { 'content-type': 'image/png', 'content-length': String(image.length), 'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff' };
  for (const [header, value] of Object.entries(expected)) assert.equal(read.headers.get(header), value);
  assert.ok(read.headers.get('content-disposition').includes('%27%28%29'));
  const head = await h.request(attachment.url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.buffer.length, 0);
  for (const header of [...Object.keys(expected), 'content-disposition']) {
    assert.equal(head.headers.get(header), read.headers.get(header));
  }
  assert.equal((await h.request(attachment.url, { actor: s.judge })).status, 200);
  assert.equal((await h.request(attachment.url, { actor: s.players[2] })).status, 403);
  assert.equal((await h.request(attachment.url.split('?')[0])).status, 403);
  assert.equal((await h.request(attachment.url, { headers: { Origin: 'https://elsewhere.invalid' } })).status, 403);
  assert.equal((await h.request(`/api/rooms/${s.roomId}/attachments/not-a-uuid`)).status, 404);
  await unlink(h.attachments.attachmentFile(h.attachments.getAttachment(attachment.id)));
  assert.equal((await h.request(attachment.url)).status, 404);
});

// This fake is an HTTP command-boundary probe only: no rule results or business
// state are asserted. Real room states above are all built through public actions.
test('房间HTTP装配：证据prepare在action前，重载匹配后reconcile，成就仅原四操作的persistExtra内', async () => {
  const calls = [];
  const id = '11111111-1111-4111-8111-111111111111';
  const snapshot = { roomRound: 1, gameUuid: 'boundary-game' };
  const room = { id, observationInputs: { scope: { roomId: id, roomRound: 1, attemptId: null, gameUuid: snapshot.gameUuid },
    formal: { version: 2, enabled: true, ...snapshot } } };
  const actor = { name: 'Boundary#1', token: 'boundary-token' };
  const catalog = () => null;
  const engine = { storedRoom: () => room, getPrivateRoom: () => room, resolveRoomId: reference => { assert.equal(reference, id); return id; },
    session: () => actor, action: () => { calls.push('action'); return {}; },
    reconcileRules: (roomId, evidence, options) => {
      assert.equal(roomId, id);
      assert.equal(evidence, snapshot);
      assert.equal(options.getVerifiedCardCatalog, catalog);
      calls.push('reconcile');
    }, getRoomPage: () => {
      calls.push('view');
      return room;
    } };
  let inside = false;
  const handle = createRoomHttp({ engine, authEnabled: true, bearer: () => actor.token,
    bodyJson: async request => { calls.push('body'); return request.payload; },
    prepareCardCatalogs: async snapshots => { assert.deepEqual(snapshots, [snapshot]); calls.push('prepare'); return catalog; },
    loadRuleEvidence: roomId => { assert.equal(roomId, id); calls.push('load'); return snapshot; },
    transaction: async (roomId, operation, committed, options) => {
      assert.equal(roomId, id);
      const result = operation();
      inside = true;
      options.persistExtra(result);
      inside = false;
      calls.push('committed');
      committed(result);
      return result;
    },
    grantRoomAchievements: record => { assert.equal(record, room); assert.equal(inside, true); calls.push('achievements'); },
    synchronizePresence: () => calls.push('presence'), publish: () => calls.push('publish'),
    json: () => calls.push('json') });
  for (const type of ['confirm_settlement', 'settle_match', 'finish_match', 'add_overtime', 'join']) {
    calls.length = 0;
    assert.equal(await handle({ method: 'POST', payload: { type } }, {}, new URL(`http://localhost/api/rooms/${id}/actions`)), true);
    assert.deepEqual(calls, ['body', 'load', 'prepare', 'action', 'load', 'reconcile',
      ...(type === 'join' ? [] : ['achievements']), 'committed', 'presence', 'publish', 'view', 'json']);
  }
});
