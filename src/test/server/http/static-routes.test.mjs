import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { createStaticRoutesHttp, lanUrls } from '#server/http/routes/static.mjs';
import { createStaticHttp } from '#server/http/static-http.mjs';
import { sendContent } from '#server/http/http-content.mjs';
import { catalogAnimalId, CATALOG_ANIMAL_COUNT } from '#server/engine/animal-catalog.mjs';
import { declarationForms } from '#server/engine/room/page/declaration-forms.mjs';

const animalKey = 'lion';
const animalId = catalogAnimalId(animalKey);
const detail = { id: animalId, key: animalKey, name: 'isolated catalog response' };
const pageNames = ['room-next/home', 'room-next/manual', 'room-next/index', 'room-next/animal', 'room-next/catalog',
  'discussions', 'profile', 'matches', 'god-bureau', 'refresh-coins', 'profile-link'];

function json(response, status, value) {
  sendContent(response.req, response, JSON.stringify(value), { status, type: 'application/json; charset=utf-8',
    cache: response.getHeader('Cache-Control') ?? 'no-store' });
}

async function fixture(t, options = {}) {
  const root = join(temporaryRoot, 'tmp', 'static-route-http');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const web = join(directory, 'web');
  const pages = Object.fromEntries(pageNames.map(name => [`/${name}.html`, Buffer.from(`<main data-page="${name}"></main>`)]));
  const assetBytes = Buffer.from('globalThis.fixtureAsset = true;\n');
  for (const [pathname, bytes] of Object.entries({ ...pages, '/js/app.js': assetBytes })) {
    const file = join(web, pathname.slice(1));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  const reads = { catalog: [], history: 0, dispatch: [], network: 0, port: 0 };
  let server;
  let configuredPort;
  const handlers = createStaticRoutesHttp({
    staticHttp: createStaticHttp({ staticDirectory: web, releaseRoot: null }),
    animalCatalog: {
      get(id) { reads.catalog.push(id); return id === animalId ? detail : null; },
    },
    accountHistory() { reads.history++; return { rooms: {} }; },
    engine: { results() { throw new Error('Empty history must not ask for room results'); } },
    json,
    joinOrigin: 'https://join.example',
    refreshCoinsEnabled: true,
    getPort() { reads.port++; return configuredPort ?? server.address()?.port ?? options.port ?? 4173; },
    publicOrigin: options.publicOrigin,
    networkInterfaces() {
      reads.network++;
      return options.networkInterfaces ? options.networkInterfaces() : {};
    },
  });
  server = createServer(async (request, response) => {
    request.zooPreview = request.headers['x-fixture-preview'] === 'yes';
    try {
      const url = new URL(request.url, 'http://localhost');
      // The real account gate remains an upstream dependency, not a new route policy.
      if (request.headers['x-fixture-account'] !== 'signed-in') {
        json(response, 401, { code: 'ACCOUNT_REQUIRED' });
        return;
      }
      if (await handlers.pre(request, response, url)) return;
      reads.dispatch.push(['meng', url.pathname]);
      if (url.pathname === '/meng/fixture') {
        json(response, 200, { domain: 'meng' });
        return;
      }
      if (await handlers.info(request, response, url)) return;
      for (const domain of ['community', 'demo', 'session', 'rooms']) {
        reads.dispatch.push([domain, url.pathname]);
        if (url.pathname === `/api/${domain}/fixture`) {
          json(response, 200, { domain });
          return;
        }
      }
      await handlers.fallback(request, response, url);
    } catch (error) {
      json(response, error.status ?? error.statusCode ?? 500, { error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', signedIn = true, preview = false, headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: {
      ...(signedIn ? { 'x-fixture-account': 'signed-in' } : {}),
      ...(preview ? { 'x-fixture-preview': 'yes' } : {}), ...headers,
    } });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes,
      data: bytes.length && response.headers.get('content-type')?.startsWith('application/json')
        ? JSON.parse(bytes.toString('utf8')) : null };
  }
  return { request, origin, directory, web, pages, assetBytes, reads, handlers,
    setPort(value) { configuredPort = value; } };
}

test('静态路由位置：账号门禁先拒绝，pre与info让出中间领域，fallback最后处理未知API及方法', async t => {
  const h = await fixture(t);
  for (const path of [`/api/animals/${animalId}`, '/n?Visitor', '/api/info', '/js/app.js', '/']) {
    const result = await h.request(path, { signedIn: false });
    assert.equal(result.status, 401);
    assert.equal(result.data.code, 'ACCOUNT_REQUIRED');
  }
  assert.deepEqual(h.reads.catalog, []);
  assert.equal(h.reads.port, 0);
  const onlyPre = await h.request(`/api/animals/${animalId}`);
  assert.equal(onlyPre.status, 200);
  assert.deepEqual(h.reads.dispatch, []);
  const info = await h.request('/api/info');
  assert.equal(info.status, 200);
  assert.deepEqual(h.reads.dispatch.splice(0), [['meng', '/api/info']]);
  for (const domain of ['meng', 'community', 'demo', 'session', 'rooms']) {
    const path = domain === 'meng' ? '/meng/fixture' : `/api/${domain}/fixture`;
    const result = await h.request(path);
    assert.equal(result.status, 200);
    assert.equal(result.data.domain, domain);
    const order = ['meng', 'community', 'demo', 'session', 'rooms'];
    assert.deepEqual(h.reads.dispatch.splice(0), order.slice(0, order.indexOf(domain) + 1).map(name => [name, path]));
  }
  assert.equal((await h.request('/api/not-found', { method: 'POST' })).status, 404);
  assert.equal((await h.request('/api/info', { method: 'POST' })).status, 404,
    'info only claims GET; its wrong-method response remains the final API 404');
  assert.equal((await h.request('/index.html', { method: 'POST' })).status, 405);
});

test('动物HTTP边界：详情先校验存在再拒绝非GET，stats只认合法目录编号且不提前读取历史', async t => {
  const h = await fixture(t);
  const get = await h.request(`/api/animals/${animalId}?unused=1`);
  assert.equal(get.status, 200);
  assert.deepEqual(get.data, detail);
  for (const method of ['HEAD', 'POST']) {
    const result = await h.request(`/api/animals/${animalId}`, { method });
    assert.equal(result.status, 405);
    assert.equal(result.headers.get('allow'), 'GET');
  }
  for (const reference of ['0', `0${animalId}`, animalKey, String(CATALOG_ANIMAL_COUNT + 1)]) {
    assert.equal((await h.request(`/api/animals/${reference}`, { method: 'POST' })).status, 404);
  }
  const stats = await h.request(`/api/animals/${animalId}/stats`);
  assert.equal(stats.status, 200);
  assert.equal(stats.data.animalKey, animalKey, 'the HTTP route maps the catalog ID to its stable key');
  assert.equal(h.reads.history, 1);
  const wrongMethod = await h.request(`/api/animals/${animalId}/stats`, { method: 'HEAD' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), null);
  for (const path of [`/api/animals/${animalId}/unknown`, `/api/animals/0${animalId}/stats`,
    `/api/animals/${CATALOG_ANIMAL_COUNT + 1}/stats`, `/api/animals/${animalId}/stats/`]) {
    assert.equal((await h.request(path, { method: 'POST' })).status, 404);
  }
  assert.equal(h.reads.history, 1, 'invalid routes and rejected methods do not query account history');
});

test('个人链接HTTP：缺编号走安全中转，完整战网ID保持303或主页GET/HEAD及各自缓存', async t => {
  const h = await fixture(t);
  for (const path of ['/n?Visitor', '/p/Visitor']) {
    const result = await h.request(path);
    assert.equal(result.status, 200);
    assert.deepEqual(result.bytes, h.pages['/profile-link.html']);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
    assert.match(result.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
  const name = '测试玩家#1234';
  const redirect = await h.request(`/n?${encodeURIComponent(name)}`);
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get('location'), `/profile?name=${encodeURIComponent(name)}`);
  assert.equal(redirect.headers.get('cache-control'), 'private, no-store');
  const profile = await h.request(`/p/${encodeURIComponent(name)}`);
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.bytes, h.pages['/profile.html']);
  assert.equal(profile.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(profile.headers.get('cache-control'), 'private, no-cache',
    'the profile document retains createStaticHttp cache, not the alias pre-header');
  const head = await h.request(`/p/${encodeURIComponent(name)}`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(head.headers.get('content-length'), profile.headers.get('content-length'));
  for (const path of ['/p', '/p/Visitor/extra', '/p/%E0%A4%A', '/n?%E0%A4%A', '/n?']) {
    assert.equal((await h.request(path)).status, 400);
  }
  const invalidTag = await h.request('/n?Visitor%23not-a-number');
  assert.equal(invalidTag.status, 400);
  assert.equal(invalidTag.data.code, 'BATTLETAG_INVALID');
  const wrongMethod = await h.request('/p', { method: 'POST' });
  assert.equal(wrongMethod.status, 405, 'method rejection precedes malformed profile-path validation');
  assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
  assert.equal(wrongMethod.headers.get('cache-control'), 'private, no-store');
});

test('站点信息HTTP：端口延迟读取，公网源仍先枚举网络，网络失败退化为空LAN列表', async t => {
  const hall = await fixture(t);
  assert.deepEqual((await hall.request('/api/info?view=hall')).data, { creationMode: 'judge' });
  const h = await fixture(t, { networkInterfaces: () => ({ Ethernet: [{ family: 'IPv4', address: '192.168.1.8' }] }) });
  assert.equal(h.reads.port, 0);
  assert.equal(h.reads.network, 0);
  const result = await h.request('/api/info');
  const port = Number(new URL(h.origin).port);
  assert.equal(result.data.port, port);
  assert.equal(result.data.joinOrigin, 'https://join.example');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.declarationForms)), JSON.parse(JSON.stringify(declarationForms())));
  assert.equal(result.data.refreshCoinsEnabled, true);
  assert.deepEqual(result.data.urls, [`http://192.168.1.8:${port}`]);
  assert.equal(result.data.localhost, `http://localhost:${port}`);
  h.setPort(34567);
  assert.equal((await h.request('/api/info')).data.port, 34567);
  assert.equal(h.reads.port, 2);
  const publicSite = await fixture(t, { publicOrigin: 'https://public.example',
    networkInterfaces() { throw new Error('interface enumeration unavailable'); } });
  const publicResult = await publicSite.request('/api/info');
  assert.equal(publicResult.status, 200);
  assert.equal(publicSite.reads.network, 1, 'enumeration stays before the publicOrigin branch');
  assert.deepEqual(publicResult.data.urls, ['https://public.example']);
  assert.equal(publicResult.data.publicOrigin, 'https://public.example');
  assert.equal(Object.hasOwn(publicResult.data, 'localhost'), false);
  const unavailable = await fixture(t, { networkInterfaces() { throw new Error('no network interfaces'); } });
  const degraded = await unavailable.request('/api/info');
  assert.equal(degraded.status, 200);
  assert.deepEqual(degraded.data.urls, []);
  assert.equal(degraded.data.localhost, unavailable.origin.replace('127.0.0.1', 'localhost'));
  const error = new Error('port resolution failed');
  const routes = createStaticRoutesHttp({ getPort() { throw error; } });
  assert.throws(() => routes.info({ method: 'GET' }, {}, new URL('http://localhost/api/info')), value => value === error,
    'port-resolution failures remain outside the optional-interface catch');
});

test('LAN工具：排除虚拟/回环/无效地址，私网优先及有线无线优先级稳定且去重', () => {
  const ipv4 = address => ({ family: 'IPv4', address });
  const interfaces = {
    Other: [ipv4('203.0.113.9'), ipv4('10.9.0.1')],
    'Wi-Fi': [ipv4('192.168.1.9'), ipv4('192.168.1.9')],
    Ethernet: [ipv4('203.0.113.10'), ipv4('10.0.0.8'), { family: 4, address: '172.16.0.8' },
      { ...ipv4('10.0.0.7'), internal: true }, { family: 'IPv6', address: '::1' },
      ...['0.1.2.3', '127.0.0.1', '169.254.1.2', '198.18.0.1', '198.19.0.1', '224.0.0.1',
        '256.1.2.3', 'not-an-address'].map(ipv4), null],
    'vEthernet (WSL)': [ipv4('172.28.0.1')],
    'Tailscale Tunnel': [ipv4('100.64.0.1')],
    wlan0: [ipv4('192.168.1.9')],
    Disconnected: null,
  };
  assert.deepEqual(lanUrls(34567, interfaces), ['10.0.0.8', '172.16.0.8', '192.168.1.9', '10.9.0.1',
    '203.0.113.10', '203.0.113.9'].map(address => `http://${address}:34567`));
});

test('静态文档HTTP：页面别名与房间查询保持映射，GET/HEAD及预览缓存交现有静态本体', async t => {
  const h = await fixture(t);
  const aliases = { '/': '/room-next/home.html', '/index.html': '/room-next/home.html', '/?r=': '/room-next/index.html', '/?room=fixture': '/room-next/index.html',
    '/arena?room=fixture': '/room-next/index.html', '/arena': '/room-next/index.html', '/catalog': '/room-next/catalog.html',
    '/catalog.html': '/room-next/catalog.html', '/discussions': '/discussions.html',
    '/profile': '/profile.html', '/matches': '/matches.html', '/god-bureau': '/god-bureau.html', '/refresh-coins': '/refresh-coins.html', '/animal.html': '/room-next/animal.html',
    '/manual.html': '/room-next/manual.html' };
  for (const [path, file] of Object.entries(aliases)) {
    const get = await h.request(path, { headers: { Origin: 'https://outside.example' } });
    assert.equal(get.status, 200);
    assert.deepEqual(get.bytes, h.pages[file]);
    assert.equal(get.headers.get('cross-origin-resource-policy'), null, 'HTML remains navigable across sites');
    const head = await h.request(path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.bytes.length, 0);
    assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
  }
  const get = await h.request('/catalog');
  assert.equal(get.headers.get('cache-control'), 'private, no-cache');
  assert.ok(get.headers.get('etag'));
  const cached = await h.request('/catalog', { headers: { 'If-None-Match': get.headers.get('etag') } });
  assert.equal(cached.status, 304);
  assert.equal(cached.bytes.length, 0);
  const preview = await h.request('/catalog', { preview: true, headers: { 'If-None-Match': get.headers.get('etag') } });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('cache-control'), 'no-store');
  assert.equal(preview.headers.get('etag'), null);
  assert.equal((await h.request('/missing.html')).status, 404);
  assert.equal((await h.request('/%E0%A4%A')).status, 400);
});

test('非文档HTTP：拒绝显式跨站，保留CORP及GET/HEAD、ETag与preview边界', async t => {
  const h = await fixture(t);
  const path = '/js/app.js';
  const get = await h.request(path, { headers: { Origin: h.origin } });
  assert.equal(get.status, 200);
  assert.deepEqual(get.bytes, h.assetBytes);
  assert.equal(get.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(get.headers.get('cache-control'), 'private, no-cache');
  assert.ok(get.headers.get('etag'));
  const head = await h.request(path, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
  const cached = await h.request(path, { headers: { 'If-None-Match': get.headers.get('etag') } });
  assert.equal(cached.status, 304);
  const preview = await h.request(path, { preview: true, headers: { 'If-None-Match': get.headers.get('etag') } });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('cache-control'), 'no-store');
  assert.equal(preview.headers.get('etag'), null);
  assert.equal((await h.request(path, { method: 'POST' })).status, 405);
  for (const headers of [{ Origin: 'https://outside.example' }, { 'sec-fetch-site': 'cross-site' }, { Origin: 'invalid' }]) {
    assert.equal((await h.request(path, { headers })).status, 403);
  }
});

test('缓存过的静态脚本按编码协商，文件更新后旧 ETag 返回新内容', async t => {
  const h = await fixture(t);
  const url = '/js/app.js', file = join(h.web, 'js', 'app.js');
  const original = '/* first */'.repeat(150), updated = '/* other */'.repeat(150);
  await writeFile(file, original);
  const headers = { 'Accept-Encoding': 'br' };
  const first = await h.request(url, { headers });
  assert.equal(first.headers.get('content-encoding'), 'br');
  const conditional = { ...headers, 'If-None-Match': first.headers.get('etag') };
  assert.equal((await h.request(url, { headers: conditional })).status, 304);
  const plain = await h.request(url, { headers: { ...conditional, 'Accept-Encoding': 'identity' } });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(plain.bytes.toString(), original);
  await writeFile(file, updated);
  const changed = await h.request(url, { headers: conditional });
  assert.equal(changed.status, 200);
  assert.equal(changed.bytes.toString(), updated);
  assert.notEqual(changed.headers.get('etag'), first.headers.get('etag'));
});

test('静态安全边界：Oracle直接/编码/别名真实路径均404，越界路径及目录链接403且不泄露文件', async t => {
  const h = await fixture(t);
  for (const path of ['/vendor/cap/widget.js', '/vendor/cap/widget.js.br', '/js/oracle-gate.js',
    '/js/oracle-gate.123456abcdef.js', '/css/oracle-gate.css', '/oracle-cap-runner.html',
    '/%76endor/cap/widget.js', '/VENDOR/CAP./widget.js', '/vendor%5ccap%5cwidget.js']) {
    assert.equal((await h.request(path, { headers: { Origin: 'https://outside.example' } })).status, 404);
  }
  await mkdir(join(h.web, 'vendor', 'cap'), { recursive: true });
  await writeFile(join(h.web, 'vendor', 'cap', 'opaque.js'), 'protected fixture bytes');
  const outside = join(h.directory, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'opaque.js'), 'outside fixture bytes');
  // Junctions need no Windows symlink privilege; both targets are isolated in this fixture.
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(join(h.web, 'vendor', 'cap'), join(h.web, 'public-alias'), linkType);
  await symlink(outside, join(h.web, 'outside-alias'), linkType);
  const protectedAlias = await h.request('/public-alias/opaque.js');
  assert.equal(protectedAlias.status, 404, 'route checks the real path after createStaticHttp accepted an in-root alias');
  assert.equal((await h.request('/outside-alias/opaque.js')).status, 403);
  assert.equal((await h.request('/%2e%2e%2foutside/opaque.js')).status, 403);
  assert.equal((await h.request('/js/app.js.gz')).status, 404, 'transport sidecars remain private to createStaticHttp');
});
