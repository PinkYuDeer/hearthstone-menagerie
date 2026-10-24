import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('SSE accepts scoped HttpOnly cookies, keeps tab identities separate, and rejects another account', async t => {
  const work = process.platform === 'win32' ? workPath('tests') : tmpdir();
  await mkdir(work, { recursive: true }); const directory = await mkdtemp(join(work, 'stream-cookie-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`, controllers = [];
  t.after(async () => { controllers.forEach(controller => controller.abort()); server.closeAllConnections(); await new Promise(done => server.close(done)); await rm(directory, { recursive: true, force: true }); });
  const user = await server.accounts.register({ name: '实时身份#1234', password: 'Stream-Test!2026', inviteCode: server.accounts.pendingBootstrapInvite().code });
  const other = await server.accounts.register({ name: '另一身份#1234', password: 'Stream-Test!2026', inviteCode: server.accounts.createInvite(user.account.id, { tier: 'ordinary' }).code });
  server.accounts.grantTutorialAchievement(user.account.id, 'judge');
  const engine = server.tournamentEngine;
  const judge = engine.createSession({ name: user.account.name, role: 'judge' });
  const player = engine.createSession({ name: user.account.name, role: 'player' });
  const room = engine.createRoom(judge.token, { title: 'Cookie 连接验收' });
  const account = `zoo_account=${user.token}`;
  async function bootstrap(actor) {
    const response = await fetch(base + `/api/rooms/${room.id}`, { headers: { cookie: account, authorization: `Bearer ${actor.token}`, 'x-forwarded-proto': 'https' } });
    assert.equal(response.status, 200);
    const data = await response.json(), cookie = response.headers.getSetCookie().find(value => value.startsWith('zoo_room_'));
    assert.ok(cookie.includes('HttpOnly')); assert.ok(cookie.includes('SameSite=Lax')); assert.ok(cookie.includes('; Secure'));
    assert.ok(cookie.includes(`Path=/api/rooms/${room.id}/events;`)); assert.ok(data.streamId); assert.ok(!data.streamId.includes(actor.token));
    return { data, cookie: cookie.split(';')[0] };
  }
  const a = await bootstrap(judge), b = await bootstrap(player); assert.notEqual(a.data.streamId, b.data.streamId);
  const cookies = `${account}; ${a.cookie}; ${b.cookie}`;
  async function initial(query, cookie) {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(base + `/api/rooms/${room.id}/events${query}`, { headers: { cookie, 'accept-encoding': 'gzip' }, signal: controller.signal });
    if (response.status !== 200) { controller.abort(); return { status: response.status }; }
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    let text = ''; const reader = response.body.getReader(), decoder = new TextDecoder();
    while (!text.includes('\n\n')) { const next = await reader.read(); assert.ok(!next.done); text += decoder.decode(next.value, { stream: true }); }
    const data = JSON.parse(text.split('\n').find(line => line.startsWith('data: ')).slice(6));
    controller.abort(); return { status: 200, room: data.room };
  }
  const judgeView = await initial(`?viewer=${a.data.streamId}`, cookies);
  const playerView = await initial(`?viewer=${b.data.streamId}`, cookies);
  assert.equal(judgeView.status, 200); assert.equal(playerView.status, 200);
  assert.deepEqual(judgeView.room.viewer, a.data.room.viewer); assert.deepEqual(playerView.room.viewer, b.data.room.viewer);
  assert.equal((await initial(`?viewer=${a.data.streamId}`, `zoo_account=${other.token}; ${a.cookie}`)).status, 403);
  assert.equal((await initial(`?token=${judge.token}`, account)).status, 200, 'legacy EventSource clients still work');
  server.accounts.logout(user.token);
  assert.equal((await initial(`?viewer=${a.data.streamId}`, cookies)).status, 401);
});
