import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';
import { LIVE_TEST_PROJECTION_VERSION } from '../lib/live-test-automation.mjs';

async function fixture(t, workspaceOnly) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-room-entry-'));
  const secret = 'workspace-room-entry-secret-at-least-32bytes';
  let engine;
  const upstream = createHttpServer((request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + secret);
    const roomId = decodeURIComponent(request.url.split('/').at(-1));
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ roomId, devices: [] }));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    platformInternalToken: secret, platformAccountCookieName: 'zoo_live_test', extension: context => {
      engine = context.engine;
      return createLiveTestHttp(context, { internalToken: secret, workspaceOnly,
        platformOrigin: `http://127.0.0.1:${upstream.address().port}`,
        nativeAccountAuthority: { authenticate: async proof => proof === 'native-proof' ? { id: 'native-account', name: '本机玩家#1234' } : null } });
    } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const handshake = async gameSessionId => {
    const response = await fetch(origin + '/internal/platform/v1/native-handshake', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret },
      body: JSON.stringify({ nativeAccount: true, accountProof: 'native-proof', accountId: 'native-account', nativeSessionId: 'native-session', gameSessionId }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { engine, origin, secret, handshake, get: (path, options) => fetch(origin + path, options) };
}

test('workspace companion room links open an existing loopback test observer without a website login', async t => {
  const f = await fixture(t, true);
  const empty = await f.get('/live-test.html');
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get('set-cookie'), null, 'opening the page before a companion joins never creates a room');
  assert.equal(Object.keys(f.engine.rooms).length, 0);
  const first = await f.handshake('first-game');
  const second = await f.handshake('second-game');
  const path = '/live-test.html?roomId=' + encodeURIComponent(first.roomId);
  assert.equal(first.matchSummary.webPath, path);
  const before = f.engine.serialize();
  for (const options of [
    { headers: { 'sec-fetch-site': 'cross-site' } },
    { headers: { origin: 'https://foreign.example' } },
  ]) {
    const rejected = await f.get(path, options);
    assert.equal(rejected.status, 403, JSON.stringify(options));
    assert.equal(rejected.headers.get('set-cookie'), null);
  }
  const foreignHost = await new Promise((resolve, reject) => {
    const request = httpRequest(f.origin + path, { headers: { host: 'foreign.example' } }, response => {
      response.resume(); response.on('end', () => resolve(response));
    });
    request.on('error', reject); request.end();
  });
  assert.equal(foreignHost.statusCode, 403);
  assert.equal(foreignHost.headers['set-cookie'], undefined);
  const missing = await f.get('/live-test.html?roomId=missing');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('set-cookie'), null);
  const judge = f.engine.createSession({ name: '正式裁判#1234', role: 'judge' });
  const formalRoom = f.engine.createRoom(judge.token, { title: '正式房间' });
  const formal = await f.get('/live-test.html?roomId=' + formalRoom.id);
  assert.equal(formal.status, 404, 'a formal room cannot be entered through the test observer');
  assert.equal(formal.headers.get('set-cookie'), null);
  const head = await f.get(path, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('set-cookie'), null);
  const page = await f.get(path, { headers: { cookie: 'zoo_live_test=expired-proof', 'sec-fetch-site': 'none' } });
  assert.equal(page.status, 200);
  const cookieHeader = page.headers.getSetCookie()[0];
  assert.match(cookieHeader, /^zoo_live_test=.+; Path=\/; HttpOnly; SameSite=Strict;/);
  const cookie = cookieHeader.split(';')[0];
  const html = await page.text();
  for (const privateValue of [cookie.slice(cookie.indexOf('=') + 1), f.secret, 'native-proof', 'native-session']) {
    assert.equal(page.url.includes(privateValue), false);
    assert.equal(html.includes(privateValue), false);
  }
  const observed = await f.get('/api/live-test/current?roomId=' + first.roomId, { headers: { cookie } });
  assert.equal(observed.status, 200);
  assert.equal((await observed.json()).roomId, first.roomId, 'the exact retired room remains inspectable after a newer game starts');
  assert.equal((await (await f.get('/api/live-test/current', { headers: { cookie } })).json()).roomId, second.roomId);
  assert.equal((await f.get('/api/live-test/current')).status, 401, 'only document navigation bootstraps the observer cookie');
  const account = await f.get('/api/account/me', { headers: { cookie } });
  assert.equal(account.status, 401, 'the observer cookie grants no website account session');
  const website = await f.get('/?room=' + first.roomId, { headers: { cookie }, redirect: 'manual' });
  assert.equal(website.status, 303);
  assert.match(website.headers.get('location'), /^\/auth\?returnTo=/);
  assert.deepEqual(f.engine.rooms[first.roomId], before.rooms[first.roomId], 'navigation and observation do not mutate the selected game');
  assert.deepEqual(f.engine.rooms[second.roomId], before.rooms[second.roomId]);
});

test('automatic test observer entry requires an explicit workspace flag', async t => {
  for (const workspaceOnly of [undefined, false, 'true']) await t.test(String(workspaceOnly), async t => {
    const f = await fixture(t, workspaceOnly);
    const room = await f.handshake('game');
    const page = await f.get(room.matchSummary.webPath);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('set-cookie'), null);
    assert.equal((await f.get('/api/live-test/current')).status, 401);
  });
});

test('finished records remain history while default observation and discovery wait for a fresh game', async t => {
  const f = await fixture(t, true);
  const first = await f.handshake('ended-game');
  const old = f.engine.getPrivateRoom(first.roomId);
  old.liveTest.automation = { version: LIVE_TEST_PROJECTION_VERSION, ended: true, phase: 'complete', gameRound: 12 };
  const page = await f.get(first.matchSummary.webPath);
  const cookie = page.headers.getSetCookie()[0].split(';')[0];
  const get = path => f.get(path, { headers: { cookie } }).then(response => response.json());
  const waiting = await get('/api/live-test/current');
  assert.equal(waiting.viewMode, 'follow');
  assert.equal(waiting.viewState, 'waiting_game');
  assert.equal(waiting.gameRound, 12, 'the historical fact remains available without claiming it is current');
  const history = await get('/api/live-test/current?roomId=' + first.roomId);
  assert.equal(history.viewMode, 'record');
  assert.equal(history.gameRound, 12);
  assert.equal(history.phase, 'complete');
  assert.equal((await get('/api/live-test/dev')).viewState, 'waiting_game');
  const discovery = await f.handshake();
  assert.notEqual(discovery.roomId, first.roomId, 'a no-game handshake cannot resume an ended record');
  assert.equal(discovery.matchSummary.gameRound, null);
  assert.equal(discovery.matchSummary.gameSessionId, null);
  assert.equal(discovery.matchSummary.status, 'waiting_for_game');
  assert.equal((await get('/api/live-test/current')).roomId, discovery.roomId);
  assert.equal((await get('/api/live-test/current?roomId=' + first.roomId)).gameRound, 12);
});
