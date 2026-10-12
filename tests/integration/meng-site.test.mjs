import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const project = process.env.ZOO_MENG_TEST_PROJECT;

test('local tavern works on the tournament port with cookies, room codes and CSRF protection', { skip: !project }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-meng-'));
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), mengConfig: { project, database: join(directory, 'tavern.db') } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    // The worker exits after the server closes its stdin.
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const redirect = await fetch(`${origin}/meng?r=AB23CD`, { redirect: 'manual' });
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get('location'), '/meng/?r=AB23CD');
  const html = await (await fetch(`${origin}/meng`)).text();
  assert.match(html, /萌友小酒馆/);
  for (const path of ['/meng/app.js', '/meng/styles.css', '/meng/model.js', '/meng/assets/tavern-hero.webp']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 200, path);
  }
  assert.deepEqual(await (await fetch(`${origin}/meng/api/health`)).json(), { status: 'ok' });
  const login = await fetch(`${origin}/meng/api/session`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ battletag: '本地验收#1234' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const profile = (await login.json()).profile;
  assert.equal((await (await fetch(`${origin}/meng/api/session`, { headers: { Cookie: cookie } })).json()).profile.id, profile.id);
  const bad = await fetch(`${origin}/meng/api/session`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ battletag: '伪造#1234' }) });
  assert.equal(bad.status, 403);
  const created = await fetch(`${origin}/meng/api/rooms`, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '本地验收', group: '1', mode: 'solo' }) });
  assert.equal(created.status, 201);
  const room = (await created.json()).room;
  assert.equal((await (await fetch(`${origin}/meng/api/rooms/${room.code}`, { headers: { Cookie: cookie } })).json()).room.id, room.id);
  assert.equal((await fetch(`${origin}/meng?r=${room.code}`)).status, 200);
  assert.equal((await fetch(`${origin}/api/info`)).status, 200);
  assert.match(await (await fetch(origin)).text(), /动物园/);
  assert.equal((await fetch(`${origin}/meng/src/wechat_group_stats/tavern_web.py`)).status, 404);
});
