import { realpath } from 'node:fs/promises';
import { extname, relative } from 'node:path';
import { networkInterfaces } from 'node:os';
import { RoomError } from '#server/engine/room/engine.mjs';
import { cleanBattleTag } from '#server/accounts/battletag.mjs';
import { catalogAnimalKey, catalogAnimalName } from '#server/engine/animal-catalog.mjs';
import { animalStats } from '#server/engine/animal-stats.mjs';
import { declarationForms } from '#server/engine/room/page/declaration-forms.mjs';
import { sendContent } from '#server/http/http-content.mjs';
import { hasSameSiteRequestSource } from '#server/http/request-source.mjs';
import { isOracleBackingPath } from '#server/http/oracle-http.mjs';

export function lanUrls(port, interfaces = networkInterfaces()) {
  const virtualAdapter = /mihomo|clash|hyper[ -]?v|vethernet|wsl|vpn|\btun(?:nel)?\d*\b|\btap\d*\b|tailscale|zerotier|wireguard|docker|vmware|virtualbox|virtual|虚拟|hamachi|nordlynx/i;
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (virtualAdapter.test(name)) continue;
    const adapterPriority = /以太网|ethernet|^eth\d|^en(?:p|o|s|\d)/i.test(name)
      ? 0 : /wlan|wi[ -]?fi|无线|^wl(?:p|\d)/i.test(name) ? 1 : 2;
    for (const address of addresses ?? []) {
      if (!address || address.internal || !['IPv4', 4].includes(address.family)) continue;
      if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address.address)) continue;
      const [a, b, c, d] = address.address.split('.').map(Number);
      if ([a, b, c, d].some((part) => part > 255) || a === 0 || a === 127 || a >= 224
        || (a === 169 && b === 254) || (a === 198 && (b === 18 || b === 19))) continue;
      const privateAddress = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
      candidates.push({ url: `http://${address.address}:${port}`, priority: (privateAddress ? 0 : 3) + adapterPriority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return [...new Set(candidates.map((candidate) => candidate.url))];
}

// Pages compiled from src/main/web/pages keep their public addresses.
const compiledPages = {
  '/index.html': '/room-next/home.html',
  '/manual.html': '/room-next/manual.html',
  '/catalog': '/room-next/catalog.html',
  '/catalog.html': '/room-next/catalog.html',
  '/animal.html': '/room-next/animal.html',
};

const PROFILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createStaticRoutesHttp({ staticHttp, animalCatalog, accountHistory, engine, json, joinOrigin,
  refreshCoinsEnabled, getPort, publicOrigin, networkInterfaces: readNetworkInterfaces = networkInterfaces, publicProfileById = () => null }) {
  async function pre(request, response, url) {
    const path = url.pathname;
    // Rule JSON follows the same login requirement as its animal page.
    const animalReference = /^\/api\/animals\/([^/]+)$/.exec(path);
    if (animalReference) {
      const id = /^[1-9]\d*$/.test(animalReference[1]) ? Number(animalReference[1]) : NaN;
      const detail = animalCatalog.get(id);
      if (!detail) throw new RoomError('动物不存在', 404);
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      json(response, 200, detail);
      return true;
    }
    // A stable profile link: the account ID survives renames, a deleted account has no page.
    if (path.startsWith('/u/')) {
      response.setHeader('Cache-Control', 'private, no-store');
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.setHeader('Allow', 'GET, HEAD');
        throw new RoomError('请求方法不支持', 405);
      }
      if (!PROFILE_ID.test(path.slice(3)) || !publicProfileById(path.slice(3))) throw new RoomError('个人主页不存在', 404);
      await staticHttp.send(request, response, '/profile.html', { headers: { 'Referrer-Policy': 'no-referrer' } });
      return true;
    }
    if (path === '/n' || path === '/p' || path.startsWith('/p/')) {
      response.setHeader('Cache-Control', 'private, no-store');
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.setHeader('Allow', 'GET, HEAD');
        throw new RoomError('请求方法不支持', 405);
      }
      const profilePath = path !== '/n';
      if (profilePath && (path === '/p' || path.slice(3).includes('/'))) throw new RoomError('个人主页链接无效');
      let name;
      try { name = decodeURIComponent(profilePath ? path.slice(3) : url.search.slice(1)); }
      catch { throw new RoomError('战网 ID 编码无效'); }
      // A literal # is only available to the browser, after the account gate.
      if (!name.includes('#')) {
        cleanBattleTag(`${name}#0`);
        await staticHttp.send(request, response, '/profile-link.html', { cache: 'private, no-store', headers: {
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'",
        } });
        return true;
      }
      name = cleanBattleTag(name);
      if (profilePath) {
        await staticHttp.send(request, response, '/profile.html', { headers: { 'Referrer-Policy': 'no-referrer' } });
        return true;
      }
      const target = `/profile?name=${encodeURIComponent(name)}`;
      response.writeHead(303, { Location: target, 'Cache-Control': 'private, no-store' });
      response.end();
      return true;
    }
    return false;
  }

  function info(request, response, url) {
    const path = url.pathname;
    if (path === '/api/info' && request.method === 'GET') {
      if (url.searchParams.get('view') === 'hall') {
        const creationMode = engine.options?.fullCompanionTestOnly ? 'companion-test'
          : typeof engine.options?.settlementGuard === 'function' ? 'automatic' : 'judge';
        json(response, 200, { creationMode });
        return true;
      }
      const port = getPort();
      let interfaces = {};
      try {
        interfaces = readNetworkInterfaces();
      } catch {
        // Some older kernels/runtime combinations cannot enumerate interfaces.
        // The public join origin still works, so leave the optional LAN list empty.
      }
      if (publicOrigin) {
        json(response, 200, { port, joinOrigin, declarationForms: declarationForms(), refreshCoinsEnabled,
          urls: [publicOrigin], publicOrigin });
        return true;
      }
      const urls = lanUrls(port, interfaces);
      json(response, 200, { port, joinOrigin, declarationForms: declarationForms(), refreshCoinsEnabled,
        urls, localhost: `http://localhost:${port}` });
      return true;
    }
    if (path.startsWith('/api/animals/')) {
      const match = /^\/api\/animals\/([1-9]\d*)\/stats$/.exec(path);
      if (!match || !catalogAnimalName(Number(match[1]))) throw new RoomError('动物不存在', 404);
      if (request.method !== 'GET') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      json(response, 200, animalStats({ rooms: accountHistory().rooms, results: room => engine.results(room) },
        catalogAnimalKey(Number(match[1]))));
      return true;
    }
    return false;
  }

  async function fallback(request, response, url) {
    const path = url.pathname;
    if (path.startsWith('/api/')) {
      json(response, 404, { error: '接口不存在' });
      return true;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }
    // The discussion page still reads the catalog through these synchronous globals.
    if (path === '/js/roles.js') {
      if (!hasSameSiteRequestSource(request)) throw new RoomError('请从本站加载资源', 403);
      const script = animalCatalog.browserScript();
      sendContent(request, response, script, { type: 'text/javascript; charset=utf-8', etag: !request.zooPreview,
        cache: request.zooPreview ? 'no-store' : 'private, no-cache', headers: { 'Cross-Origin-Resource-Policy': 'same-origin' } });
      return true;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(path === '/'
        ? (url.searchParams.has('r') || url.searchParams.has('room') ? '/room-next/index.html' : '/room-next/home.html')
        : path === '/arena' ? '/room-next/index.html' : compiledPages[path]
        ?? (path === '/discussions' ? '/discussions.html' : path === '/profile' ? '/profile.html'
        : path === '/matches' ? '/matches.html' : path === '/god-bureau' ? '/god-bureau.html' : path === '/refresh-coins' ? '/refresh-coins.html' : path));
    } catch { throw new RoomError('路径无效'); }
    if (isOracleBackingPath(pathname.replace(/^\/+/, ''))) {
      json(response, 404, { error: '文件不存在' });
      return true;
    }
    const asset = await staticHttp.locate(request, pathname);
    const realInside = relative(await realpath(asset.root), await realpath(asset.file));
    if (isOracleBackingPath(realInside)) {
      json(response, 404, { error: '文件不存在' });
      return true;
    }
    const document = extname(asset.file).toLowerCase() === '.html';
    if (!document && !hasSameSiteRequestSource(request)) throw new RoomError('请从本站加载资源', 403);
    await staticHttp.send(request, response, pathname, {
      headers: document ? {} : { 'Cross-Origin-Resource-Policy': 'same-origin' },
    });
    return true;
  }

  return { pre, info, fallback };
}
