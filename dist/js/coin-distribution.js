(() => {
  'use strict';
  const $ = id => globalThis.ZooProfilePanels?.get(id) || document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const number = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2}).format(Number(value) || 0);
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '—';
  const key = account => String(account?.id || account?.name || '');
  const beijingInput = time => new Date(time + 8 * 3600000).toISOString().slice(0,16);
  let context = {account:null,allowed:false,active:false}, owner = '', version = 0;
  let mode = 'direct', pending = null, preparing = false, granting = false, recipients = 0;
  let historyLoaded = false, historyLoading = false, historyRead = 0;
  let readController = null;
  let page = 1, pageCount = 1;
  const filters = {search:'',mode:'all',status:'all'};
  const valid = (expectedOwner, expectedVersion) => context.allowed && owner === expectedOwner && version === expectedVersion;
  function message(text, error = false) {
    const node = $('coin-distribution-message');
    node.textContent = text; node.hidden = !text; node.dataset.kind = error ? 'error' : 'success';
  }
  async function api(path, body) {
    const signal = body ? undefined : readController?.signal;
    const response = await fetch(path, {credentials:'same-origin',cache:'no-store',signal,...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
    const data = await response.json();
    if (signal?.aborted) throw Object.assign(new Error('页面已切换'), {name:'AbortError'});
    if (!response.ok) throw new Error(data.error || '暂时无法处理，请重试。');
    return data;
  }
  const coinsApi = (path, body) => api('/api/account/refresh-coins' + path, body);
  function sync() {
    const busy = preparing || granting || !context.allowed;
    $('coin-grant-submit').disabled = busy;
    document.querySelectorAll('[data-coin-mode]').forEach(button => { button.disabled = busy; });
    $('coin-grant-form').setAttribute('aria-busy', String(preparing || granting));
    $('coin-grant-confirm').querySelectorAll('button').forEach(button => { button.disabled = granting; });
    $('coin-records-prev').disabled = !context.allowed || historyLoading || page <= 1;
    $('coin-records-next').disabled = !context.allowed || historyLoading || page >= pageCount;
    $('coin-records-reload').disabled = !context.allowed || historyLoading;
    $('coin-distribution-records').setAttribute('aria-busy', String(historyLoading));
  }
  function setMode(value) {
    if (granting || preparing || !['direct','code'].includes(value)) return;
    mode = value;
    const code = mode === 'code', field = $('coin-grant-form').elements.expiresAt;
    document.querySelectorAll('[data-coin-mode]').forEach(button => {
      button.classList.toggle('is-active', button.dataset.coinMode === mode);
      button.setAttribute('aria-pressed', String(button.dataset.coinMode === mode));
    });
    $('coin-code-expiry').hidden = !code; field.required = code; field.disabled = !code;
    if (code && !field.value) field.value = beijingInput(Date.now() + 7 * 86400000);
    $('coin-recipient-count').hidden = code;
    $('coin-created-code').hidden = true;
    $('coin-delivery-help').textContent = code ? '创建全服通用兑换码，玩家前往个人主页的“兑换奖励”主动领取。' : '向发放时全服已注册的玩家，每人发放相同数量的刷新币。';
    $('coin-grant-submit').textContent = code ? '核对并创建兑换码 →' : '核对并发放 →';
  }
  function renderHistory(data) {
    const entries = data.distributions || [];
    page = data.page; pageCount = data.pageCount; recipients = data.eligibleAccountCount;
    $('coin-recipient-count').textContent = `当前 ${number(recipients)} 位已注册玩家`;
    const rows = entries.map(entry => {
      const byCode = entry.mode === 'code', status = {completed:'已发放',active:'有效',expired:'已到期'}[entry.status] || '—';
      return `<tr><td><strong>${byCode ? '兑换码' : '直接发放'}</strong><span class="coin-record-status" data-status="${escape(entry.status)}">${status}</span></td><td class="coin-record-reason">${escape(entry.reason)}${byCode ? `<code>${escape(entry.code)}</code>` : ''}</td><td class="coin-cell-number">${number(entry.amount)}<small>枚 / 人</small></td><td class="coin-cell-number">${number(byCode ? entry.redemptionCount : entry.recipientCount)}<small>${byCode ? '已领取' : '已到账'}</small></td><td class="coin-cell-number">${number(entry.totalIssued)}<small>枚</small></td><td><time datetime="${escape(entry.createdAt)}">${date(entry.createdAt)}</time><small>${byCode ? `截止 ${date(entry.expiresAt)}` : '即时到账'}</small></td><td>${byCode ? `<button class="account-button account-subtle" type="button" data-copy-coin-code="${escape(entry.code)}" aria-label="复制刷新币兑换码">复制</button>` : '<span class="coin-admin-note">—</span>'}</td></tr>`;
    }).join('');
    $('coin-distribution-table').innerHTML = `<table class="coin-records-table"><caption class="coin-sr-only">我的刷新币分发记录，时间均为北京时间</caption><thead><tr><th scope="col">方式 / 状态</th><th scope="col">发放理由 / 兑换码</th><th scope="col">每人获得</th><th scope="col">领取人数</th><th scope="col">实际入账</th><th scope="col">发放时间</th><th scope="col">操作</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="coin-table-empty">没有符合条件的分发记录。</td></tr>'}</tbody></table>`;
    $('coin-records-status').textContent = '仅显示我创建的发放与兑换码 · 时间均为北京时间';
    $('coin-records-total').textContent = `共 ${number(data.total)} 条记录`;
    $('coin-records-page').textContent = `第 ${page} / ${pageCount} 页`;
  }
  async function loadHistory() {
    if (!context.allowed || !context.active) return;
    const expectedOwner = owner, expectedVersion = version, read = ++historyRead;
    const current = () => context.active && valid(expectedOwner, expectedVersion) && read === historyRead;
    historyLoaded = false; historyLoading = true; sync(); $('coin-records-status').textContent = '正在读取分发记录…';
    try {
      const query = new URLSearchParams({...filters,page:String(page),pageSize:'10',expectedAccountId:context.account.id});
      const data = await coinsApi('/distributions?' + query);
      if (current()) { renderHistory(data); historyLoaded = true; }
    } catch (error) { if (current()) $('coin-records-status').textContent = `读取失败：${error.message} 点击更新记录重试。`; }
    finally { if (current()) { historyLoading = false; sync(); } }
  }
  async function checkOwner(expectedOwner, expectedVersion) {
    const data = await api('/api/auth/me?achievementView=summary');
    if (!valid(expectedOwner,expectedVersion)) return false;
    if (key(data.account) !== expectedOwner) {
      context.allowed = false; version++; $('coin-grant-dialog').close(); sync();
      location.replace(data.account?.name ? '/p/' + encodeURIComponent(data.account.name) + '#coin-distribution' : '/auth?returnTo=' + encodeURIComponent(location.pathname + location.hash));
      return false;
    }
    return true;
  }
  function expiry(value) {
    const time = Date.parse(value + ':00+08:00');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(time) || beijingInput(time) !== value || time <= Date.now()) throw new Error('兑换截止时间须晚于当前时间（北京时间）。');
    return new Date(time).toISOString();
  }
  $('coin-grant-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!context.allowed || !context.active || preparing || granting) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const amount = Number(form.elements.amount.value), reason = form.elements.reason.value.trim();
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 || !reason) { message('请填写有效数量和发放理由。',true); return; }
    const expectedOwner = owner, expectedVersion = version;
    preparing = true; sync(); message('');
    try {
      const byCode = mode === 'code', expiresAt = byCode ? expiry(form.elements.expiresAt.value) : null;
      if (!await checkOwner(expectedOwner,expectedVersion) || !context.active) return;
      if (!byCode) {
        const count = await coinsApi('/distributions?page=1&pageSize=1&expectedAccountId=' + encodeURIComponent(context.account.id));
        if (!valid(expectedOwner,expectedVersion)) return;
        recipients = count.eligibleAccountCount;
        if (!Number.isSafeInteger(recipients) || recipients < 1) throw new Error('暂时无法确认发放人数，请更新记录后重试。');
        $('coin-recipient-count').textContent = `当前 ${number(recipients)} 位已注册玩家`;
      }
      const signature = JSON.stringify({amount,reason,expiresAt,mode,owner});
      if (signature !== pending?.signature) pending = {amount,reason,expiresAt,mode,signature,idempotencyKey:crypto.randomUUID(),expectedAccountId:context.account.id};
      $('coin-grant-title').textContent = byCode ? '创建这份兑换奖励。' : '确认这份心意。';
      $('coin-grant-dialog-help').textContent = byCode ? '同一码可供全服玩家领取，每个账号仅限一次。' : '此次发放会立即进入所有已注册玩家的账户。';
      $('coin-grant-confirm-button').textContent = byCode ? '确认创建兑换码' : '确认发放';
      $('coin-grant-summary').innerHTML = `<div><dt>发放范围</dt><dd>${byCode ? '全服通用 · 每人限领一次' : `全服已注册玩家（当前 ${number(recipients)} 人）`}</dd></div><div><dt>每人获得</dt><dd>${number(amount)} 枚刷新币</dd></div>${byCode ? `<div><dt>兑换截止</dt><dd>${date(expiresAt)} · 北京时间</dd></div>` : `<div><dt>预计合计</dt><dd>${number(recipients * amount)} 枚</dd></div>`}<div><dt>发放理由</dt><dd>${escape(reason)}</dd></div>`;
      $('coin-grant-error').hidden = true; $('coin-grant-dialog').showModal();
    } catch (error) { if (valid(expectedOwner,expectedVersion) && context.active && error.name !== 'AbortError') message(error.message,true); }
    finally { if (valid(expectedOwner,expectedVersion)) { preparing = false; sync(); } }
  });
  $('coin-grant-confirm').addEventListener('submit', async event => {
    event.preventDefault(); if (!context.allowed || !context.active || granting || !pending) return;
    const expectedOwner = owner, expectedVersion = version, operation = pending;
    granting = true; sync(); $('coin-grant-error').hidden = true;
    try {
      const {amount,reason,idempotencyKey,expectedAccountId,expiresAt} = operation, byCode = operation.mode === 'code';
      const data = await coinsApi(byCode ? '/codes' : '/grants', {amount,reason,idempotencyKey,expectedAccountId,...(byCode ? {expiresAt} : {})});
      if (!valid(expectedOwner,expectedVersion)) return;
      historyLoaded = false;
      pending = null; $('coin-grant-dialog').close();
      if (byCode) {
        $('coin-created-code').innerHTML = `<p class="account-eyebrow">READY TO SHARE</p><strong>${escape(data.code.code)}</strong><p class="account-muted">每人 ${number(data.code.amount)} 枚 · 截止 ${date(data.code.expiresAt)}（北京时间）</p><button type="button" class="account-button account-subtle" data-copy-coin-code="${escape(data.code.code)}">复制兑换码</button>`;
        $('coin-created-code').hidden = false;
        message('兑换码已创建，分享后由玩家在“兑换奖励”中领取。');
      } else {
        message(`发放完成，${number(data.grant.recipientCount)} 位玩家各获得 ${number(amount)} 枚刷新币。`);
        globalThis.dispatchEvent?.(new CustomEvent('zoo:refresh-coins-updated', {detail:{accountId:context.account.id}}));
      }
      await loadHistory();
    } catch (error) { if (valid(expectedOwner,expectedVersion)) { $('coin-grant-error').textContent = error.message; $('coin-grant-error').hidden = false; } }
    finally { if (valid(expectedOwner,expectedVersion)) { granting = false; sync(); } }
  });
  document.querySelectorAll('[data-coin-mode]').forEach(button => button.addEventListener('click', () => setMode(button.dataset.coinMode)));
  document.querySelector('[data-coin-cancel]').addEventListener('click', () => { if (!granting) $('coin-grant-dialog').close(); });
  $('coin-grant-dialog').addEventListener('cancel', event => { if (granting) event.preventDefault(); });
  $('account-panel-coin-distribution').addEventListener('click', async event => {
    const button = event.target.closest?.('[data-copy-coin-code]');
    if (!button || !context.allowed) return;
    try { await navigator.clipboard.writeText(button.dataset.copyCoinCode); message('兑换码已复制。'); }
    catch { message('未能自动复制，请选中兑换码手动复制。',true); }
  });
  function applyFilters() {
    const form = $('coin-records-filters');
    filters.search = form.elements.query.value.trim(); filters.mode = form.elements.mode.value; filters.status = form.elements.status.value; page = 1;
    void loadHistory();
  }
  $('coin-records-filters').addEventListener('submit', event => { event.preventDefault(); applyFilters(); });
  for (const name of ['mode','status']) $('coin-records-filters').elements[name].addEventListener('change', applyFilters);
  $('coin-records-reset').addEventListener('click', () => { const form = $('coin-records-filters'); form.elements.query.value = ''; form.elements.mode.value = 'all'; form.elements.status.value = 'all'; applyFilters(); });
  $('coin-records-reload').addEventListener('click', () => { void loadHistory(); });
  $('coin-records-prev').addEventListener('click', () => { if (!historyLoading && page > 1) { page--; void loadHistory(); } });
  $('coin-records-next').addEventListener('click', () => { if (!historyLoading && page < pageCount) { page++; void loadHistory(); } });
  globalThis.addEventListener?.('pagehide', event => {
    if (historyLoading) historyLoaded = false;
    readController?.abort(); readController = null; historyRead++; historyLoading = false;
    if (event.persisted) { preparing = false; if (!granting) pending = null; $('coin-grant-dialog').close(); sync(); }
  });
  globalThis.addEventListener?.('pageshow', event => {
    if (event.persisted && context.allowed && context.active) {
      readController = new AbortController();
      if (!historyLoaded) void loadHistory();
    }
  });
  globalThis.ZooCoinDistribution = {
    setContext(value) {
      const nextOwner = key(value.account);
      if (!value.active || nextOwner !== owner || context.allowed !== value.allowed) {
        readController?.abort(); readController = null; historyRead++; historyLoading = false;
        if (!granting) { preparing = false; pending = null; }
        $('coin-grant-dialog').close();
      }
      if (nextOwner !== owner || context.allowed !== value.allowed) {
        version++; historyRead++; owner = nextOwner;
        preparing = granting = historyLoading = historyLoaded = false;
        pending = null; page = pageCount = 1;
        Object.assign(filters, {search:'',mode:'all',status:'all'});
        const filterForm = $('coin-records-filters');
        filterForm.elements.query.value = ''; filterForm.elements.mode.value = 'all'; filterForm.elements.status.value = 'all';
        $('coin-grant-dialog').close(); $('coin-grant-form').reset(); $('coin-grant-form').elements.amount.value = '1';
        $('coin-created-code').hidden = true; $('coin-distribution-table').innerHTML = ''; message('');
        setMode('direct');
      }
      context = value; sync();
      if (context.allowed && context.active) {
        if (!readController) readController = new AbortController();
        if (!historyLoaded && !historyLoading) void loadHistory();
      }
    },
  };
})();
