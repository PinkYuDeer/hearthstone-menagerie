(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const number = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2}).format(Number(value) || 0);
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '—';
  const key = account => String(account?.id || account?.name || '');
  const beijingInput = time => new Date(time + 8 * 3600000).toISOString().slice(0,16);
  const sourceLabels = {registration:'新人加入礼',registration_bonus:'新人加入礼',check_in:'议事厅签到',daily_check_in:'议事厅签到',developer_grant:'全服发放',grant:'全服发放',code_redemption:'兑换码领取',tutorial_reward:'教程毕业礼',bankruptcy_protection:'破产保护'};
  let context = {account:null,allowed:false,active:false}, owner = '', version = 0;
  let mode = 'direct', pending = null, preparing = false, granting = false, recipients = 0;
  let historyLoaded = false, statsLoaded = false, historyLoading = false, statsLoading = false, historyRead = 0, statsRead = 0;
  let page = 1, pageCount = 1;
  const filters = {search:'',mode:'all',status:'all'};
  const valid = (expectedOwner, expectedVersion) => context.allowed && owner === expectedOwner && version === expectedVersion;
  function message(text, error = false) {
    const node = $('coin-distribution-message');
    node.textContent = text; node.hidden = !text; node.dataset.kind = error ? 'error' : 'success';
  }
  async function api(path, body) {
    const response = await fetch(path, {credentials:'same-origin',cache:'no-store',...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
    const data = await response.json();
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
    $('coin-economy-reload').disabled = !context.allowed || statsLoading;
    $('coin-distribution-records').setAttribute('aria-busy', String(historyLoading));
    $('coin-economy').setAttribute('aria-busy', String(statsLoading));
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
    if (!context.allowed) return;
    const expectedOwner = owner, expectedVersion = version, read = ++historyRead;
    const current = () => valid(expectedOwner, expectedVersion) && read === historyRead;
    historyLoading = true; sync(); $('coin-records-status').textContent = '正在读取分发记录…';
    try {
      const query = new URLSearchParams({...filters,page:String(page),pageSize:'10',expectedAccountId:context.account.id});
      const data = await coinsApi('/distributions?' + query);
      if (current()) { renderHistory(data); historyLoaded = true; }
    } catch (error) { if (current()) $('coin-records-status').textContent = `读取失败：${error.message} 点击更新记录重试。`; }
    finally { if (current()) { historyLoading = false; sync(); } }
  }
  const metric = (label, value, unit, hint = '') => `<div class="coin-economy-metric"><dt>${label}</dt><dd>${number(value)}<span>${unit}</span></dd>${hint ? `<small>${hint}</small>` : ''}</div>`;
  function renderStats(data) {
    const {supply = {},accounts = {},usage = {},today = {},distribution = {}} = data;
    const ratio = (value, total) => total > 0 ? number(value / total * 100) + '%' : '—';
    const sources = data.sources || [], maxSource = Math.max(1,...sources.map(source => source.amount));
    const days = data.recentDays || [], maxDay = Math.max(1,...days.flatMap(day => [day.income,day.expense]));
    $('coin-economy-content').innerHTML = `
      <div class="coin-economy-supply"><dl class="coin-economy-stock"><dt>全服持有</dt><dd>${number(supply.outstandingBalance)}<span>枚</span></dd><small>${number(accounts.holders)} 人持有 · 全服人均 ${number(accounts.averageBalance)} 枚</small></dl><dl class="coin-economy-flow"><div><dt>累计到账</dt><dd>${number(supply.totalCredited)}<span>枚</span></dd></div><div><dt>累计消耗</dt><dd>${number(supply.totalSpent)}<span>枚</span></dd></div><div><dt>消耗占比</dt><dd>${ratio(supply.totalSpent,supply.totalCredited)}</dd></div></dl></div>
      <dl class="coin-economy-metrics">${metric('刷新动物',usage.rerollCount,'次',`${number(usage.uniqueRooms)} 个房间 · ${number(usage.uniqueUsers)} 位玩家`)}${metric('参与使用',accounts.spenders,'人',`占 ${number(accounts.registered)} 位注册玩家的 ${ratio(accounts.spenders,accounts.registered)}`)}${metric('今日消耗',today.expense,'枚',`今日到账 ${number(today.income)} 枚`)}${metric('活动奖励到账',(distribution.directCredited || 0) + (distribution.codeCredited || 0),'枚',`直接发放 ${number(distribution.directGrantCount)} 次 · 兑换领取 ${number(distribution.redemptionCount)} 次`)}</dl>
      <div class="coin-economy-analysis"><section class="coin-source-analysis" aria-labelledby="coin-sources-title"><header><p class="account-eyebrow">INCOME / SOURCES</p><h3 id="coin-sources-title">每一枚的来处</h3></header><ol class="coin-source-breakdown">${sources.map(source => `<li><div><span>${escape(sourceLabels[source.kind] || source.kind)}</span><strong>${number(source.amount)}<small>枚</small></strong></div><span class="coin-source-track" aria-hidden="true"><span style="width:${Math.max(0,Math.min(100,source.amount / maxSource * 100))}%"></span></span><small>${number(source.accountCount)} 人 · ${ratio(source.amount,supply.totalCredited)}</small></li>`).join('') || '<li class="coin-admin-note">暂无到账记录。</li>'}</ol></section><section class="coin-trend-analysis" aria-labelledby="coin-trend-title"><header><div><p class="account-eyebrow">PAST SEVEN DAYS</p><h3 id="coin-trend-title">近七日流动</h3></div><p class="coin-chart-legend"><span>到账</span><span>消耗</span></p></header><ol class="coin-trend">${days.map(day => `<li aria-label="${escape(day.day)}，到账 ${number(day.income)} 枚，消耗 ${number(day.expense)} 枚"><div class="coin-trend-values"><span>${number(day.income)}</span><span>${number(day.expense)}</span></div><div class="coin-trend-bars" aria-hidden="true"><span style="height:${Math.max(0,day.income) / maxDay * 100}%"></span><span style="height:${Math.max(0,day.expense) / maxDay * 100}%"></span></div><time datetime="${escape(day.day)}">${escape(day.day.slice(5).replace('-','/'))}</time></li>`).join('')}</ol><div class="coin-code-summary"><span>有效兑换码<strong>${number(distribution.activeCodeCount)}<small>个</small></strong></span><span>兑换实际到账<strong>${number(distribution.codeCredited)}<small>枚</small></strong></span></div></section></div>
      <p class="coin-admin-note coin-economy-footnote">按实际到账与扣款统计，未领取兑换码不计入发放。每日以北京时间 00:00 划分。</p>`;
    $('coin-economy-status').textContent = `更新于 ${date(data.asOf)} · 北京时间`;
  }
  async function loadStats() {
    if (!context.allowed) return;
    const expectedOwner = owner, expectedVersion = version, read = ++statsRead;
    const current = () => valid(expectedOwner, expectedVersion) && read === statsRead;
    statsLoading = true; sync(); $('coin-economy-status').textContent = '正在读取全服统计…';
    try { const data = await coinsApi('/statistics?expectedAccountId=' + encodeURIComponent(context.account.id)); if (current()) { renderStats(data); statsLoaded = true; } }
    catch (error) { if (current()) $('coin-economy-status').textContent = `读取失败：${error.message} 点击更新统计重试。`; }
    finally { if (current()) { statsLoading = false; sync(); } }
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
    if (!context.allowed || preparing || granting) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const amount = Number(form.elements.amount.value), reason = form.elements.reason.value.trim();
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 || !reason) { message('请填写有效数量和发放理由。',true); return; }
    const expectedOwner = owner, expectedVersion = version;
    preparing = true; sync(); message('');
    try {
      const byCode = mode === 'code', expiresAt = byCode ? expiry(form.elements.expiresAt.value) : null;
      if (!await checkOwner(expectedOwner,expectedVersion)) return;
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
    } catch (error) { if (valid(expectedOwner,expectedVersion)) message(error.message,true); }
    finally { if (valid(expectedOwner,expectedVersion)) { preparing = false; sync(); } }
  });
  $('coin-grant-confirm').addEventListener('submit', async event => {
    event.preventDefault(); if (!context.allowed || granting || !pending) return;
    const expectedOwner = owner, expectedVersion = version, operation = pending;
    granting = true; sync(); $('coin-grant-error').hidden = true;
    try {
      const {amount,reason,idempotencyKey,expectedAccountId,expiresAt} = operation, byCode = operation.mode === 'code';
      const data = await coinsApi(byCode ? '/codes' : '/grants', {amount,reason,idempotencyKey,expectedAccountId,...(byCode ? {expiresAt} : {})});
      if (!valid(expectedOwner,expectedVersion)) return;
      pending = null; $('coin-grant-dialog').close();
      if (byCode) {
        $('coin-created-code').innerHTML = `<p class="account-eyebrow">READY TO SHARE</p><strong>${escape(data.code.code)}</strong><p class="account-muted">每人 ${number(data.code.amount)} 枚 · 截止 ${date(data.code.expiresAt)}（北京时间）</p><button type="button" class="account-button account-subtle" data-copy-coin-code="${escape(data.code.code)}">复制兑换码</button>`;
        $('coin-created-code').hidden = false;
        message('兑换码已创建，分享后由玩家在“兑换奖励”中领取。');
      } else {
        message(`发放完成，${number(data.grant.recipientCount)} 位玩家各获得 ${number(amount)} 枚刷新币。`);
        globalThis.dispatchEvent?.(new CustomEvent('zoo:refresh-coins-updated', {detail:{accountId:context.account.id}}));
      }
      await Promise.allSettled([loadHistory(),loadStats()]);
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
  $('coin-economy-reload').addEventListener('click', () => { void loadStats(); });
  $('coin-records-prev').addEventListener('click', () => { if (!historyLoading && page > 1) { page--; void loadHistory(); } });
  $('coin-records-next').addEventListener('click', () => { if (!historyLoading && page < pageCount) { page++; void loadHistory(); } });
  globalThis.ZooCoinDistribution = {
    setContext(value) {
      const nextOwner = key(value.account);
      if (nextOwner !== owner || context.allowed !== value.allowed) {
        version++; historyRead++; statsRead++; owner = nextOwner;
        preparing = granting = historyLoading = statsLoading = historyLoaded = statsLoaded = false;
        pending = null; page = pageCount = 1;
        Object.assign(filters, {search:'',mode:'all',status:'all'});
        const filterForm = $('coin-records-filters');
        filterForm.elements.query.value = ''; filterForm.elements.mode.value = 'all'; filterForm.elements.status.value = 'all';
        $('coin-grant-dialog').close(); $('coin-grant-form').reset(); $('coin-grant-form').elements.amount.value = '1';
        $('coin-created-code').hidden = true; $('coin-distribution-table').innerHTML = ''; $('coin-economy-content').innerHTML = ''; message('');
        setMode('direct');
      }
      context = value; sync();
      if (context.allowed && context.active) {
        if (!historyLoaded && !historyLoading) void loadHistory();
        if (!statsLoaded && !statsLoading) void loadStats();
      }
    },
  };
})();
