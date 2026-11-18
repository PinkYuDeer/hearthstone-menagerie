import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createServer } from '#server/server.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { MAX_ATTACHMENT_SIZE } from '#server/http/request-images.mjs';

async function fixture(t, { authenticated = false } = {}) {
  const root = join(temporaryRoot, 'tmp', 'demo-http');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  let seed = 31;
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), authEnabled: authenticated,
    mengConfig: null, presenceGraceMs: 0,
    demoOptions: { now: () => Date.UTC(2026, 10, 11), random: max => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor(seed / 4294967296 * max);
    } } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method, token, cookie, body, headers = {} } = {}) {
    const response = await fetch(origin + path, { method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }) });
    const buffer = Buffer.from(await response.arrayBuffer());
    const data = response.headers.get('content-type')?.startsWith('application/json') && buffer.length
      ? JSON.parse(buffer.toString('utf8')) : null;
    return { status: response.status, data, buffer, headers: response.headers,
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    inviteCode ??= JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8')).code;
    const result = await request('/api/auth/register', {
      body: { name, password: 'Demo-Http-Strong-2026!', inviteCode },
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { cookie: result.cookie, account: result.data.account };
  }
  async function create(options = {}) {
    const result = await request('/api/demo/rooms', { method: 'POST', ...options });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    const { room, demo, session } = result.data;
    const path = `/api/demo/rooms/${room.display.roomId}`;
    // Every demo response is the room page with the demo controls beside it.
    async function action(body, extra = {}) {
      const result = await request(`${path}/actions`, { ...options, token: session.token, body, ...extra });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return result.data;
    }
    return { path, room, demo, token: session.token, action };
  }
  return { server, request, register, create };
}

test('演示HTTP：无body建房、Bearer读写和方法边界保持原响应，未匹配交回后续路由', async t => {
  const h = await fixture(t);
  const d = await h.create();
  assert.equal(d.demo.mode, null);
  assert.equal((await h.request(d.path, { token: d.token })).data.room.display.roomId, d.room.display.roomId);
  assert.equal((await h.request(`${d.path}?token=${d.token}`)).status, 403);
  assert.equal((await h.request(d.path, { token: 'wrong-token' })).status, 403);
  assert.equal((await h.request('/api/demo/rooms/not-a-uuid', { token: d.token })).status, 404);
  for (const [path, method] of [['/api/demo/rooms', 'GET'], [d.path, 'POST'], [`${d.path}/actions`, 'GET'],
    [`${d.path}/companion`, 'GET'], [`${d.path}/attachments`, 'GET']]) {
    assert.equal((await h.request(path, { token: d.token, method })).status, 405);
  }
  assert.equal((await h.request(`${d.path}/companion`, { token: d.token, body: {} })).status, 404);
  assert.equal((await h.request(`${d.path}/actions`, { token: d.token, body: '{' })).status, 400);
  assert.equal((await h.request(`${d.path}/unknown`, { token: d.token })).status, 404);
  assert.equal((await d.action({ type: 'demo_mode', mode: 'player' })).demo.mode, 'player');
  assert.equal((await h.request('/api/session', { body: { name: 'DemoBoundary#1001', role: 'player' } })).status, 201);
});

test('演示HTTP：账号门禁仍先于演示解析，模式资格和账号归属由原鉴权流水线执行', async t => {
  const h = await fixture(t, { authenticated: true });
  const anonymous = await h.request('/api/demo/rooms', { body: '{' });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.code, 'ACCOUNT_REQUIRED');
  const developer = await h.register('DemoDeveloper#1001');
  const invite = h.server.accounts.createInvite(developer.account.id, { tier: 'ordinary' });
  const player = await h.register('DemoPlayer#1001', invite.code);
  for (const [mode, code] of [['judge', 'JUDGE_PLAYER_ROUNDS_REQUIRED'], ['test', 'DEMO_MANAGEMENT_REQUIRED']]) {
    const denied = await h.request('/api/demo/rooms', { cookie: player.cookie, body: { mode } });
    assert.equal(denied.status, 403);
    assert.equal(denied.data.code, code);
  }
  const d = await h.create({ cookie: player.cookie });
  assert.equal((await d.action({ type: 'demo_mode', mode: 'player' })).demo.mode, 'player');
  const denied = await h.request(`${d.path}/actions`, {
    cookie: player.cookie, token: d.token, body: { type: 'demo_mode', mode: 'test' },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'DEMO_MANAGEMENT_REQUIRED');
  assert.equal((await h.request(d.path, { cookie: developer.cookie, token: d.token })).status, 403);
  assert.equal((await h.request(`${d.path}/actions`, {
    cookie: player.cookie, token: d.token, body: { type: 'demo_pause' }, headers: { Origin: 'https://other.example' },
  })).status, 403);
  const menu = await h.request('/api/demo/rooms?view=page', { cookie: player.cookie, body: {} });
  assert.equal(menu.status, 201);
  assert.equal(menu.data.demo.mode, null);
  assert.deepEqual(menu.data.demo.controls.map(item => item.command.payload.mode), ['player']);
  const path = `/api/demo/rooms/${menu.data.room.display.roomId}`, token = menu.data.session.token;
  const command = menu.data.demo.controls[0].command;
  const selected = await h.request(path + '/actions?view=page', { token, cookie: player.cookie,
    body: { type: command.type, ...command.payload } });
  assert.equal(selected.data.demo.mode, 'player');
  assert.deepEqual(selected.data.room.display.viewingAs, { role: 'observer', playerId: null });
  assert.equal((await h.request(path + '?view=page', { token, cookie: developer.cookie })).status, 403);
  assert.equal((await h.request(path + '/actions?view=page', {
    token, cookie: player.cookie, body: { type: 'demo_mode', mode: 'auto' },
  })).data.code, 'DEMO_MANAGEMENT_REQUIRED');
  const direct = await h.request('/api/demo/rooms?view=page', { cookie: player.cookie, body: { mode: 'player' } });
  assert.equal(direct.status, 201);
  assert.equal(direct.data.demo.mode, 'player');
  assert.deepEqual(Object.keys(direct.data.room).sort(), ['control', 'display', 'registrations']);
  assert.deepEqual(Object.keys(direct.data.demo).sort(), ['controls', 'focusId', 'graduated', 'message', 'mode', 'nextInMs', 'paused', 'title']);
  assert.deepEqual(Object.keys(direct.data.session), ['token']);
  const closed = await h.request(path + '/actions?view=page', { token, cookie: player.cookie, body: { type: 'demo_close' } });
  assert.deepEqual(closed.data, { deleted: true, roomId: menu.data.room.display.roomId });
  assert.equal((await h.request(path + '?view=page', { token, cookie: player.cookie })).status, 404);
  const managementDemo = await h.create({ cookie: developer.cookie });
  assert.equal((await managementDemo.action({ type: 'demo_mode', mode: 'test' })).demo.mode, 'test');
});

async function attachmentScenario(h) {
  const d = await h.create();
  const page = async body => (await d.action(body)).room;
  let room = await page({ type: 'demo_mode', mode: 'test' });
  while (room.display.stage === 'lobby') room = await page({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.display.stage, 'draw');
  const playerId = room.display.participants[0].id;
  room = await page({ type: 'demo_observer_pick', playerId, animalKey: 'fox' });
  for (let step = 0; step < 4 && room.display.stage !== 'playing'; step++) {
    room = await page({ type: 'demo_observer_page', direction: 1 });
  }
  assert.equal(room.display.stage, 'playing');
  room = await page({ type: 'demo_observer_view', playerId });
  // The player's page lists each of its declarations by use ID.
  const uses = shown => shown.registrations.map(row => row.subject.useId).filter(Boolean);
  const before = new Set(uses(room));
  room = await page({ type: 'request_skill', revision: room.display.revision, payload: { gameRound: 1 } });
  const requestId = uses(room).find(id => !before.has(id));
  assert.ok(requestId);
  await d.action({ type: 'demo_observer_view', playerId: 'judge' });
  return { ...d, requestId };
}

test('演示截图HTTP：共享图片校验、query token读取、GET/HEAD头和跨站拒绝保持原边界', async t => {
  const h = await fixture(t);
  const d = await attachmentScenario(h);
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const upload = options => h.request(`${d.path}/attachments`, {
    token: d.token, body: image, ...options,
    headers: { 'Content-Type': 'image/png', 'x-skill-request': d.requestId,
      'x-file-name': encodeURIComponent('证据.png'), ...options?.headers },
  });
  assert.equal((await upload({ headers: { 'x-file-name': '%' } })).status, 400);
  assert.equal((await upload({ headers: { 'x-file-name': encodeURIComponent('../证据.png') } })).status, 400);
  assert.equal((await upload({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await upload({ body: Buffer.from('not an image') })).status, 415);
  assert.equal((await upload({ body: Buffer.alloc(MAX_ATTACHMENT_SIZE + 1) })).status, 413);
  const created = await upload();
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const attachment = created.data.attachment;
  assert.equal(attachment.name, '证据.png');
  assert.equal(attachment.mimeType, 'image/png');
  assert.equal(attachment.size, image.length);
  assert.equal(attachment.requestId, d.requestId);
  const read = await h.request(attachment.url);
  assert.equal(read.status, 200);
  assert.deepEqual(read.buffer, image);
  assert.equal(read.headers.get('content-type'), attachment.mimeType);
  assert.equal(Number(read.headers.get('content-length')), image.length);
  assert.equal(read.headers.get('cache-control'), 'private, no-store');
  assert.equal(read.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(read.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(read.headers.get('x-content-type-options'), 'nosniff');
  const head = await h.request(attachment.url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.buffer.length, 0);
  for (const header of ['content-type', 'content-length', 'cache-control', 'referrer-policy',
    'cross-origin-resource-policy', 'x-content-type-options']) assert.equal(head.headers.get(header), read.headers.get(header));
  assert.equal((await h.request(attachment.url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await h.request(attachment.url, { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await h.request(attachment.url.replace(d.token, 'wrong-token'))).status, 403);
  assert.equal((await h.request(`${d.path}/attachments/not-a-uuid`, { token: d.token })).status, 404);
});
