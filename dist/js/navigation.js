(() => {
  'use strict';
  const label = document.getElementById('remembered-identity-label') || document.getElementById('session-identity-label');
  if (!label) return;
  function read(name) {
    const cookie = document.cookie.split('; ').find(value => value.startsWith(name + '='));
    try { return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : ''; }
    catch { return ''; }
  }
  function update() {
    if (globalThis.ZooAccountNavigation) { globalThis.ZooAccountNavigation.refresh(); return; }
    const name = read('zoo_display_name').trim(), role = read('zoo_display_role');
    const valid = name && [...name].length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name) && ['player', 'judge'].includes(role);
    label.textContent = valid ? `${name} · ${role === 'judge' ? '裁判' : '选手'}` : '尚未选择身份';
    label.title = valid ? '点击切换身份' : '点击选择身份';
    label.setAttribute('aria-label', `${label.textContent}，${label.title}`);
  }
  if (label.id !== 'session-identity-label') update();
  addEventListener('pageshow', update);
  addEventListener('hashchange', update);
  if (typeof fetch !== 'function') return;
  function loadNotifications(account) {
    if (!account || document.getElementById('zoo-notifications-script')) return;
    const script = document.createElement('script');
    script.id = 'zoo-notifications-script';
    script.src = '/js/notifications.js';
    script.defer = true;
    document.head.append(script);
  }
  globalThis.ZooAccountReady = fetch('/api/auth/me', { credentials: 'same-origin' }).then(response => response.json()).then(({ account, enabled }) => {
    if (!enabled || !account) return null;
    globalThis.ZooAccount = { account };
    loadNotifications(account);
    const wrapper = label.closest('.nav-identity');
    if (!wrapper) return account;
    const menu = document.createElement('div');
    menu.className = 'nav-account-menu';
    menu.setAttribute('aria-label', '账户菜单');
    menu.innerHTML = '<a data-account-profile href="/profile">个人主页</a><button type="button" data-account-role>切换身份</button><a data-account-switch>切换账户</a><button type="button" data-account-logout>退出登录</button>';
    wrapper.append(menu);
    const ownProfileUrl = () => '/p/' + encodeURIComponent((globalThis.ZooAccount?.account || account).name);
    function accountReturnUrl() {
      const activeAccount = globalThis.ZooAccount?.account || account;
      let profileName;
      if (location.pathname.startsWith('/p/')) {
        try { profileName = decodeURIComponent(location.pathname.slice(3)).trim(); } catch {}
      } else if (['/profile', '/profile.html'].includes(location.pathname)) {
        profileName = (location.search ? new URLSearchParams(location.search).get('name') ?? activeAccount.name : activeAccount.name).trim();
      }
      const ownProfile = profileName?.normalize('NFC') === activeAccount.name.normalize('NFC');
      return (ownProfile ? '/profile' : location.pathname + location.search) + location.hash;
    }
    function refresh() {
      const activeAccount = globalThis.ZooAccount?.account || account;
      label.textContent = activeAccount.name;
      label.title = '点击进入个人主页，悬浮展开账户菜单';
      label.setAttribute('aria-label', `${activeAccount.name}，个人主页`);
      if (label.tagName === 'A') label.href = ownProfileUrl();
      menu.querySelector('[data-account-profile]').href = ownProfileUrl();
      const destination = accountReturnUrl();
      menu.querySelector('[data-account-switch]').href = `/auth?switch=1&returnTo=${encodeURIComponent(destination)}`;
    }
    globalThis.ZooAccountNavigation = { refresh };
    refresh();
    label.addEventListener('click', event => { event.preventDefault(); event.stopImmediatePropagation(); location.assign(ownProfileUrl()); }, true);
    menu.querySelector('[data-account-role]').addEventListener('click', () => {
      if (typeof globalThis.ZooChooseIdentity === 'function') globalThis.ZooChooseIdentity();
      else location.assign('/arena?identity=choose');
    });
    menu.querySelector('[data-account-logout]').addEventListener('click', async event => {
      const button = event.currentTarget; button.disabled = true;
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!response.ok) throw new Error('退出失败，请重试');
        sessionStorage.removeItem('zoo_tab_identity');
        location.assign(`/auth?returnTo=${encodeURIComponent(accountReturnUrl())}`);
      } catch { button.disabled = false; button.textContent = '退出失败，重试'; }
    });
    return account;
  }).catch(() => null);
})();
