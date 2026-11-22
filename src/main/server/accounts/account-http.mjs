import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseRewardCode } from "./reward-codes.mjs";

export const ACCOUNT_COOKIE = 'zoo_account';
const MUTATIONS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const safeReturn = value => typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\r\n]/.test(value) && !value.startsWith('/auth') ? value : '/';
const fail = (message, status = 400, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
const cookie = (request, name) => {
  const raw = (request.headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith(name + '='));
  try { return raw ? decodeURIComponent(raw.slice(name.length + 1)) : ''; } catch { return ''; }
};

export function createAccountHttp({ accounts, skins = null, skinCodes = null, engine, json, bodyJson, staticDirectory, sendStatic, enabled = true, stats, animals, godBureau, notifications, sponsorships, managementApplications, animalFeedback, judgeCertification, refreshCoins, gardenAnalytics = null, afterRegistration = () => {}, afterLifecycle = () => {}, oracleGate }) {
  const attempts = new Map();
  const ipAttempts = new Map();
  const concurrent = new Map();
  let activePasswordWork = 0;
  // Rate limiting is bounded in memory and ignores spoofable forwarding headers.
  function limit(request, name) {
    const ip = oracleGate?.clientIp(request) ?? request.socket.remoteAddress;
    const now = Date.now(), key = `${ip}:${createHash('sha256').update(String(name || '').slice(0, 128)).digest('hex')}`;
    for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
    for (const [id, entry] of ipAttempts) if (entry.until <= now) ipAttempts.delete(id);
    const entry = attempts.get(key) || { count: 0, until: now + 600000 };
    if (++entry.count > 20 || attempts.size >= 10000 && !attempts.has(key)) throw fail('尝试过于频繁，请稍后再试', 429);
    attempts.set(key, entry);
    const total = ipAttempts.get(ip) || { count: 0, until: now + 600000 };
    if (++total.count > 100 || ipAttempts.size >= 10000 && !ipAttempts.has(ip)) throw fail('尝试过于频繁，请稍后再试', 429);
    ipAttempts.set(ip, total);
    if ((concurrent.get(ip) || 0) >= 2 || activePasswordWork >= 4) throw fail('登录请求过多，请稍后再试', 429);
    concurrent.set(ip, (concurrent.get(ip) || 0) + 1);
    activePasswordWork++;
    return () => { activePasswordWork--; const count = (concurrent.get(ip) || 1) - 1; if (count) concurrent.set(ip, count); else concurrent.delete(ip); };
  }
  function checkOrigin(request, requireJson = true) {
    if (!MUTATIONS.has(request.method)) return;
    if (request.headers['sec-fetch-site'] === 'cross-site') throw fail('请从本站页面提交操作', 403);
    if (request.headers.origin) {
      let origin; try { origin = new URL(request.headers.origin); } catch { throw fail('来源无效', 403); }
      if (origin.host !== request.headers.host) throw fail('请从本站页面提交操作', 403);
    }
    if (requireJson && (request.headers['content-type'] || '').split(';')[0].trim() !== 'application/json') throw fail('请求须使用 JSON', 415);
  }
  function setSession(request, response, result) {
    result.account = refreshCertification(result.account, true);
    const secure = request.socket.encrypted || request.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https';
    const maxAge = Math.max(0, Math.floor((Date.parse(result.expiresAt) - Date.now()) / 1000));
    const sessionCookie = `${ACCOUNT_COOKIE}=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
    const previousCookies = response.getHeader?.('Set-Cookie');
    response.setHeader('Set-Cookie', previousCookies ? [...(Array.isArray(previousCookies) ? previousCookies : [previousCookies]).filter(value => !value.startsWith(ACCOUNT_COOKIE + '=')), sessionCookie] : sessionCookie);
    request.account = result.account;
    request.accountToken = result.token;
  }
  async function authenticate(request) {
    if (!enabled) return null;
    const account = accounts.authenticate(cookie(request, ACCOUNT_COOKIE));
    if (account) {
      request.accountToken = cookie(request, ACCOUNT_COOKIE);
      const includeProgress = request.method === 'GET' && /^\/api\/(?:auth\/me|account)(?:\?|$)/.test(request.url);
      const coinReport = request.method === 'GET' && /^\/api\/account\/(?:analytics(?:\/(?:animals|members))?|refresh-coins\/(?:statistics|distributions))(?:\?|$)/.test(request.url);
      return request.account = refreshCertification(account, includeProgress, !coinReport);
    }
    return null;
  }
  function accountCapabilities(account) {
    return account && { ...account,
      refreshCoinsEnabled: Boolean(refreshCoins),
      canViewGardenAnalytics: Boolean(gardenAnalytics?.canView(account)),
      canUseDemoRooms: Boolean(notifications?.canPublish(account.id)) };
  }
  function refreshCertification(account, includeProgress = false, restoreProtection = true) {
    if (!account) return account;
    if (restoreProtection) refreshCoins?.restoreBankruptcyProtection?.(account.id);
    // Ordinary assets/polls must not rescan every archived game. Only a saved
    // tutorial pass needs reconciliation outside the account progress response.
    const pending = !account.hasJudgeCertification && accounts.hasTutorialCompletion(account.id, 'judge');
    const progress = !account.canJudge && (includeProgress || pending) ? judgeCertification?.(account) : null;
    if (pending && progress && accounts.reconcileJudgeCertification(account.id, progress.completedPlayerRounds)) {
      account = accounts.profile(account.id);
    }
    return accountCapabilities({ ...account, ...(progress ? { judgeCertification: progress } : {}) });
  }
  function required(request) { if (!request.account) throw fail('请先验证账户', 401); return request.account; }
  function verifyActor(request, url) {
    if (!enabled || !url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/account') || url.pathname.startsWith('/api/demo/')) return;
    // Registering a fresh role belongs to the authenticated account, even if
    // the browser still holds a retired or uncertified referee bearer.
    if (url.pathname === '/api/session' && request.method === 'POST') return;
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization || '')?.[1] || request.roomToken || url.searchParams.get('token');
    if (token) {
      let actor; try { actor = engine.session(token); } catch { throw fail('赛事身份已失效，请重新登记身份', 403); }
      if (actor.accountId ? actor.accountId !== request.account.id : actor.name.normalize('NFC') !== request.account.name.normalize('NFC')) throw fail('赛事身份与当前账户不符，请重新登记身份', 403);
      if (actor.role === 'judge' && !request.account.canJudge) throw fail('请先完成裁判教程，取得裁判教程毕业认证', 403, 'JUDGE_TUTORIAL_REQUIRED');
      request.actorToken = token;
    }
  }
  async function handle(request, response, url) {
    const path = url.pathname;
    if (!enabled) {
      if (path === '/api/auth/me') { json(response, 200, { account: null, enabled: false }); return true; }
      return false;
    }
    if (path === '/i') {
      if (!['GET', 'HEAD'].includes(request.method)) throw fail('请求方法不支持', 405);
      const code = url.searchParams.get('')?.trim();
      const target = code ? `/auth?redeem=1#invite=${encodeURIComponent(code)}` : '/auth?redeem=1';
      response.writeHead(303, { Location: target, 'Cache-Control': 'no-store' });
      response.end(); return true;
    }
    // The anonymous home navigation can carry the login document in its first response.
    const anonymousHome = !request.account && request.url === '/' && ['GET', 'HEAD'].includes(request.method);
    if (anonymousHome || path === '/auth' || path === '/auth.html') {
      if (!['GET', 'HEAD'].includes(request.method)) throw fail('请求方法不支持', 405);
      if (request.account && !url.searchParams.has('switch') && !url.searchParams.has('redeem')) { response.writeHead(303, { Location: safeReturn(url.searchParams.get('returnTo')), 'Cache-Control': 'no-store' }); response.end(); return true; }
      if (sendStatic) {
        await sendStatic(request, response, '/auth.html', { cache: 'no-store', headers: { 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });
        return true;
      }
      const html = await readFile(resolve(staticDirectory, 'auth.html'));
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
      response.end(request.method === 'HEAD' ? undefined : html); return true;
    }
    if (path === '/api/auth/me') {
      response.setHeader('Cache-Control', 'private, no-store');
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
      const account = url.searchParams.get('achievementView') === 'summary'
        ? accounts.achievementSummary(request.account) : request.account || null;
      json(response, 200, { account, enabled: true }); return true;
    }
    if (path === '/api/auth/registration-info') {
      response.setHeader('Cache-Control', 'private, no-store');
      if (request.method !== 'GET') throw fail('请求方法不支持', 405);
      json(response, 200, accounts.registrationInfo(url.searchParams.get('name'))); return true;
    }
    if (/^\/api\/auth\/(login|register|recover)$/.test(path)) {
      if (request.method !== 'POST') throw fail('请求方法不支持', 405);
      checkOrigin(request);
      const payload = await bodyJson(request), release = limit(request, payload.name);
      try {
        const method = path.split('/').at(-1);
        let result;
        try {
          result = await accounts[method](payload);
        } catch (error) {
          if ((error.status ?? 500) < 500) await oracleGate?.recordOutcome(request, { action: method, payload, success: false });
          throw error;
        }
        await oracleGate?.recordOutcome(request, { action: method, payload, success: true });
        if (method === 'register') {
          afterRegistration(result.account);
          result.account = accountCapabilities(accounts.profile(result.account.id));
        }
        setSession(request, response, result);
        json(response, method === 'register' ? 201 : 200, { account: result.account, welcome: result.welcome });
      } finally { release(); }
      return true;
    }
    if (path === '/api/auth/logout') {
      if (request.method !== 'POST') throw fail('请求方法不支持', 405);
      checkOrigin(request); required(request); accounts.logout(cookie(request, ACCOUNT_COOKIE));
      response.setHeader('Set-Cookie', [ACCOUNT_COOKIE, 'zoo_discussion_token', 'zoo_display_name', 'zoo_display_role'].map(name => `${name}=; Max-Age=0; Path=/; SameSite=Lax${name === ACCOUNT_COOKIE ? '; HttpOnly' : ''}`));
      json(response, 200, { ok: true }); return true;
    }
    if (animalFeedback && (/^\/api\/animals\/[^/]+\/credit-feedback$/.test(path) || path === '/api/animal-credit-feedback' || path.startsWith('/api/animal-credit-feedback/'))) {
      response.setHeader('Cache-Control', 'private, no-store');
      const account = required(request);
      const submit = /^\/api\/animals\/([1-9]\d*)\/credit-feedback$/.exec(path);
      if (path.startsWith('/api/animals/')) {
        if (!submit) throw fail('动物不存在', 404);
        if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const result = animalFeedback.submit(account, Number(submit[1]), await bodyJson(request));
        json(response, result.replayed ? 200 : 201, result); return true;
      }
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
      const read = /^\/api\/animal-credit-feedback\/([^/]+)$/.exec(path);
      if (!read) throw fail('反馈不存在', 404);
      json(response, 200, animalFeedback.get(account, read[1])); return true;
    }
    if (path === '/api/god-bureau') {
      response.setHeader('Cache-Control', 'private, no-store');
      required(request);
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
      json(response, 200, godBureau({ page: url.searchParams.get('page') ?? '1', search: url.searchParams.get('search') ?? '',
        level: url.searchParams.get('level') ?? 'all', sort: url.searchParams.get('sort') ?? 'tournaments' })); return true;
    }
    if (path === '/api/profile' || path.startsWith('/api/profile/')) {
      response.setHeader('Cache-Control', 'private, no-store');
      required(request);
      if (!['/api/profile', '/api/profile/stats', '/api/profile/gameplay-achievements'].includes(path)) throw fail('个人主页接口不存在', 404);
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        throw fail('请求方法不支持', 405);
      }
      const name = url.searchParams.get('name'), id = url.searchParams.get('id');
      if (!id && !name?.trim()) throw fail('请指定要查看的战网 ID', 400);
      const profile = id ? accounts.publicProfileById(id) : accounts.publicProfile(name);
      if (!profile) throw fail('该战网 ID 尚未建立个人主页', 404);
      if (path === '/api/profile/gameplay-achievements') {
        json(response, 200, accounts.gameplayAchievementPage(profile, { page: url.searchParams.get('page') ?? '1' }));
      } else if (path === '/api/profile/stats') json(response, 200, profile.privacy?.hideStats
        ? { hidden: true } : (() => { const profileStats = stats(profile, { includeAnimals: false }); return { summary: profileStats.summary, ...(profileStats.roleSummaries ? { roleSummaries: profileStats.roleSummaries } : {}) }; })());
      else json(response, 200, { account: url.searchParams.get('achievementView') === 'summary' ? accounts.achievementSummary(profile) : profile });
      return true;
    }
    if (path === '/api/skins/appearances' && skins) {
      required(request);
      response.setHeader('Cache-Control', 'private, no-store');
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
      json(response, 200, skins.appearances(url.searchParams.getAll('name'), url.searchParams.getAll('accountId'))); return true;
    }
    if (path === '/api/account' || path.startsWith('/api/account/')) {
      if (path === '/api/account/gameplay-achievements') response.setHeader('Cache-Control', 'private, no-store');
      const account = required(request);
      if (['/api/account/skins/codes', '/api/account/skins/distributions'].includes(path) && skinCodes) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (path.endsWith('/distributions')) {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          if (url.searchParams.has('expectedAccountId') && url.searchParams.get('expectedAccountId') !== account.id) throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
          const options = Object.fromEntries(['page', 'pageSize', 'search', 'skinId', 'status', 'sort', 'order']
            .filter(key => url.searchParams.has(key)).map(key => [key, url.searchParams.get(key)]));
          json(response, 200, skinCodes.distributions(account, options)); return true;
        }
        if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const payload = await bodyJson(request);
        if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
        const result = skinCodes.createCode(account, payload);
        json(response, result.replayed ? 200 : 201, result); return true;
      }
      if (path === '/api/account/skins' && skins) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method === 'GET') { json(response, 200, skins.snapshot(account.id)); return true; }
        if (request.method !== 'PUT') { response.setHeader('Allow', 'GET, PUT'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        json(response, 200, skins.select(account.id, await bodyJson(request))); return true;
      }
      if (path === '/api/account/visit') {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method !== 'POST') throw fail('请求方法不支持', 405);
        checkOrigin(request);
        const payload = await bodyJson(request);
        if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) throw fail('登录账户已变更', 409, 'ACCOUNT_CHANGED');
        accounts.recordPageVisit(account.id, payload?.page);
        json(response, 200, { ok: true }); return true;
      }
      if (['/api/account/analytics', '/api/account/analytics/animals', '/api/account/analytics/members'].includes(path)) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
        if (url.searchParams.has('expectedAccountId') && url.searchParams.get('expectedAccountId') !== account.id) {
          throw fail('登录账户已变更，请返回自己的个人主页后查看', 409, 'ACCOUNT_CHANGED');
        }
        if (!gardenAnalytics) throw fail('全园大数据尚未开放', 404, 'GARDEN_ANALYTICS_DISABLED');
        const options = Object.fromEntries(['page', 'pageSize', 'filter', 'identity', 'sort', 'direction', 'q'].filter(key => url.searchParams.has(key)).map(key => [key, url.searchParams.get(key)]));
        const data = path.endsWith('/members') ? gardenAnalytics.members(account, options)
          : path.endsWith('/animals') ? gardenAnalytics.animals(account, { days: url.searchParams.get('days') ?? '7' })
            : gardenAnalytics.statistics(account, { days: url.searchParams.get('days') ?? '7' });
        json(response, 200, data); return true;
      }
      if (path === '/api/account/rewards/redeem') {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const payload = await bodyJson(request);
        if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) {
          throw fail('登录账户已变更，请返回自己的个人主页后兑换', 409, 'ACCOUNT_CHANGED');
        }
        const reward = parseRewardCode(payload?.code);
        if (reward.kind === 'invite') {
          const redeemed = await accounts.redeemInvite(account.id, reward.code);
          gardenAnalytics?.reconcileHistory?.();
          json(response, 200, { kind: reward.kind, account: accountCapabilities(redeemed) });
        } else if (reward.kind === 'skin') {
          if (!skinCodes) throw fail('皮肤兑换功能尚未开放', 404);
          const result = skinCodes.redeemCode(account.id, { code: reward.code });
          json(response, 200, { kind: reward.kind, ...result });
        } else {
          if (!refreshCoins) throw fail('刷新币功能尚未开放', 404, 'REFRESH_COINS_DISABLED');
          const result = refreshCoins.redeemCode(account.id, { code: reward.code });
          json(response, 200, { kind: reward.kind, ...result, wallet: refreshCoins.wallet(account.id) });
        }
        return true;
      }
      if (path === '/api/account/refresh-coins' || path.startsWith('/api/account/refresh-coins/')) {
        if (!refreshCoins) throw fail('刷新币功能尚未开放', 404, 'REFRESH_COINS_DISABLED');
        response.setHeader('Cache-Control', 'private, no-store');
        if (path === '/api/account/refresh-coins') {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          json(response, 200, { wallet: refreshCoins.wallet(account.id) }); return true;
        }
        if (path === '/api/account/refresh-coins/ledger') {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          json(response, 200, refreshCoins.ledgerPage(account.id, {
            page: url.searchParams.get('page') ?? '1', filter: url.searchParams.get('filter') ?? 'all',
          })); return true;
        }
        if (path === '/api/account/refresh-coins/distributions') {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          if (url.searchParams.has('expectedAccountId') && url.searchParams.get('expectedAccountId') !== account.id) {
            throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
          }
          json(response, 200, refreshCoins.distributionPage(account, {
            search: url.searchParams.get('search') ?? '', mode: url.searchParams.get('mode') ?? 'all',
            status: url.searchParams.get('status') ?? 'all', page: url.searchParams.get('page') ?? '1',
            pageSize: url.searchParams.get('pageSize') ?? '10',
          })); return true;
        }
        if (path === '/api/account/refresh-coins/statistics') {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          if (url.searchParams.has('expectedAccountId') && url.searchParams.get('expectedAccountId') !== account.id) {
            throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
          }
          json(response, 200, refreshCoins.statistics(account, { days: url.searchParams.get('days') ?? undefined })); return true;
        }
        if (path === '/api/account/refresh-coins/check-in') {
          if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
          checkOrigin(request);
          const result = refreshCoins.checkIn(account.id);
          json(response, 200, { ...result, wallet: refreshCoins.wallet(account.id) }); return true;
        }
        if (path === '/api/account/refresh-coins/grants') {
          if (request.method === 'GET') { json(response, 200, refreshCoins.listGrants(account)); return true; }
          if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); throw fail('请求方法不支持', 405); }
          checkOrigin(request);
          const payload = await bodyJson(request);
          if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) {
            throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
          }
          const result = refreshCoins.grantAll(account, payload);
          json(response, result.replayed ? 200 : 201, result); return true;
        }
        if (path === '/api/account/refresh-coins/codes') {
          if (request.method === 'GET') { json(response, 200, refreshCoins.listCodes(account)); return true; }
          if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); throw fail('请求方法不支持', 405); }
          checkOrigin(request);
          const payload = await bodyJson(request);
          if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) {
            throw fail('登录账户已变更，请返回自己的个人主页后发放', 409, 'ACCOUNT_CHANGED');
          }
          const result = refreshCoins.createCode(account, payload);
          json(response, result.replayed ? 200 : 201, result); return true;
        }
        if (path === '/api/account/refresh-coins/redeem') {
          if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
          checkOrigin(request);
          const payload = await bodyJson(request);
          if (payload?.expectedAccountId !== undefined && payload.expectedAccountId !== account.id) {
            throw fail('登录账户已变更，请返回自己的个人主页后领取', 409, 'ACCOUNT_CHANGED');
          }
          const result = refreshCoins.redeemCode(account.id, payload);
          json(response, 200, { ...result, wallet: refreshCoins.wallet(account.id) }); return true;
        }
        throw fail('刷新币接口不存在', 404);
      }
      const applicationRoute = /^\/api\/account\/applications\/(sponsorship|management)\/([^/]+)(?:\/(claim|replies))?$/.exec(path);
      const legacyApplicationRoute = /^\/api\/account\/(sponsorships|management-applications)\/([^/]+)(?:\/(claim|replies))?$/.exec(path);
      if (applicationRoute || legacyApplicationRoute) {
        const match = applicationRoute || legacyApplicationRoute;
        const type = applicationRoute ? match[1] : match[1] === 'sponsorships' ? 'sponsorship' : 'management';
        const store = type === 'sponsorship' ? sponsorships : managementApplications;
        if (!store) throw fail('申请接口不存在', 404);
        response.setHeader('Cache-Control', 'private, no-store');
        const action = match[3];
        if (!action) {
          if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
          json(response, 200, store.get(account, match[2])); return true;
        }
        if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const payload = await bodyJson(request);
        const result = action === 'claim' ? store.claim(account, match[2]) : store.reply(account, match[2], payload);
        json(response, 200, result); return true;
      }
      if (path === '/api/account/management-applications' && managementApplications) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method === 'GET') { json(response, 200, managementApplications.latest(account)); return true; }
        if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const result = managementApplications.submit(account, await bodyJson(request));
        json(response, result.created ? 201 : 200, result); return true;
      }
      if (path === '/api/account/sponsorships' && sponsorships) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method === 'GET') { json(response, 200, sponsorships.latest(account)); return true; }
        if (request.method !== 'POST') throw fail('请求方法不支持', 405);
        checkOrigin(request);
        const result = sponsorships.submit(account, await bodyJson(request));
        json(response, result.created ? 201 : 200, result); return true;
      }
      if (path.startsWith('/api/account/notifications') && notifications) {
        response.setHeader('Cache-Control', 'private, no-store');
        if (path === '/api/account/notifications/summary' && request.method === 'GET') {
          json(response, 200, { ...notifications.summary(account.id), canPublish: notifications.canPublish(account.id) }); return true;
        }
        if (path === '/api/account/notifications/recipients') {
          if (request.method !== 'GET') throw fail('请求方法不支持', 405);
          json(response, 200, notifications.searchRecipients(account, url.searchParams.get('q'))); return true;
        }
        if (path === '/api/account/notifications' && request.method === 'GET') {
          const numeric = key => url.searchParams.has(key) ? Number(url.searchParams.get(key)) : undefined;
          json(response, 200, notifications.list(account.id, {
            before: numeric('before'), limit: numeric('limit'), status: url.searchParams.get('status') ?? 'all',
          })); return true;
        }
        if (!['/api/account/notifications/read', '/api/account/notifications/system'].includes(path)) throw fail('通知接口不存在', 404);
        if (request.method !== 'POST') throw fail('请求方法不支持', 405);
        checkOrigin(request);
        const payload = await bodyJson(request);
        const result = path.endsWith('/read') ? notifications.markRead(account.id, payload) : notifications.publish(account, payload);
        json(response, 200, result); return true;
      }
      if (path === '/api/account' && request.method === 'GET') {
        response.setHeader('Cache-Control', 'private, no-store');
        const profile = account;
        json(response, 200, { account: url.searchParams.get('achievementView') === 'summary' ? accounts.achievementSummary(profile) : profile,
          invites: accounts.listInvites(account.id) }); return true;
      }
      if (path === '/api/account/divine-office') {
        response.setHeader('Cache-Control', 'private, no-store');
        if (!account.canJudge) throw fail('取得裁判认证后才可设置神职状态', 403);
        if (request.method === 'GET') {
          json(response, 200, { divineOffice: accounts.profile(account.id).divineOffice }); return true;
        }
        if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const payload = await bodyJson(request);
        if (payload?.accountName !== undefined && payload.accountName !== account.name) throw fail('账户已切换，请刷新后设置', 409);
        json(response, 200, { divineOffice: accounts.updateDivineOffice(account.id, {status:payload?.status,weekly:payload?.weekly}) }); return true;
      }
      if (path === '/api/account/gameplay-achievements') {
        if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); throw fail('请求方法不支持', 405); }
        json(response, 200, accounts.gameplayAchievementPage(accounts.profile(account.id), { page: url.searchParams.get('page') ?? '1' })); return true;
      }
      if (path === '/api/account/invites' && request.method === 'GET') { json(response, 200, { invites: accounts.listInvites(account.id, { scope: url.searchParams.get('scope') ?? 'mine' }) }); return true; }
      if (path === '/api/account/achievements' && request.method === 'GET') {
        response.setHeader('Cache-Control', 'private, max-age=60');
        json(response, 200, accounts.achievementStats()); return true;
      }
      if (path === '/api/account/achievements/visibility') {
        response.setHeader('Cache-Control', 'private, no-store');
        if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw fail('请求方法不支持', 405); }
        checkOrigin(request);
        const payload = await bodyJson(request);
        const result = accountCapabilities(accounts.setAchievementVisibility(account.id, payload?.achievementId, payload?.hidden));
        json(response, 200, { account: url.searchParams.get('achievementView') === 'summary' ? accounts.achievementSummary(result) : result }); return true;
      }
      if (path === '/api/account/stats' && request.method === 'GET') {
        const view = url.searchParams.get('view') ?? 'history';
        if (!['summary', 'history'].includes(view)) throw fail('赛事视图参数无效', 400);
        if (view === 'summary') {
          json(response, 200, stats(account, { includeAnimals: false, includeMatches: false })); return true;
        }
        const rawPage = url.searchParams.get('page') ?? '1';
        const page = Number(rawPage);
        if (!/^[1-9]\d*$/.test(rawPage) || !Number.isSafeInteger(page)) throw fail('页码须为正整数', 400);
        const rawPageSize = url.searchParams.get('pageSize') ?? '5';
        if (!['5', '10', '15'].includes(rawPageSize)) throw fail('每页场数须为 5、10 或 15', 400);
        const pageSize = Number(rawPageSize);
        const score = url.searchParams.get('score') ?? 'scored';
        const role = url.searchParams.get('role') ?? 'all';
        if (!['scored', 'all'].includes(score) || !['all', 'player', 'god'].includes(role)) throw fail('赛事筛选参数无效', 400);
        json(response, 200, stats(account, { includeAnimals: false, page, pageSize, score, role })); return true;
      }
      if (path === '/api/account/animals' && request.method === 'GET') { json(response, 200, animals(account)); return true; }
      if (request.method !== 'POST') throw fail('请求方法不支持', 405);
      checkOrigin(request);
      const payload = await bodyJson(request);
      if (path === '/api/account/rename' || path === '/api/account/delete') {
        const release = limit(request, account.id);
        try {
          if (path.endsWith('/rename')) {
            const result = await accounts.renameAccount(account.id, payload);
            await afterLifecycle({ type: 'rename', account, result });
            setSession(request, response, result);
            json(response, 200, { account: result.account });
          } else {
            const result = await accounts.deleteAccount(account.id, payload);
            await afterLifecycle({ type: 'delete', account, result });
            response.setHeader('Set-Cookie', [ACCOUNT_COOKIE, 'zoo_discussion_token', 'zoo_display_name', 'zoo_display_role'].map(name => `${name}=; Max-Age=0; Path=/; SameSite=Lax${name === ACCOUNT_COOKIE ? '; HttpOnly' : ''}`));
            json(response, 200, { deleted: true });
          }
        } finally { release(); }
      } else if (path === '/api/account/password') {
        const release = limit(request, account.name);
        try { const result = await accounts.changePassword(account.id, payload); setSession(request, response, result); json(response, 200, { account: result.account }); } finally { release(); }
      } else if (path === '/api/account/privacy') {
        response.setHeader('Cache-Control', 'private, no-store');
        json(response, 200, { account: accountCapabilities(accounts.updatePrivacy(account.id, payload)) });
      } else if (path === '/api/account/redeem') {
        const redeemed = await accounts.redeemInvite(account.id, payload.inviteCode);
        gardenAnalytics?.reconcileHistory?.();
        json(response, 200, { account: accountCapabilities(redeemed) });
      }
      else if (path === '/api/account/invites') { json(response, 201, { invite: accounts.createInvite(account.id, payload) }); }
      else {
        const revoke = /^\/api\/account\/invites\/([^/]+)\/revoke$/.exec(path);
        if (!revoke) throw fail('账户接口不存在', 404);
        accounts.revokeInvite(account.id, revoke[1]); json(response, 200, { ok: true });
      }
      return true;
    }
    if (!request.account) {
      if (path.startsWith('/api/') || !['GET', 'HEAD'].includes(request.method) || !(path.startsWith('/p/') || /\.(?:html)?$/i.test(path) || !/\.[^/]+$/.test(path))) json(response, 401, { error: '请先验证账户', code: 'ACCOUNT_REQUIRED' });
      else { response.writeHead(303, { Location: `/auth?returnTo=${encodeURIComponent(safeReturn(request.url))}`, 'Cache-Control': 'no-store' }); response.end(); }
      return true;
    }
    if (MUTATIONS.has(request.method) && path.startsWith('/api/')) checkOrigin(request, false);
    verifyActor(request, url);
    return false;
  }
  return { authenticate, handle, live: request => {
    if (!enabled) return true;
    const account = accounts.authenticate(request.accountToken);
    if (!account) return false;
    if (!request.actorToken) return true;
    try {
      const actor = engine.session(request.actorToken);
      return (!actor.accountId || actor.accountId === account.id) && actor.name.normalize('NFC') === account.name.normalize('NFC') && (actor.role !== 'judge' || account.canJudge);
    } catch { return false; }
  } };
}
