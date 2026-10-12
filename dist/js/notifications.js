(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const bellIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M9.5 20h5"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  const date = value => { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(parsed) : ''; };
  function safeUrl(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
    try { const url = new URL(value, location.origin); return url.origin === location.origin && ['/', '/discussions', '/profile', '/arena', '/manual.html'].includes(url.pathname) ? url.pathname + url.search + url.hash : null; }
    catch { return null; }
  }
  async function start(account) {
    const identity = document.querySelector('.nav-identity');
    if (!account || !identity || document.getElementById('notification-bell')) return;
    const host = document.createElement('span');
    host.className = 'nav-notifications';
    host.innerHTML = `<button id="notification-bell" class="notification-bell" type="button" title="通知" aria-label="通知" aria-expanded="false" aria-controls="notification-panel">${bellIcon}<span class="notification-badge" hidden aria-hidden="true"></span></button>`;
    identity.before(host);
    const panel = document.createElement('section');
    panel.id = 'notification-panel'; panel.className = 'notification-panel'; panel.hidden = true;
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-label','通知'); panel.setAttribute('aria-modal','false');
    panel.innerHTML = `<header class="notification-heading"><div><span class="notification-eyebrow">动物园 · 消息</span><h2>通知 <span data-notification-total></span></h2></div><button class="notification-icon-button" type="button" data-notification-close title="关闭通知" aria-label="关闭通知">${closeIcon}</button></header><div class="notification-tools"><button type="button" data-notification-all>全部已读</button><button type="button" data-notification-refresh>刷新</button><button type="button" data-notification-compose hidden>发布通知</button></div><p class="notification-message" data-notification-message role="status" hidden></p><div class="notification-scroll"><div data-notification-list aria-busy="false"></div><button class="notification-more" type="button" data-notification-more hidden>加载更多</button><form class="notification-compose" data-notification-form hidden><h3>发布系统通知</h3><label>发送范围<select name="target"><option value="person">指定账户</option><option value="all">所有已加入账户</option></select></label><label data-recipient-field>收件人战网 ID<input name="recipientName" placeholder="例如：小鹿#5210" maxlength="24" required autocomplete="off"></label><label>标题<input name="title" maxlength="80" required placeholder="简要说明通知内容"></label><label>内容<textarea name="body" maxlength="2000" rows="4" required></textarea></label><div class="notification-compose-actions"><button type="button" data-notification-cancel>取消</button><button class="notification-primary" type="submit">发送通知</button></div></form></div>`;
    document.body.append(panel);
    const $ = selector => panel.querySelector(selector);
    const bell = host.querySelector('button'), badge = host.querySelector('.notification-badge');
    const list = $('[data-notification-list]'), more = $('[data-notification-more]'), form = $('[data-notification-form]');
    let unread = 0, items = [], cursor = null, hasMore = false, loading = false, summaryLoading = false, stopped = false, canPublish = false, readGeneration = 0, allReadGeneration = 0;
    const readIds = new Set();
    async function api(path, body) {
      const response = await fetch('/api/account/notifications' + path,{credentials:'same-origin',cache:'no-store',...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { stopped = true; clearInterval(timer); close(); host.remove(); throw new Error('请重新登录。'); }
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : '通知暂时无法加载，请稍后重试。');
      return data;
    }
    function message(text = '', success = false) { const node = $('[data-notification-message]'); node.textContent = text; node.hidden = !text; node.dataset.kind = success ? 'success' : 'error'; }
    function updateCount(value) {
      unread = Math.max(0, Math.trunc(Number(value) || 0));
      badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : String(unread);
      bell.setAttribute('aria-label', unread ? `通知，${unread} 条未读` : '通知，无未读');
      bell.title = unread ? `${unread} 条未读通知` : '通知';
      $('[data-notification-total]').textContent = unread ? `${unread} 条未读` : '';
      $('[data-notification-all]').disabled = !unread;
    }
    function render() {
      list.innerHTML = items.length ? items.map(item => {
        const url = safeUrl(item.url), kind = item.kind === 'system' ? '系统通知' : item.kind === 'moderation' ? '内容处理' : '议事厅';
        return `<article class="notification-item${item.readAt ? '' : ' is-unread'}" data-notification-id="${Number(item.id)}"><div class="notification-item-content">${url ? `<a class="notification-link" href="${escape(url)}" data-notification-open="${Number(item.id)}">` : '<div class="notification-text">'}<span class="notification-kind">${kind}</span><strong>${escape(item.title)}</strong><p>${escape(item.body)}</p><time datetime="${escape(item.createdAt)}">${escape(date(item.createdAt))}</time>${url ? '</a>' : '</div>'}</div>${!item.readAt ? `<button class="notification-read" type="button" data-notification-read="${Number(item.id)}" title="标为已读" aria-label="将 ${escape(item.title)} 标为已读"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></button>` : ''}</article>`;
      }).join('') : '<p class="notification-empty">暂时没有通知<br><span>议事厅回复与系统消息会出现在这里。</span></p>';
      more.hidden = !hasMore; more.disabled = loading;
    }
    function place() {
      if (panel.hidden) return;
      const viewportWidth = document.documentElement?.clientWidth || innerWidth;
      const box = bell.getBoundingClientRect(), width = Math.min(410, viewportWidth - 24);
      const top = Math.max(12, Math.min(box.bottom + 12, innerHeight - 190));
      panel.style.width = width + 'px'; panel.style.left = Math.max(12,Math.min(box.right - width,viewportWidth - width - 12)) + 'px';
      panel.style.top = top + 'px'; panel.style.maxHeight = Math.max(150, innerHeight - top - 16) + 'px';
    }
    function close(restoreFocus = false) { panel.hidden = true; bell.setAttribute('aria-expanded','false'); if (restoreFocus) bell.focus(); }
    async function load(append = false) {
      if (loading || stopped || (append && !hasMore)) return;
      const generation = readGeneration;
      loading = true; message(); list.setAttribute('aria-busy','true'); more.disabled = true; $('[data-notification-refresh]').disabled = true;
      if (!append && !items.length) list.innerHTML = '<p class="notification-empty">正在加载通知…</p>';
      try {
        const data = await api(`?limit=20${append && cursor ? '&before=' + encodeURIComponent(cursor) : ''}`);
        const incoming = (Array.isArray(data.items) ? data.items : []).map(item => ({...item,readAt:item.readAt || ((readIds.has(item.id) || allReadGeneration > generation) ? new Date().toISOString() : null)}));
        const seen = new Set(append ? items.map(item => item.id) : []);
        items = [...(append ? items : []),...incoming.filter(item => Number.isSafeInteger(item.id) && !seen.has(item.id))];
        hasMore = Boolean(data.hasMore); cursor = data.nextCursor; if (generation === readGeneration) updateCount(data.unreadCount); render();
      } catch (error) { if (!stopped) { message(error.message); if (!items.length) list.innerHTML = '<p class="notification-empty">通知暂时无法加载，请点击刷新重试。</p>'; } }
      finally { loading = false; list.setAttribute('aria-busy','false'); more.disabled = false; $('[data-notification-refresh]').disabled = false; }
    }
    async function summary() {
      if (summaryLoading || stopped || document.visibilityState === 'hidden') return;
      const generation = readGeneration;
      summaryLoading = true;
      try { const data = await api('/summary'); if (generation === readGeneration) updateCount(data.unreadCount); canPublish = Boolean(data.canPublish); $('[data-notification-compose]').hidden = !canPublish; if (!canPublish) form.hidden = true; }
      catch {} finally { summaryLoading = false; }
    }
    const pendingReads = new Set();
    async function markRead(ids, all = false) {
      const key = all ? 'all' : ids.join(',');
      if (pendingReads.has(key)) return false;
      pendingReads.add(key);
      try {
        const data = await api('/read', all ? {all:true} : {ids});
        readGeneration++;
        if (all) allReadGeneration = readGeneration;
        else ids.forEach(id => readIds.add(id));
        for (const item of items) if (all || ids.includes(item.id)) item.readAt ||= new Date().toISOString();
        updateCount(data.unreadCount); render(); return true;
      } catch (error) { if (!stopped) message(error.message); return false; }
      finally { pendingReads.delete(key); }
    }
    bell.addEventListener('click', () => { if (!panel.hidden) { close(); return; } panel.hidden = false; bell.setAttribute('aria-expanded','true'); place(); $('[data-notification-close]').focus(); load(); });
    $('[data-notification-close]').addEventListener('click', () => close(true));
    $('[data-notification-refresh]').addEventListener('click', () => load());
    more.addEventListener('click', () => load(true));
    $('[data-notification-all]').addEventListener('click', async event => { const button = event.currentTarget; button.disabled = true; await markRead([],true); if (!stopped) button.disabled = !unread; });
    list.addEventListener('click', async event => {
      const read = event.target.closest('[data-notification-read]');
      if (read) { read.disabled = true; await markRead([Number(read.dataset.notificationRead)]); if (read.isConnected) read.disabled = false; return; }
      const link = event.target.closest('[data-notification-open]');
      if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const item = items.find(value => value.id === Number(link.dataset.notificationOpen)), destination = item && safeUrl(item.url);
      if (!destination) return;
      if (!item.readAt) await markRead([item.id]);
      if (!stopped) { close(); location.assign(destination); }
    });
    $('[data-notification-compose]').addEventListener('click', () => { if (!canPublish) return; form.hidden = !form.hidden; if (!form.hidden) { form.elements.recipientName.focus(); form.scrollIntoView({block:'nearest'}); } });
    $('[data-notification-cancel]').addEventListener('click', () => { form.hidden = true; $('[data-notification-compose]').focus(); });
    form.elements.target.addEventListener('change', () => { const personal = form.elements.target.value !== 'all'; $('[data-recipient-field]').hidden = !personal; form.elements.recipientName.required = personal; form.elements.recipientName.disabled = !personal; });
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!canPublish) return;
      const personal = form.elements.target.value !== 'all', title = form.elements.title.value.trim(), body = form.elements.body.value.trim(), recipientName = form.elements.recipientName.value.trim();
      if (!title || !body || (personal && !recipientName)) { message('请填写标题、内容和收件人。'); return; }
      if (!personal && !confirm('这条系统通知将发送给所有已加入账户，确认发送？')) return;
      const button = form.querySelector('[type="submit"]'); button.disabled = true; message();
      try { const data = await api('/system',{title,body,...(personal ? {recipientName} : {})}); form.elements.title.value = ''; form.elements.body.value = ''; form.hidden = true; await load(); message(`已发送给 ${Number(data.sent) || 0} 个账户。`,true); }
      catch (error) { if (!stopped) message(error.message); } finally { button.disabled = false; }
    });
    document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !host.contains(event.target)) close(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); close(true); } });
    document.addEventListener('visibilitychange',summary);
    addEventListener('resize',place);
    addEventListener('scroll',event => { if (!panel.hidden && !panel.contains(event.target)) place(); },true);
    addEventListener('pageshow',summary);
    const timer = setInterval(summary,60000);
    await summary();
  }
  Promise.resolve(globalThis.ZooAccountReady).then(account => start(account || globalThis.ZooAccount?.account)).catch(() => {});
})();
