(() => {
  'use strict';
  try { document.documentElement.dataset.theme = localStorage.getItem('zoo_theme') === 'light' ? 'light' : 'dark'; } catch {}
  const $ = id => document.getElementById(id);
  const code = new URLSearchParams(location.search).get('code') || '';
  const message = (text, error = false) => { $('authorization-message').textContent = text; $('authorization-message').classList.toggle('error', error); };
  $('switch-account').href = '/auth?switch=1&returnTo=' + encodeURIComponent(location.pathname + location.search);
  let busy = false, expectedAccountId;
  async function initialize() {
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(code)) { message('授权链接无效，请返回伴侣重新发起网页登录。', true); return; }
    try {
      const response = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data.account) { location.replace('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search)); return; }
      $('account-name').textContent = data.account.name;
      expectedAccountId = data.account.id;
      $('authorize').disabled = false;
    } catch { message('暂时无法确认账号，请刷新页面重试。', true); }
  }
  $('authorize').addEventListener('click', async () => {
    if (busy) return;
    busy = true; $('authorize').disabled = true;
    message('正在通过神谕之门确认授权…');
    try {
      const response = await fetch('/api/v1/collector/authorizations/approve', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Companion-Account': expectedAccountId }, body: JSON.stringify({ userCode: code }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === 'native_authorization_account_changed') {
          await initialize();
          throw new Error('网站登录账号已变化，请确认上方账号，再次点击授权。');
        }
        const errors = {
          native_account_mismatch: '当前网站账号与伴侣中填写的账号不一致，请切换账户后重试。',
          native_authorization_used: '此请求已经授权，请返回伴侣继续。',
          native_authorization_rate_limit: '授权请求较多，请稍后重试。',
        };
        throw new Error(response.status === 410 ? '授权已过期，请返回伴侣重新发起。' : errors[data.code] || data.error || '授权未完成，请重试。');
      }
      if (data.status !== 'approved' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.authorizationId)) throw new Error('授权回应不完整，请返回伴侣重试。');
      $('authorize').hidden = true; $('switch-account').hidden = true;
      $('open-app').href = 'zoo-companion://authorization/?state=' + encodeURIComponent(data.authorizationId.toLowerCase());
      $('open-app').hidden = false;
      message('已授权。已打开的伴侣会自动连接，可直接切回伴侣；也可以点击下方按钮打开。');
      $('open-app').focus();
    } catch (error) { message(error.message || '连接暂时中断，请重试。', true); }
    finally { busy = false; $('authorize').disabled = false; }
  });
  initialize();
})();
