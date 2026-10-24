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

test('profile paths serve the profile shell in place for encoded BattleTags without leaking account details', async t => {
  const h = await fixture(t);
  for (const name of [NAME, 'A.B#1234', 'A+B&=玩家#1234', '百分%23#1234', 'A/B#1234']) {
    const path = '/p/' + encodeURIComponent(name);
    for (const method of ['GET', 'HEAD']) {
      const response = await h.request(path + '?name=' + encodeURIComponent('其他人#9999'), { method });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('location'), null);
      assert.equal(response.headers.get('cache-control'), 'private, no-cache');
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      const html = await response.text();
      if (method === 'HEAD') assert.equal(html, '');
      else {
        assert.match(html, /id="account-name"/);
        assert.ok(!html.includes(h.user.token));
        assert.ok(!html.includes(h.user.account.id));
        assert.ok(!html.includes('其他人#9999'));
      }
    }
  }
});

test('unauthenticated profile paths always retain the requested page even when the name contains a dot', async t => {
  const h = await fixture(t);
  for (const path of ['/p/' + encodeURIComponent(NAME), '/p/A.B%231234', '/p/A.B?from=shared#1234']) {
    const response = await h.request(path, { authenticated: false });
    assert.equal(response.status, 303, path);
    assert.equal(await response.text(), '');
    const login = new URL(response.headers.get('location'), h.origin);
    assert.equal(login.pathname, '/auth');
    assert.equal(login.searchParams.get('returnTo'), path.split('#')[0]);
    const afterLogin = await h.request(login.pathname + login.search);
    assert.equal(afterLogin.headers.get('location'), path.split('#')[0]);
  }
});

test('literal hash profile paths serve a self-contained browser resolver after authentication', async t => {
  const h = await fixture(t);
  for (const path of ['/p/' + encodeURIComponent('小鹿') + '#5210', '/p/A.B#1234']) {
    const response = await h.request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await response.text();
    assert.match(html, /个人主页/);
    assert.doesNotMatch(html, /<(?:script|img|iframe)\b[^>]*\bsrc\s*=/i);
    assert.doesNotMatch(html, /<link\b[^>]*href\s*=\s*["'](?!data:)/i);
    const head = await h.request(path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  }
});

test('profile paths reject invalid names, malformed encodings, extra segments and unsupported methods', async t => {
  const h = await fixture(t);
  for (const path of ['/p', '/p/', '/p/%ZZ', '/p/A%23abc', '/p/A%0A%231234', '/p/A%231234/extra', '/p/A/extra', '/p/%20%231234']) {
    const response = await h.request(path);
    assert.equal(response.status, 400, path);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await h.request('/p/' + encodeURIComponent(NAME), { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  }
});

test('profile paths preserve the existing public-profile privacy projection', async t => {
  const h = await fixture(t);
  h.server.accounts.updatePrivacy(h.user.account.id, { hideStats: true, hideAchievements: true });
  assert.equal((await h.request('/p/' + encodeURIComponent(NAME))).status, 200);
  const profile = await h.request('/api/profile?name=' + encodeURIComponent(NAME));
  assert.equal(profile.headers.get('cache-control'), 'private, no-store');
  const data = await profile.json();
  assert.deepEqual(data.account.privacy, { hideStats: true, hideAchievements: true });
  assert.deepEqual(data.account.achievements, []);
  assert.ok(!Object.hasOwn(data.account, 'inviteLabel'));
  const stats = await h.request('/api/profile/stats?name=' + encodeURIComponent(NAME));
  assert.deepEqual(await stats.json(), { hidden: true });
});

test('profile paths also serve the page with the account gate explicitly disabled', async t => {
  const h = await fixture(t, { authEnabled: false });
  const response = await h.request('/p/' + encodeURIComponent(NAME));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-cache');
  assert.match(await response.text(), /id="account-name"/);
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
  const resolve = (search, hash, pathname = '/n') => {
    let destination;
    const message = { textContent: '' };
    runInNewContext(script, { location: { pathname, search, hash, replace: value => { destination = value; } }, document: { getElementById: () => message } });
    return { destination, message: message.textContent };
  };
  for (const name of [NAME, 'A+B&=玩家#1234', '百分%23#1234']) {
    const [prefix, suffix] = name.split('#');
    assert.equal(resolve('?' + encodeURIComponent(prefix), '#' + suffix).destination, '/p/' + encodeURIComponent(name));
    assert.equal(resolve('', '#' + suffix, '/p/' + encodeURIComponent(prefix)).destination, '/p/' + encodeURIComponent(name));
  }
  assert.equal(resolve('?A+B', '#1234').destination, '/p/A%2BB%231234');
  assert.equal(resolve('?name=ignored%239999', '#1234', '/p/A.B').destination, '/p/A.B%231234');
  for (const [search, hash] of [['?A', ''], ['?A', '#abc'], ['?%ZZ', '#1234'], ['?A', '#1234%0D%0ALocation:evil'], ['?A', '#1234#5678'], ['?' + 'A'.repeat(24), '#1234']]) {
    const result = resolve(search, hash);
    assert.equal(result.destination, undefined);
    assert.match(result.message, /个人主页链接无效/);
  }
  for (const [pathname, hash] of [['/p/A', ''], ['/p/A', '#abc'], ['/p/%ZZ', '#1234'], ['/p/A', '#1234#5678']]) {
    const result = resolve('', hash, pathname);
    assert.equal(result.destination, undefined);
    assert.match(result.message, /个人主页链接无效/);
  }
});
