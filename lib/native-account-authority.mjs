// The isolated collector website can use the real website's account authority
// without copying account databases or retaining the submitted password.
export function createNativeAccountAuthority(origin, { fetch: request = globalThis.fetch } = {}) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password
      || (base.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) throw new Error('Invalid native account authority origin');
  const unavailable = () => Object.assign(new Error('网站账号服务未连接，请启动网站或稍后重试'), { status: 503, statusCode: 503, code: 'account_authority_unavailable' });
  const invalid = () => Object.assign(new Error('战网 ID 或网站密码不正确'), { status: 401, statusCode: 401, code: 'account_login_invalid' });
  async function call(path, options) {
    let response;
    try { response = await request(new URL(path, base), { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) }); }
    catch { throw unavailable(); }
    if (response.status >= 500) { await response.body?.cancel(); throw unavailable(); }
    return response;
  }
  function identity(account) {
    return account && typeof account.id === 'string' && account.id.trim() && account.id.length <= 160
      && typeof account.name === 'string' && account.name.trim() && account.name.length <= 160 && !/[\x00-\x1f]/.test(account.id + account.name)
      ? { id: account.id, name: account.name } : null;
  }
  return {
    async login({ name, password }) {
      const response = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }) });
      if (response.status === 429) { await response.body?.cancel(); throw Object.assign(new Error('登录尝试过多，请稍后重试'), { status: 429, statusCode: 429, code: 'account_login_rate_limit' }); }
      if (!response.ok) { await response.body?.cancel(); throw invalid(); }
      let body; try { body = await response.json(); } catch { throw unavailable(); }
      const cookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''];
      const cookie = cookies.find(value => /^zoo_account=/.test(value));
      const encoded = /^zoo_account=([^;]+)/.exec(cookie ?? '')?.[1];
      let token; try { token = encoded ? decodeURIComponent(encoded) : null; } catch { throw unavailable(); }
      const account = identity(body.account);
      if (!account || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw unavailable();
      const seconds = Number(/(?:^|;)\s*Max-Age=(\d+)/i.exec(cookie ?? '')?.[1] ?? 2592000);
      return { account, token, expiresAt: new Date(Date.now() + Math.min(seconds, 2592000) * 1000).toISOString() };
    },
    async authenticate(proof) {
      if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return null;
      const response = await call('/api/auth/me', { method: 'GET', headers: { cookie: 'zoo_account=' + encodeURIComponent(proof) } });
      if (response.status === 401 || response.status === 403) { await response.body?.cancel(); return null; }
      if (!response.ok) { await response.body?.cancel(); throw unavailable(); }
      try { return identity((await response.json()).account); } catch { throw unavailable(); }
    },
    async logout(proof) {
      if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return;
      const response = await call('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'zoo_account=' + encodeURIComponent(proof) }, body: '{}' });
      await response.body?.cancel();
    },
  };
}
