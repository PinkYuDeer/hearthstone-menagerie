(() => {
  'use strict';
  // Install before page clients run. Verification code and assets stay lazy.
  if (typeof fetch === 'function' && typeof Request === 'function' && !fetch.zooOracleGateAdapter) {
    const rawFetch = fetch.bind(globalThis);
    let oracleLoading;
    function oracleResource(tag, id, url) {
      return new Promise((resolve, reject) => {
        const existing = document.getElementById(id);
        if (existing?.dataset.oracleReady === 'true') { resolve(); return; }
        const node = document.createElement(tag); node.id = id;
        if (tag === 'link') { node.rel = 'stylesheet'; node.href = url; }
        else { node.src = url; node.async = true; }
        let timer;
        const finish = error => { clearTimeout(timer); node.onload = node.onerror = null; if (error) { node.remove(); reject(error); } else { node.dataset.oracleReady = 'true'; resolve(); } };
        node.onload = () => finish();
        node.onerror = () => finish(new Error('神谕之门暂时无法开启，请稍后重试。'));
        timer = setTimeout(() => finish(new Error('神谕之门响应超时，请稍后重试。')), 15000);
        document.head.append(node);
      });
    }
    function loadOracle() {
      if (!oracleLoading) oracleLoading = Promise.all([
        oracleResource('link', 'zoo-oracle-gate-style', '/css/oracle-gate.css'),
        oracleResource('script', 'zoo-oracle-gate-script', '/js/oracle-gate.js'),
      ]).then(() => {
        if (typeof globalThis.ZooOracleGate?.handleResponse !== 'function') throw new Error('神谕之门暂时无法开启，请稍后重试。');
        return globalThis.ZooOracleGate;
      }).catch(error => { oracleLoading = null; throw error; });
      return oracleLoading;
    }
    const adapter = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/oracle-gate/')) return rawFetch(input, init);
      const request = new Request(input instanceof Request ? input : url.href, init), original = request.clone();
      const response = await rawFetch(request);
      if (response.status !== 428 || original.headers.has('X-Oracle-Pass')) return response;
      const data = await response.clone().json().catch(() => null);
      if (data?.code !== 'ORACLE_REQUIRED') return response;
      return (await loadOracle()).handleResponse(response, original, rawFetch);
    };
    adapter.zooOracleGateAdapter = true; adapter.zooOracleRawFetch = rawFetch;
    globalThis.fetch = adapter;
  }
  const icons = {
    catalog: '<path d="M12 5.5v15M3 4.5h4a7 7 0 0 1 5 2 7 7 0 0 1 5-2h4v14h-4a7 7 0 0 0-5 2 7 7 0 0 0-5-2H3z"/>',
    arena: '<path d="M7 7h10a4 4 0 0 1 4 3.4l1 6a2.5 2.5 0 0 1-4.4 2l-2.1-2.4h-7L6.4 18.4a2.5 2.5 0 0 1-4.4-2l1-6A4 4 0 0 1 7 7Z"/><path d="M7 10v4M5 12h4M16 11h.01M19 13h.01"/>',
    discussions: '<path d="M21 15a3 3 0 0 1-3 3H7l-4 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z"/><path d="M7 8h10M7 12h7"/>',
    bureau: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5zM12 1v2M12 21v2M1 12h2M21 12h2"/>',
    profile: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2"/>',
    history: '<path d="M3 11a9 9 0 1 0 2.6-5.4L3 8M3 3v5h5M12 7v5l3 2"/>',
    role: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/>',
    switch: '<path d="M4 7h15l-3-3M20 17H5l3 3M19 7l-3 3M5 17l3-3"/>',
    logout: '<path d="M10 4H5v16h5M10 12h11M17 8l4 4-4 4"/>',
  };
  const icon = name => `<svg class="nav-link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icons[name]}</svg>`;
  document.querySelectorAll?.('nav[aria-label="赛事导航"], nav[aria-label="主要导航"]').forEach(nav => {
    let bureau = nav.querySelector('[data-nav-icon="bureau"]');
    if (!bureau) {
      bureau = document.createElement('a');
      bureau.dataset.navIcon = 'bureau';
      bureau.href = '/god-bureau';
      bureau.textContent = '神明调度局';
    }
    const next = nav.querySelector('[data-nav-icon="discussions"]') || nav.querySelector('.nav-identity');
    if (next) nav.insertBefore(bureau, next);
    else nav.append(bureau);
  });
  document.querySelectorAll?.('[data-nav-icon]').forEach(link => {
    if (!icons[link.dataset.navIcon] || link.dataset.navIconMounted) return;
    link.insertAdjacentHTML('afterbegin', icon(link.dataset.navIcon));
    link.dataset.navIconMounted = 'true';
  });
  const label = document.getElementById('remembered-identity-label') || document.getElementById('session-identity-label');
  if (!label) return;
  const identityForm = () => globalThis.ZooIdentityForm ?? import('/room-next/identity.js');
  const prepareIdentity = () => {
    void Promise.resolve(identityForm()).then(module => module.prepareIdentityForm()).catch(() => {});
  };
  function chooseIdentity() {
    if (document.querySelector('.arena-identity-dialog[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'arena-identity-dialog';
    dialog.className = 'arena-identity-dialog';
    dialog.setAttribute('aria-labelledby', 'arena-identity-heading');
    dialog.innerHTML = '<div class="identity-dialog-header"><div class="identity-dialog-title"><p class="identity-dialog-eyebrow">THE ZOO · YOUR IDENTITY</p><h2 id="arena-identity-heading">切换身份</h2><p class="identity-dialog-lede">每一局，都是新的身份。</p></div><button class="identity-dialog-close" type="button" aria-label="关闭身份选择">×</button></div><div class="identity-dialog-status" role="status" hidden></div><div class="identity-dialog-content"></div>';
    const body = dialog.querySelector('.identity-dialog-content'), status = dialog.querySelector('[role="status"]');
    const opener = document.activeElement;
    let timer;
    dialog.querySelector('.identity-dialog-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      clearTimeout(timer);
      dialog.remove();
      const target = opener?.closest('.nav-account-menu') ? document.getElementById(label.id) : opener;
      if (target?.isConnected) target.focus?.({ preventScroll: true });
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    const params = new URLSearchParams(location.search);
    const reference = location.pathname === '/arena' || location.pathname === '/' ? params.get('room') || params.get('r') || '' : '';
    async function load(retry = false) {
      status.replaceChildren();
      status.hidden = true;
      body.setAttribute('aria-busy', 'true');
      timer = setTimeout(() => {
        status.textContent = '正在载入身份选项…';
        status.hidden = false;
      }, 200);
      try {
        const module = await identityForm();
        if (dialog.open) await module.showIdentityForm(dialog, body, reference, retry);
        status.hidden = true;
        status.replaceChildren();
      } catch {
        if (!dialog.open) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '重试';
        button.addEventListener('click', () => void load(true), { once: true });
        status.replaceChildren('身份选项暂时无法载入。', button);
        status.hidden = false;
      } finally {
        clearTimeout(timer);
        body.removeAttribute('aria-busy');
      }
    }
    void load();
  }
  globalThis.ZooChooseIdentity = chooseIdentity;
  addEventListener('zoo:choose-identity', chooseIdentity);
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname !== '/arena' || url.searchParams.get('identity') !== 'choose') return;
    event.preventDefault();
    chooseIdentity();
  });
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
  addEventListener('zoo:identity-saved', update);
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
  function loadDivineOffice(account) {
    if (!account.canJudge || account.divineOffice?.configuredAt) return;
    if (globalThis.ZooDivineOffice) { globalThis.ZooDivineOffice.consider(account); return; }
    let script = document.getElementById('zoo-divine-office-script');
    const consider = () => globalThis.ZooDivineOffice?.consider(account);
    if (script) { script.addEventListener('load', consider, { once: true }); return; }
    script = document.createElement('script');
    script.id = 'zoo-divine-office-script';
    script.src = '/js/divine-office.js';
    script.defer = true;
    script.addEventListener('load', consider, { once: true });
    document.head.append(script);
  }
  const profilePage = location.pathname === '/profile' || location.pathname === '/profile.html' || location.pathname.startsWith('/p/') || location.pathname.startsWith('/u/');
  globalThis.ZooAccountResponse = fetch('/api/auth/me' + (profilePage ? '?achievementView=summary' : ''), { credentials: 'same-origin' }).then(response => {
    if (!response.ok) throw new Error('无法读取账户');
    return response.json();
  });
  globalThis.ZooAccountReady = globalThis.ZooAccountResponse.then(({ account, enabled }) => {
    if (!enabled || !account) return null;
    globalThis.ZooAccount = { account };
    loadNotifications(account);
    loadDivineOffice(account);
    const wrapper = label.closest('.nav-identity');
    if (!wrapper) return account;
    if (document.getElementById('homepage-loader')) {
      const warm = () => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(prepareIdentity);
        else setTimeout(prepareIdentity, 0);
      };
      if (document.readyState === 'complete') warm();
      else window.addEventListener('load', warm, { once: true });
    }
    const trigger = label.tagName === 'BUTTON' ? label : document.createElement('button');
    if (trigger !== label) {
      trigger.type = 'button';
      trigger.className = label.className;
      trigger.id = label.id;
      if (label.dataset.identityPage !== undefined) trigger.dataset.identityPage = label.dataset.identityPage;
      const focused = document.activeElement === label;
      label.replaceWith(trigger);
      if (focused) trigger.focus({ preventScroll: true });
    }
    const menu = document.createElement('div');
    menu.id = 'nav-account-menu';
    menu.className = 'nav-account-menu';
    menu.setAttribute('role', 'navigation');
    menu.setAttribute('aria-label', '账户菜单');
    menu.innerHTML = `<a data-account-profile href="/profile">${icon('profile')}<span class="nav-menu-label">个人主页</span></a><a id="personal-history-link" data-account-history href="/matches">${icon('history')}<span class="nav-menu-label">历史对局</span></a><button type="button" data-account-role>${icon('role')}<span class="nav-menu-label">切换身份</span></button><a data-account-switch>${icon('switch')}<span class="nav-menu-label">切换账户</span></a><button type="button" data-account-logout>${icon('logout')}<span class="nav-menu-label">退出登录</span></button>`;
    wrapper.append(menu);
    trigger.setAttribute('aria-controls', menu.id);
    let menuOpen = false;
    let hoverOnly = false;
    function setOpen(open) {
      if (open && !menuOpen) prepareIdentity();
      menuOpen = open;
      if (!open) hoverOnly = false;
      wrapper.classList.toggle('is-open', open);
      trigger.setAttribute('aria-expanded', String(open));
      menu.inert = !open;
    }
    setOpen(false);
    const ownProfileUrl = () => { const owner = globalThis.ZooAccount?.account || account; return owner.id ? '/u/' + encodeURIComponent(owner.id) : '/p/' + encodeURIComponent(owner.name); };
    function ownProfilePage() {
      const activeAccount = globalThis.ZooAccount?.account || account;
      if (location.pathname.startsWith('/u/')) { try { return Boolean(activeAccount.id) && decodeURIComponent(location.pathname.slice(3)).trim() === activeAccount.id; } catch { return false; } }
      if (['/profile', '/profile.html'].includes(location.pathname) && new URLSearchParams(location.search).has('id')) return new URLSearchParams(location.search).get('id') === activeAccount.id;
      let profileName;
      if (location.pathname.startsWith('/p/')) {
        try { profileName = decodeURIComponent(location.pathname.slice(3)).trim(); } catch {}
      } else if (['/profile', '/profile.html'].includes(location.pathname)) {
        profileName = (location.search ? new URLSearchParams(location.search).get('name') ?? activeAccount.name : activeAccount.name).trim();
      }
      return profileName?.normalize('NFC') === activeAccount.name.normalize('NFC');
    }
    function accountReturnUrl() {
      return (ownProfilePage() ? '/profile' : location.pathname + location.search) + location.hash;
    }
    function refresh() {
      const activeAccount = globalThis.ZooAccount?.account || account;
      trigger.textContent = activeAccount.name;
      trigger.title = '打开或关闭账户菜单';
      trigger.setAttribute('aria-label', `${activeAccount.name}，账户菜单`);
      const profileLink = menu.querySelector('[data-account-profile]');
      profileLink.href = ownProfileUrl();
      if (ownProfilePage()) profileLink.setAttribute('aria-current', 'page');
      else profileLink.removeAttribute('aria-current');
      const historyLink = menu.querySelector('[data-account-history]');
      if (['/matches', '/matches.html'].includes(location.pathname)) historyLink.setAttribute('aria-current', 'page');
      else historyLink.removeAttribute('aria-current');
      const identityPage = trigger.dataset.identityPage === undefined
        ? location.pathname === '/arena' && new URLSearchParams(location.search).get('identity') === 'choose'
        : trigger.dataset.identityPage === 'true';
      const roleButton = menu.querySelector('[data-account-role]');
      if (identityPage) roleButton.setAttribute('aria-current', 'page');
      else roleButton.removeAttribute('aria-current');
      const destination = accountReturnUrl();
      menu.querySelector('[data-account-switch]').href = `/auth?switch=1&returnTo=${encodeURIComponent(destination)}`;
      loadDivineOffice(activeAccount);
    }
    // No polling or resource tracking. Record navigation and restored visible
    // pages; the server canonicalizes keys and deduplicates hourly per page/day.
    let lastFootprint = '', lastFootprintAt = 0;
    function recordFootprint() {
      const activeAccount = globalThis.ZooAccount?.account || account;
      if (document.hidden || !activeAccount?.id) return;
      const page = location.pathname + location.search + location.hash;
      const key = activeAccount.id + ':' + page, now = Date.now();
      if (key === lastFootprint && now - lastFootprintAt < 300000) return;
      lastFootprint = key; lastFootprintAt = now;
      void fetch('/api/account/visit', { method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body:JSON.stringify({page,expectedAccountId:activeAccount.id}) }).catch(() => {});
    }
    addEventListener('hashchange', recordFootprint);
    addEventListener('pageshow', recordFootprint);
    document.addEventListener('visibilitychange', recordFootprint);
    recordFootprint();
    globalThis.ZooAccountNavigation = { refresh };
    refresh();
    wrapper.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || menuOpen) return;
      hoverOnly = true;
      setOpen(true);
    });
    wrapper.addEventListener('pointerleave', event => {
      if (event.pointerType === 'mouse' && hoverOnly && !menu.contains(document.activeElement)) setOpen(false);
    });
    trigger.addEventListener('click', event => {
      event.stopImmediatePropagation();
      setOpen(hoverOnly || !menuOpen);
      hoverOnly = false;
    }, true);
    trigger.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        hoverOnly = false;
        setOpen(true);
        menu.querySelector('[data-account-profile]').focus();
      }
    });
    wrapper.addEventListener('focusout', event => { if (!wrapper.contains(event.relatedTarget)) setOpen(false); });
    menu.addEventListener('click', event => { if (event.target.closest('a, button')) setOpen(false); });
    document.addEventListener('pointerdown', event => { if (!wrapper.contains(event.target)) setOpen(false); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menuOpen) return;
      event.preventDefault(); trigger.focus({ preventScroll: true }); setOpen(false);
    });
    menu.querySelector('[data-account-role]').addEventListener('click', () => {
      chooseIdentity();
    });
    menu.querySelector('[data-account-logout]').addEventListener('click', async event => {
      const button = event.currentTarget; button.disabled = true;
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (!response.ok) throw new Error('退出失败，请重试');
        sessionStorage.removeItem('zoo_tab_identity');
        location.assign(`/auth?returnTo=${encodeURIComponent(accountReturnUrl())}`);
      } catch { button.disabled = false; button.querySelector('.nav-menu-label').textContent = '退出失败，重试'; }
    });
    return account;
  }).catch(() => null);
})();
