import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('skin HTTP persists real sponsor unlocks and selection with cookie ownership and origin checks', async t => {
  const root = workPath('scratch', 'tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'account-skins-')), dataFile = join(directory, 'rooms.json');
  let server;
  const start = async () => { server = await createServer({ dataFile, mengConfig: null }); server.listen(0, '127.0.0.1'); await once(server, 'listening'); };
  const stop = async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { user, method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, redirect: 'manual',
      headers: { ...(user ? { Cookie: user.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json(), cache: response.headers.get('Cache-Control'),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  async function register(name, inviteCode) {
    const response = await request('/api/auth/register', { method:'POST', body:{ name, password:'Skin-Tests!2026-Long', inviteCode } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return { ...response.data.account, cookie: response.cookie };
  }
  const dev = await register('开发者#1200', bootstrap.code);
  const user = await register('皮肤测试#1201', server.accounts.createInvite(dev.id, {tier:'ordinary'}).code);
  const sponsor = await register('赞助皮肤#1202', server.accounts.createInvite(dev.id, {tier:'sponsor'}).code);
  const path = '/api/account/skins';
  assert.equal((await request(path)).status, 401);
  assert.equal((await request('/api/skins/appearances?name=a')).status, 401);
  const locked = await request(path, { user });
  assert.equal(locked.cache, 'private, no-store');
  assert.equal(locked.data.accountId, user.id);
  assert.equal(locked.data.skins[1].unlocked, false);
  const unlocked = await request(path, { user:sponsor });
  assert.equal(unlocked.data.skins[1].unlocked, true, 'register sponsor achievement grants skin without a restart');
  assert.equal(unlocked.data.selectedSkinId, 'default');
  const put = (who, body, headers) => request(path, { user:who, method:'PUT', body, headers });
  assert.equal((await put(user, { skinId:'starry-god', accountName:user.name, accountId:sponsor.id })).status, 403);
  assert.equal((await put(sponsor, { skinId:'starry-god', accountName:user.name })).status, 409);
  assert.equal((await put(sponsor, { skinId:'starry-god', accountName:sponsor.name }, { Origin:'https://elsewhere.test' })).status, 403);
  assert.equal((await request(path, { user:sponsor,method:'POST',body:{} })).status, 405);
  const selected = await put(sponsor, { skinId:'starry-god',accountName:sponsor.name });
  assert.equal(selected.status, 200); assert.equal(selected.data.summary.switchCount, 1);
  assert.equal(selected.data.skins[1].stats.equippedUsers, 1);
  const target = '/api/skins/appearances?' + new URLSearchParams([['name', sponsor.name],['name',user.name]]);
  assert.deepEqual((await request(target, {user})).data.appearances,
    [{name:sponsor.name,skinId:'starry-god'}, {name:user.name,skinId:'default'}]);
  await stop(); await start();
  assert.equal((await request(path, { user:sponsor })).data.selectedSkinId, 'starry-god');
  assert.equal((await put(sponsor, {skinId:'starry-god',accountName:sponsor.name})).data.summary.switchCount, 1);
  const off = await put(sponsor, {skinId:'default',accountName:sponsor.name});
  assert.equal(off.data.skins[1].unlocked, true); assert.equal(off.data.summary.switchCount, 2);
  assert.equal((await request(target, {user})).data.appearances[0].skinId, 'default');
});
