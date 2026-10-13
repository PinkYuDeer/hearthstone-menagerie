import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { runInNewContext } from 'node:vm';
import { createServer } from '../../server.mjs';

const NAME = '小鹿#5210';

async function fixture(t, { authEnabled = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-short-profile-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, authEnabled });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let user;
  if (authEnabled) {
    const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
    user = await server.accounts.register({ name: NAME, password: 'Short-Profile-Test!2026', inviteCode: invite.code });
  }
  const request = (path, { method = 'GET', authenticated = true } = {}) => fetch(origin + path, {
    method, redirect: 'manual', headers: authenticated && user ? { Cookie: `zoo_account=${user.token}` } : {},
  });
  return { server, origin, user, request };
}

test('short profile links decode the bare query once and safely redirect GET and HEAD to the requested profile', async t => {
  const h = await fixture(t);
  for (const name of [NAME, 'A+B&=玩家#1234', '百分%23#1234']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await h.request('/n?' + encodeURIComponent(name), { method });
      assert.equal(response.status, 303);
      assert.equal(response.headers.get('location'), '/profile?name=' + encodeURIComponent(name));
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(await response.text(), '');
    }
  }
  const literalPlus = await h.request('/n?A+B%231234');
  assert.equal(literalPlus.headers.get('location'), '/profile?name=A%2BB%231234');
  const destination = await h.request('/profile?name=' + encodeURIComponent(NAME));
  assert.equal(destination.status, 200);
  assert.match(await destination.text(), /id="account-name"/);
  const profile = await h.request('/api/profile?name=' + encodeURIComponent(NAME));
  assert.equal((await profile.json()).account.name, NAME);
});

test('unauthenticated short profile visits retain their destination through login without loading profile resources', async t => {
  const h = await fixture(t);
  const path = '/n?' + encodeURIComponent(NAME);
  const response = await h.request(path, { authenticated: false });
  assert.equal(response.status, 303);
  assert.equal(await response.text(), '');
  const loginPath = response.headers.get('location');
  const login = new URL(loginPath, h.origin);
  assert.equal(login.pathname, '/auth');
  assert.equal(login.searchParams.get('returnTo'), path);
  const afterLogin = await h.request(loginPath);
  assert.equal(afterLogin.headers.get('location'), path);
  const profile = await h.request(afterLogin.headers.get('location'));
  assert.equal(profile.headers.get('location'), '/profile?name=' + encodeURIComponent(NAME));
});

test('short profile links reject missing, invalid or malformed BattleTags and unsupported methods', async t => {
  const h = await fixture(t);
  for (const path of ['/n', '/n?', '/n?A%23abc', '/n?%ZZ', '/n?A%231234%0D%0ALocation%3Aevil']) {
    const response = await h.request(path);
    assert.equal(response.status, 400, path);
    assert.equal(response.headers.get('location'), null);
  }
  const response = await h.request('/n?' + encodeURIComponent(NAME), { method: 'POST' });
  assert.equal(response.status, 405);
});

test('short profile links also work when the account gate is explicitly disabled', async t => {
  const h = await fixture(t, { authEnabled: false });
  const response = await h.request('/n?' + encodeURIComponent(NAME));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/profile?name=' + encodeURIComponent(NAME));
});

test('literal hash links serve an inline resolver only after authentication and keep their fragment through the login redirect', async t => {
  const h = await fixture(t);
  const path = '/n?' + encodeURIComponent('小鹿') + '#5210';
  const blocked = await h.request(path, { authenticated: false });
  assert.equal(blocked.status, 303);
  const login = new URL(blocked.headers.get('location'), h.origin);
  assert.equal(login.pathname, '/auth');
  assert.equal(login.searchParams.get('returnTo'), path.split('#')[0]);
  const response = await h.request(path);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:script|img|iframe)\b[^>]*\bsrc\s*=/i);
  assert.doesNotMatch(html, /<link\b[^>]*href\s*=\s*["'](?!data:)/i);
  const head = await h.request(path, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('browser resolver combines query and fragment once, encodes special names and refuses invalid destinations', async () => {
  const html = await readFile(new URL('../../dist/profile-link.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const resolve = (search, hash) => {
    let destination;
    const message = { textContent: '' };
    runInNewContext(script, { location: { search, hash, replace: value => { destination = value; } }, document: { getElementById: () => message } });
    return { destination, message: message.textContent };
  };
  for (const name of [NAME, 'A+B&=玩家#1234', '百分%23#1234']) {
    const [prefix, suffix] = name.split('#');
    assert.equal(resolve('?' + encodeURIComponent(prefix), '#' + suffix).destination, '/profile?name=' + encodeURIComponent(name));
  }
  assert.equal(resolve('?A+B', '#1234').destination, '/profile?name=A%2BB%231234');
  for (const [search, hash] of [['?A', ''], ['?A', '#abc'], ['?%ZZ', '#1234'], ['?A', '#1234%0D%0ALocation:evil'], ['?A', '#1234#5678'], ['?' + 'A'.repeat(24), '#1234']]) {
    const result = resolve(search, hash);
    assert.equal(result.destination, undefined);
    assert.match(result.message, /个人主页链接无效/);
  }
});
