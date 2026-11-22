import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hasSameSiteRequestSource } from "./request-source.mjs";

const MUTATIONS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const ASSETS = Object.freeze({
  'widget.js': 'text/javascript; charset=utf-8',
  'pako_inflate.min.js': 'text/javascript; charset=utf-8',
  'cap_wasm_bg.wasm': 'application/wasm',
  'hashwx.wasm': 'application/wasm',
  'cap_wasm.js': 'text/javascript; charset=utf-8',
});
const fail = (message, status, code = 'ORACLE_INVALID_REQUEST') => Object.assign(new Error(message), { status, code });

// New business endpoints opt into one shared policy here. Active-game commands,
// SSE, read-only pages and demo controls do not invoke a CAPTCHA.
export function oracleAction(request, payload = {}) {
  if (!MUTATIONS.has(request.method)) return null;
  const path = new URL(request.url, 'http://localhost').pathname;
  const authentication = /^\/api\/auth\/(login|register|recover)$/.exec(path);
  if (authentication && request.method === 'POST') return authentication[1];
  if (path === '/api/v1/collector/authorizations/approve' && request.method === 'POST') return 'login';
  if (/^\/api\/discussions(?:\/|$)/.test(path)) return 'discussion.write';
  if (path === '/api/rooms' && request.method === 'POST') return 'room.create';
  if (/^\/api\/rooms\/[^/]+\/actions$/.test(path) && payload.type === 'join') return 'room.join';
  if (['/api/account/rewards/redeem', '/api/account/redeem', '/api/account/refresh-coins/redeem'].includes(path)) return 'reward.redeem';
  if (path === '/api/account/password' || path === '/api/account/invites'
    || /^\/api\/account\/invites\/[^/]+\/revoke$/.test(path)
    || ['/api/account/skins/codes', '/api/account/refresh-coins/grants', '/api/account/refresh-coins/codes'].includes(path)) return 'account.sensitive';
  return null;
}

export function oracleConfig(options = {}, env = process.env) {
  const setting = options.enabled ?? env.ZOO_ORACLE_GATE ?? 'off';
  if (![true, false, 'on', 'off'].includes(setting)) throw new Error('ZOO_ORACLE_GATE 须为 on 或 off');
  const enabled = setting === true || setting === 'on';
  if (!enabled) return { enabled: false };
  const capOrigin = options.capOrigin ?? env.ZOO_ORACLE_CAP_ORIGIN;
  const siteKey = options.siteKey ?? env.ZOO_ORACLE_CAP_SITE_KEY;
  const secret = options.secret ?? env.ZOO_ORACLE_CAP_SECRET;
  const hashingSecret = options.hashingSecret ?? env.ZOO_ORACLE_HASHING_SECRET;
  let origin;
  try { origin = new URL(capOrigin); } catch { throw new Error('请配置神谕之门内部 Cap 服务地址'); }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Cap 内部地址须为不含路径或凭据的 HTTP(S) 源地址');
  if (typeof siteKey !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(siteKey)) throw new Error('请配置有效的 Cap site key');
  if (typeof secret !== 'string' || secret.length < 16 || secret.length > 1024) throw new Error('请配置有效的 Cap 服务端 secret');
  if (typeof hashingSecret !== 'string' || hashingSecret.length < 32 || hashingSecret.length > 1024
    || hashingSecret === secret) throw new Error('神谕之门 HASHING_SECRET 须为至少 32 字符的独立随机密钥');
  const trustedProxy = options.trustedProxy ?? (env.ZOO_ORACLE_TRUSTED_PROXIES || '').split(',').map(value => value.trim()).filter(Boolean);
  return { ...options, enabled, capOrigin: origin.origin, siteKey, secret, hashingSecret, trustedProxy };
}

function checkSource(request) {
  if (!hasSameSiteRequestSource(request)) throw fail('请从本站打开神谕之门。', 403);
}

// These backing files are served only by the challenge-authorized routes.
// Normalize Windows aliases too, even when tests run on another platform.
export function isOracleBackingPath(path) {
  const normalized = path.replace(/\.(?:br|gz)$/i, '').replace(/\.[a-f0-9]{12}(?=\.[^/\\]+$)/i, '').split(/[\\/]/).map(part => part.split(':')[0].replace(/[. ]+$/, '').toLowerCase()).join('/');
  return normalized === 'vendor/cap' || normalized.startsWith('vendor/cap/')
    || ['js/oracle-gate.js', 'css/oracle-gate.css', 'js/oracle-cap-runner.js', 'oracle-cap-runner.html'].includes(normalized);
}
async function limitedBody(response, maximum) {
  if (Number(response.headers.get('content-length')) > maximum) { await response.body?.cancel(); throw fail('神谕暂时无法回应，请稍后重试。', 503, 'ORACLE_UNAVAILABLE'); }
  const chunks = []; let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maximum) throw fail('神谕暂时无法回应，请稍后重试。', 503, 'ORACLE_UNAVAILABLE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createOracleHttp({ gate, config, staticDirectory, sendStatic, json, bodyJson, fetchImpl = fetch }) {
  const assetCache = new Map();
  return async function handleOracle(request, response, url) {
    const path = url.pathname;
    if (!path.startsWith('/api/oracle-gate/') && !path.startsWith('/oracle-assets/')
      && path !== '/js/oracle-gate.js' && path !== '/css/oracle-gate.css'
      && path !== '/api/account/oracle-gate/statistics') return false;
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (!config.enabled) { json(response, 404, { error: '神谕之门尚未启用。', code: 'ORACLE_DISABLED' }); return true; }

    if (path === '/api/account/oracle-gate/statistics') {
      if (!request.account) throw fail('请先验证账户。', 401, 'ACCOUNT_REQUIRED');
      const developer = request.account.inviteTier === 'developer' || request.account.identities?.some(identity => identity.tier === 'developer');
      if (!developer) throw fail('仅开发者可查看验证统计。', 403);
      if (request.method !== 'GET') throw fail('请求方法不支持。', 405);
      json(response, 200, gate.statistics()); return true;
    }
    if (path === '/api/oracle-gate/verify') {
      if (request.method !== 'POST') throw fail('请求方法不支持。', 405);
      checkSource(request);
      if ((request.headers['content-type'] || '').split(';')[0].trim() !== 'application/json') throw fail('请求须使用 JSON。', 415);
      const payload = await bodyJson(request);
      json(response, 200, await gate.verify(request, { challengeId: payload.challengeId, capToken: payload.capToken, choiceId: payload.choiceId }));
      return true;
    }
    const cap = /^\/api\/oracle-gate\/cap\/(challenge|redeem)$/.exec(path);
    if (cap) {
      if (request.method !== 'POST') throw fail('请求方法不支持。', 405);
      checkSource(request);
      gate.requireAssetAccess(request);
      await gate.limitEndpoint(request, { kind: 'cap' });
      const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || Boolean(request.headers['transfer-encoding']);
      const payload = cap[1] === 'challenge' && !hasBody ? {} : await bodyJson(request);
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 8000); timeout.unref?.();
      try {
        const upstream = await fetchImpl(`${config.capOrigin}/${config.siteKey}/${cap[1]}`, {
          method: 'POST', redirect: 'error', signal: abort.signal,
          headers: { 'Content-Type': 'application/json', 'X-Oracle-Client-IP': gate.clientIp(request), 'X-Forwarded-For': gate.clientIp(request), 'X-Real-IP': gate.clientIp(request), 'User-Agent': String(request.headers['user-agent'] || '').slice(0, 2048) },
          body: JSON.stringify(payload),
        });
        if (![200, 400, 403, 409, 429].includes(upstream.status)) throw fail('神谕暂时无法回应，请稍后重试。', 503, 'ORACLE_UNAVAILABLE');
        const content = await limitedBody(upstream, 2 * 1024 * 1024);
        let data; try { data = JSON.parse(content.toString('utf8')); } catch { throw fail('神谕暂时无法回应，请稍后重试。', 503, 'ORACLE_UNAVAILABLE'); }
        if (upstream.status === 429) {
          response.setHeader('Retry-After', '30');
          json(response, 429, { error: '星门稍显拥挤，请稍后再试。', code: 'ORACLE_COOLDOWN', retryAfter: 30 });
        } else json(response, upstream.status, data);
      } catch (error) {
        if (error.code?.startsWith('ORACLE_')) throw error;
        throw fail('神谕暂时无法回应，请稍后重试。', 503, 'ORACLE_UNAVAILABLE');
      } finally { clearTimeout(timeout); }
      return true;
    }
    let file, type;
    if (path === '/js/oracle-gate.js') { file = 'js/oracle-gate.js'; type = 'text/javascript; charset=utf-8'; }
    else if (path === '/css/oracle-gate.css') { file = 'css/oracle-gate.css'; type = 'text/css; charset=utf-8'; }
    else if (path === '/oracle-assets/runner.html') { file = 'oracle-cap-runner.html'; type = 'text/html; charset=utf-8'; }
    else if (path === '/oracle-assets/runner.js') { file = 'js/oracle-cap-runner.js'; type = 'text/javascript; charset=utf-8'; }
    else {
      const asset = /^\/oracle-assets\/([a-zA-Z0-9_.-]+)$/.exec(path)?.[1];
      if (!asset || !ASSETS[asset]) throw fail('验证资源不存在。', 404);
      file = 'vendor/cap/' + asset; type = ASSETS[asset];
    }
    if (!['GET', 'HEAD'].includes(request.method)) throw fail('请求方法不支持。', 405);
    checkSource(request);
    gate.requireAssetAccess(request);
    if (sendStatic) {
      await sendStatic(request, response, '/' + file, { cache: 'private, no-store', headers: { 'Cross-Origin-Resource-Policy': 'same-origin',
        ...(file === 'oracle-cap-runner.html' ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'", 'Referrer-Policy': 'no-referrer' } : {}) } });
      return true;
    }
    if (!assetCache.has(file)) assetCache.set(file, await readFile(resolve(staticDirectory, file)));
    const content = assetCache.get(file);
    response.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
      // Cap instrumentation deliberately exercises eval/Function. Its own
      // document permits those probes; authentication and business pages do not.
      ...(file === 'oracle-cap-runner.html' ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'", 'Referrer-Policy': 'no-referrer' } : {}) });
    response.end(request.method === 'HEAD' ? undefined : content);
    return true;
  };
}
