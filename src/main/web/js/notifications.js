(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const bellIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M9.5 20h5"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  const date = value => { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(parsed) : ''; };
  function safeUrl(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
    try { const url = new URL(value, location.origin); return url.origin === location.origin && ['/', '/discussions', '/profile', '/arena', '/manual.html', '/animal.html'].includes(url.pathname) ? url.pathname + url.search + url.hash : null; }
    catch { return null; }
  }
  function applicationOf(item) {
    const value = item?.application;
    return value && ['sponsorship','management'].includes(value.type) && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id || '') ? value : null;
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
    panel.innerHTML = `<header class="notification-heading"><div><span class="notification-eyebrow">动物园 · 消息</span><h2>通知 <span data-notification-total></span></h2></div><button class="notification-icon-button" type="button" data-notification-close title="关闭通知" aria-label="关闭通知">${closeIcon}</button></header><div class="notification-filters" role="group" aria-label="通知范围"><button type="button" data-notification-filter="unread" aria-pressed="true">未读通知</button><button type="button" data-notification-filter="all" aria-pressed="false">全部通知</button></div><div class="notification-tools"><button type="button" data-notification-all>全部已读</button><button type="button" data-notification-refresh>刷新</button><button type="button" data-notification-compose hidden>发布通知</button></div><p class="notification-message" data-notification-message role="status" hidden></p><div class="notification-scroll"><div data-notification-list aria-busy="false"></div><form class="notification-compose" data-notification-form hidden><h3>发布系统通知</h3><label>发送范围<select name="target"><option value="person">指定账户</option><option value="all">所有已加入账户</option></select></label><div class="notification-recipient-field" data-recipient-field><label for="notification-recipient-input">收件人</label><div class="notification-recipient-editor"><span class="notification-recipient-chips" data-recipient-chips></span><input id="notification-recipient-input" name="recipientName" placeholder="输入名字或战网 ID 搜索" maxlength="24" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="notification-recipient-results"></div><div id="notification-recipient-results" class="notification-recipient-results" data-recipient-results role="listbox" aria-label="匹配账户" hidden></div></div><label>标题<input name="title" maxlength="80" required placeholder="简要说明通知内容"></label><label>内容<textarea name="body" maxlength="2000" rows="4" required></textarea></label><div class="notification-compose-actions"><button type="button" data-notification-cancel>取消</button><button class="notification-primary" type="submit">发送通知</button></div></form></div><nav class="notification-pagination" data-notification-pagination aria-label="通知翻页" hidden><button type="button" data-notification-prev disabled>上一页</button><span data-notification-page>第 1 页</span><button type="button" data-notification-more disabled>下一页</button></nav>`;
    document.body.append(panel);
    const $ = selector => panel.querySelector(selector);
    const bell = host.querySelector('button'), badge = host.querySelector('.notification-badge');
    const list = $('[data-notification-list]'), more = $('[data-notification-more]'), form = $('[data-notification-form]');
    const pagination = $('[data-notification-pagination]'), previous = $('[data-notification-prev]');
    let unread = 0, items = [], cursor = null, hasMore = false, loading = false, summaryLoading = false, stopped = false, canPublish = false, readGeneration = 0, allReadGeneration = 0;
    let status = 'unread', pageCursors = [null], page = 0, listGeneration = 0;
    const readIds = new Set();
    const recipientInput = form.elements.recipientName, recipientChips = $('[data-recipient-chips]'), recipientResults = $('[data-recipient-results]');
    let recipients = [], suggestions = [], activeRecipient = -1, searchGeneration = 0, searchTimer = null, publishing = false;
    function clearSearch() {
      searchGeneration++; clearTimeout(searchTimer); suggestions = []; activeRecipient = -1;
      recipientResults.innerHTML = ''; recipientResults.hidden = true;
      recipientInput.setAttribute('aria-expanded','false'); recipientInput.removeAttribute('aria-activedescendant');
    }
    function renderRecipients() {
      recipientChips.innerHTML = recipients.map(name => `<span class="notification-recipient-chip"><span>${escape(name)}</span><button type="button" data-recipient-remove="${escape(name)}" aria-label="移除收件人 ${escape(name)}">${closeIcon}</button></span>`).join('');
    }
    function renderSuggestions() {
      recipientResults.hidden = false; recipientInput.setAttribute('aria-expanded','true');
      recipientResults.innerHTML = suggestions.length ? suggestions.map((name,index) => `<button type="button" role="option" id="notification-recipient-${index}" data-recipient-select="${index}" aria-selected="${index === activeRecipient}">${escape(name)}</button>`).join('') : '<p>没有找到匹配账户</p>';
      if (activeRecipient >= 0) recipientInput.setAttribute('aria-activedescendant',`notification-recipient-${activeRecipient}`);
      else recipientInput.removeAttribute('aria-activedescendant');
    }
    function addRecipient(name) {
      if (!name || recipients.includes(name)) return;
      if (recipients.length >= 100) { message('每次最多选择 100 位收件人。'); return; }
      recipients.push(name); recipientInput.value = ''; clearSearch(); renderRecipients(); recipientInput.focus();
    }
    async function searchRecipients() {
      clearSearch();
      const query = recipientInput.value.trim(), generation = searchGeneration;
      if (!query || !canPublish || form.hidden || form.elements.target.value === 'all') return;
      recipientResults.innerHTML = '<p>正在查找…</p>'; recipientResults.hidden = false; recipientInput.setAttribute('aria-expanded','true');
      try {
        const data = await api('/recipients?q=' + encodeURIComponent(query));
        if (generation !== searchGeneration || stopped || !canPublish || form.hidden) return;
        suggestions = (Array.isArray(data.recipients) ? data.recipients : []).map(item => item.name).filter(name => typeof name === 'string' && !recipients.includes(name));
        activeRecipient = -1; renderSuggestions();
      } catch (error) { if (generation === searchGeneration && !stopped) { recipientResults.innerHTML = `<p>${escape(error.message)}</p>`; recipientResults.hidden = false; } }
    }
    function queueRecipientSearch(event) {
      clearSearch(); if (event?.isComposing) return;
      searchTimer = setTimeout(searchRecipients,220);
    }
    recipientInput.addEventListener('input',queueRecipientSearch);
    recipientInput.addEventListener('compositionend',queueRecipientSearch);
    recipientInput.addEventListener('keydown',event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!suggestions.length) return; event.preventDefault();
        activeRecipient = activeRecipient < 0 ? (event.key === 'ArrowDown' ? 0 : suggestions.length - 1) : (activeRecipient + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length; renderSuggestions();
        document.getElementById(`notification-recipient-${activeRecipient}`)?.scrollIntoView({block:'nearest'});
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const exact = suggestions.find(name => name === recipientInput.value.trim());
        if (activeRecipient >= 0 || exact) addRecipient(exact || suggestions[activeRecipient]);
        else if (recipientInput.value.trim()) void searchRecipients();
      } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clearSearch(); }
      else if (event.key === 'Backspace' && !recipientInput.value && recipients.length) { recipients.pop(); renderRecipients(); }
    });
    recipientResults.addEventListener('click',event => { const option = event.target.closest('[data-recipient-select]'); if (option) addRecipient(suggestions[Number(option.dataset.recipientSelect)]); });
    recipientChips.addEventListener('click',event => { const remove = event.target.closest('[data-recipient-remove]'); if (remove) { recipients = recipients.filter(name => name !== remove.dataset.recipientRemove); renderRecipients(); recipientInput.focus(); if (recipientInput.value.trim()) void searchRecipients(); } });
    async function api(path, body, base = '/api/account/notifications') {
      const response = await fetch(base + path,{credentials:'same-origin',cache:'no-store',...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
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
      const visibleItems = status === 'unread' ? items.filter(item => !item.readAt) : items;
      list.innerHTML = visibleItems.length ? visibleItems.map(item => {
        const application = applicationOf(item), url = safeUrl(item.url);
        const kind = application ? application.type === 'sponsorship' ? '赞助意向' : '管理申请' : ['system','discussion_adopted','discussion_adoption_withdrawn'].includes(item.kind) ? '系统通知' : item.kind === 'animal_credit_feedback' ? '署名反馈' : item.kind === 'sponsorship' ? '赞助意向' : item.kind === 'management_application' ? '管理申请' : item.kind === 'moderation' ? '内容处理' : '议事厅';
        const action = canPublish && application?.canClaim ? `<div class="notification-application-actions"><button class="notification-primary" type="button" data-application-claim="${Number(item.id)}">处理此事</button></div>` : '';
        return `<article class="notification-item${item.readAt ? '' : ' is-unread'}" data-notification-id="${Number(item.id)}"><div class="notification-item-content">${url ? `<a class="notification-link" href="${escape(url)}" data-notification-open="${Number(item.id)}">` : '<div class="notification-text">'}<span class="notification-kind">${kind}</span><strong>${escape(item.title)}</strong><p>${escape(item.body)}</p><time datetime="${escape(item.createdAt)}">${escape(date(item.createdAt))}</time>${url ? '</a>' : '</div>'}${action}</div>${!item.readAt ? `<button class="notification-read" type="button" data-notification-read="${Number(item.id)}" title="标为已读" aria-label="将 ${escape(item.title)} 标为已读"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></button>` : ''}</article>`;
      }).join('') : `<p class="notification-empty">${status === 'unread' ? '暂无未读通知' : '暂时没有通知'}<br><span>${status === 'unread' ? '可切换到全部通知查看历史消息。' : '议事厅回复与系统消息会出现在这里。'}</span></p>`;
      pagination.hidden = !form.hidden || (!hasMore && page === 0);
      previous.disabled = loading || page === 0; more.disabled = loading || !hasMore;
      $('[data-notification-page]').textContent = `第 ${page + 1} 页`;
      $('[data-notification-filter="unread"]').setAttribute('aria-pressed',String(status === 'unread'));
      $('[data-notification-filter="all"]').setAttribute('aria-pressed',String(status === 'all'));
    }
    function place() {
      if (panel.hidden) return;
      const viewportWidth = document.documentElement?.clientWidth || innerWidth;
      const box = bell.getBoundingClientRect(), width = Math.min(410, viewportWidth - 24);
      const top = Math.max(12, Math.min(box.bottom + 12, innerHeight - 190));
      panel.style.width = width + 'px'; panel.style.left = Math.max(12,Math.min(box.right - width,viewportWidth - width - 12)) + 'px';
      panel.style.top = top + 'px'; panel.style.maxHeight = Math.max(150, innerHeight - top - 16) + 'px';
    }
    function close(restoreFocus = false) { clearSearch(); panel.hidden = true; bell.setAttribute('aria-expanded','false'); if (restoreFocus) bell.focus(); }
    function showComposer(visible) { clearSearch(); form.hidden = !visible; list.hidden = visible; pagination.hidden = visible || (!hasMore && page === 0); if (visible) { message(); $('.notification-scroll').scrollTop = 0; } }
    async function load(targetPage = 0) {
      if (stopped) return;
      const generation = readGeneration;
      const requestGeneration = ++listGeneration, requestStatus = status;
      const before = targetPage === 0 ? null : pageCursors[targetPage];
      loading = true; message(); list.setAttribute('aria-busy','true'); more.disabled = true; previous.disabled = true; $('[data-notification-refresh]').disabled = true;
      if (!items.length) list.innerHTML = '<p class="notification-empty">正在加载通知…</p>';
      try {
        const data = await api(`?limit=5&status=${requestStatus}${before ? '&before=' + encodeURIComponent(before) : ''}`);
        if (requestGeneration !== listGeneration || stopped) return;
        const incoming = (Array.isArray(data.items) ? data.items : []).map(item => ({...item,readAt:item.readAt || ((readIds.has(item.id) || allReadGeneration > generation) ? new Date().toISOString() : null)}));
        const seen = new Set();
        items = incoming.filter(item => Number.isSafeInteger(item.id) && !seen.has(item.id) && seen.add(item.id)).slice(0,5);
        page = targetPage; if (!page) pageCursors = [null];
        hasMore = Boolean(data.hasMore); cursor = data.nextCursor; if (generation === readGeneration) updateCount(data.unreadCount); render();
        $('.notification-scroll').scrollTop = 0;
      } catch (error) { if (!stopped && requestGeneration === listGeneration) { message(error.message); if (!items.length) list.innerHTML = '<p class="notification-empty">通知暂时无法加载，请点击刷新重试。</p>'; } }
      finally { if (requestGeneration === listGeneration) { loading = false; list.setAttribute('aria-busy','false'); previous.disabled = page === 0; more.disabled = !hasMore; $('[data-notification-refresh]').disabled = false; } }
    }
    async function summary() {
      if (summaryLoading || stopped || document.visibilityState === 'hidden') return;
      const generation = readGeneration;
      summaryLoading = true;
      try {
        const data = await api('/summary'); if (generation === readGeneration) updateCount(data.unreadCount);
        canPublish = Boolean(data.canPublish); $('[data-notification-compose]').hidden = !canPublish;
        if (!canPublish) showComposer(false);
        if (generation === readGeneration && !panel.hidden && form.hidden && !loading) await load(page);
      }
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
        updateCount(data.unreadCount);
        if (status === 'unread') {
          items = items.filter(item => !item.readAt);
          if (all) { listGeneration++; loading = false; items = []; hasMore = false; cursor = null; page = 0; pageCursors = [null]; list.setAttribute('aria-busy','false'); $('[data-notification-refresh]').disabled = false; }
        }
        render(); return true;
      } catch (error) { if (!stopped) message(error.message); return false; }
      finally { pendingReads.delete(key); }
    }
    bell.addEventListener('click', () => { if (!panel.hidden) { close(); return; } status = 'unread'; items = []; page = 0; pageCursors = [null]; showComposer(false); render(); panel.hidden = false; bell.setAttribute('aria-expanded','true'); place(); $('[data-notification-close]').focus(); load(); });
    $('[data-notification-close]').addEventListener('click', () => close(true));
    $('[data-notification-refresh]').addEventListener('click', () => load());
    more.addEventListener('click', () => { if (loading || !hasMore || !cursor) return; pageCursors[page + 1] = cursor; load(page + 1); });
    previous.addEventListener('click', () => { if (!loading && page > 0) load(page - 1); });
    for (const filter of ['unread','all']) $('[data-notification-filter="' + filter + '"]').addEventListener('click', () => {
      if (status === filter && form.hidden) return;
      status = filter; page = 0; pageCursors = [null]; items = []; hasMore = false; cursor = null;
      showComposer(false); render(); load();
    });
    $('[data-notification-all]').addEventListener('click', async event => { const button = event.currentTarget; button.disabled = true; await markRead([],true); if (!stopped) button.disabled = !unread; });
    const pendingApplications = new Set();
    list.addEventListener('click', async event => {
      const claim = event.target.closest('[data-application-claim]');
      if (claim) {
        const item = items.find(value => value.id === Number(claim.dataset.applicationClaim)), application = applicationOf(item);
        if (!canPublish || !application?.canClaim || pendingApplications.has(item.id)) return;
        pendingApplications.add(item.id); claim.disabled = true; message();
        try {
          const data = await api('/claim',{},'/api/account/applications/' + application.type + '/' + application.id);
          if (data.application?.id !== application.id) throw new Error('未收到处理确认，请重试。');
          await markRead([item.id]);
          if (!stopped) { close(); location.assign('/profile?application=' + application.id + '&applicationType=' + application.type + '#achievements'); }
        } catch (error) { if (!stopped) { await load(page); message(error.message); } }
        finally { pendingApplications.delete(item.id); if (claim.isConnected) claim.disabled = false; }
        return;
      }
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
    $('[data-notification-compose]').addEventListener('click', () => { if (!canPublish) return; showComposer(form.hidden); if (!form.hidden) { if (recipientInput.disabled) form.elements.title.focus(); else recipientInput.focus(); } });
    $('[data-notification-cancel]').addEventListener('click', () => { showComposer(false); $('[data-notification-compose]').focus(); });
    form.elements.target.addEventListener('change', () => { clearSearch(); const personal = form.elements.target.value !== 'all'; $('[data-recipient-field]').hidden = !personal; recipientInput.disabled = !personal; });
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!canPublish || publishing) return;
      const personal = form.elements.target.value !== 'all', title = form.elements.title.value.trim(), body = form.elements.body.value.trim();
      if (!title || !body || (personal && !recipients.length)) { message('请填写标题、内容，并从搜索结果选择收件人。'); return; }
      if (personal && recipientInput.value.trim()) { message('请先选中正在输入的收件人，或清空输入。'); recipientInput.focus(); return; }
      if (!personal && !confirm('这条系统通知将发送给所有已加入账户，确认发送？')) return;
      const button = form.querySelector('[type="submit"]'); publishing = true; button.disabled = true; message();
      try { const data = await api('/system',{title,body,...(personal ? {recipientNames:[...recipients]} : {})}); form.elements.title.value = ''; form.elements.body.value = ''; recipientInput.value = ''; recipients = []; renderRecipients(); showComposer(false); await load(); message(`已发送给 ${Number(data.sent) || 0} 个账户。`,true); }
      catch (error) { if (!stopped) message(error.message); } finally { publishing = false; button.disabled = false; }
    });
    document.addEventListener('pointerdown', event => { if (!panel.hidden && !panel.contains(event.target) && !host.contains(event.target)) close(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); close(true); } });
    document.addEventListener('visibilitychange',summary);
    addEventListener('resize',place);
    addEventListener('pageshow',summary);
    const timer = setInterval(summary,60000);
    await summary();
  }
  Promise.resolve(globalThis.ZooAccountReady).then(account => start(account || globalThis.ZooAccount?.account)).catch(() => {});
})();
