import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

async function infoServer(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-server-info-'));
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  return { server, url: `http://127.0.0.1:${server.address().port}/api/info` };
}

function restoreEnvironment(previous) {
  if (previous === undefined) delete process.env.ZOO_JOIN_ORIGIN;
  else process.env.ZOO_JOIN_ORIGIN = previous;
}

test('public joining uses the configured HTTPS domain while keeping local network diagnostics', async (t) => {
  const previous = process.env.ZOO_JOIN_ORIGIN;
  delete process.env.ZOO_JOIN_ORIGIN;
  t.after(() => restoreEnvironment(previous));
  const { server, url } = await infoServer(t, {
    networkInterfaces: () => ({ Ethernet: [{ address: '192.168.1.11', family: 'IPv4', internal: false }] }),
  });
  const response = await fetch(url, { headers: { Host: '192.168.1.11:4173', 'X-Forwarded-Host': 'other.example', 'X-Forwarded-Proto': 'http' } });
  assert.equal(response.status, 200);
  const info = await response.json();
  assert.equal(info.joinOrigin, 'https://web.pinkyudeer.asia');
  assert.equal(new URL(`/?room=sample-room`, info.joinOrigin).href, 'https://web.pinkyudeer.asia/?room=sample-room');
  assert.equal(info.port, server.address().port);
  assert.deepEqual(info.urls, [`http://192.168.1.11:${info.port}`]);
  assert.equal(info.localhost, `http://localhost:${info.port}`);
});

test('joining origin can be changed by environment and overridden by server options', async (t) => {
  const previous = process.env.ZOO_JOIN_ORIGIN;
  process.env.ZOO_JOIN_ORIGIN = 'https://event.example/';
  t.after(() => restoreEnvironment(previous));
  const fromEnvironment = await infoServer(t);
  assert.equal((await (await fetch(fromEnvironment.url)).json()).joinOrigin, 'https://event.example');
  const fromOptions = await infoServer(t, { joinOrigin: 'http://another.example:8080/' });
  assert.equal((await (await fetch(fromOptions.url)).json()).joinOrigin, 'http://another.example:8080');
});

test('invalid sharing origins fail before starting a service', async () => {
  for (const joinOrigin of ['not a url', 'ftp://event.example', 'https://user:password@event.example', 'https://event.example/path', 'https://event.example/?room=old', 'https://event.example/#old']) {
    await assert.rejects(createServer({ authEnabled: false, joinOrigin }), /加入链接地址/);
  }
});

test('the homepage and manual retain their content while navigation separates home, catalog and arena', async (t) => {
  const { url } = await infoServer(t);
  const origin = new URL(url).origin;
  for (const path of ['/', '/manual.html']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /id="role-grid"/);
    assert.match(html, /href="\/arena"/);
    assert.doesNotMatch(html, /id="app"/);
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];
    assert.match(header, /data-scene-navigation="hidden"[\s\S]*aria-hidden="true"[\s\S]*inert/);
    assert.match(header, /href="\/arena">对战大厅/);
    assert.match(header, /<a\b(?=[^>]*class="brand")(?=[^>]*href="(?:\/|#top)")[^>]*>/);
    assert.match(header, /data-nav-icon="catalog"[^>]*href="\/catalog"[^>]*>图鉴<\/a>/);
    assert.match(header, /<a\b[^>]*id="remembered-identity-label"[^>]*href="\/arena\?identity=choose"[^>]*title="点击选择身份"/);
    assert.doesNotMatch(header, /identity-link|切换身份/);
    assert.doesNotMatch(header, /历史对局|角色图鉴|赛事流程|技能时机/);
  }
  for (const path of ['/arena', '/?room=existing-room', '/arena?room=existing-room', '/arena?view=history', '/arena?identity=choose']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /id="app"/);
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];
    assert.match(header, /<a\b(?=[^>]*class="arena-brand")(?=[^>]*href="\/")[^>]*>/);
    assert.match(header, /data-nav-icon="catalog"[^>]*href="\/catalog"[^>]*>图鉴<\/a>/);
    assert.doesNotMatch(header, /历史对局|href="\/arena\?view=history"/);
    assert.match(header, /<button\b[^>]*id="session-identity-label"[^>]*type="button"[^>]*title="点击选择身份"/);
    assert.doesNotMatch(header, /identity-button|切换身份/);
    assert.doesNotMatch(header, /进入对战/);
    const head = await fetch(`${origin}${path}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  }
  const discussionHtml = await (await fetch(origin + '/discussions')).text();
  const discussionHeader = discussionHtml.match(/<header\b[\s\S]*?<\/header>/)?.[0];
  assert.match(discussionHeader, /<button\b[^>]*id="session-identity-label"[^>]*type="button"[^>]*title="点击选择身份"/);
  assert.doesNotMatch(discussionHeader, /identity-button|identity-link/);
});
