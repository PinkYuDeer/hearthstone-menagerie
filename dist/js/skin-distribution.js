(() => {
  'use strict';
  const $ = id => globalThis.ZooProfilePanels?.get(id) || document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const number = value => new Intl.NumberFormat('zh-CN').format(Number(value) || 0);
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(new Date(value)) : '—';
  const key = value => String(value?.id || value?.name || '');
  const beijingInput = time => new Date(time + 8 * 3600000).toISOString().slice(0,16);
  const defaults = {search:'',skinId:'all',status:'all',sort:'createdAt',order:'desc'};
  const filters = {...defaults};
  let context = {account:null,allowed:false,active:false}, owner = '', version = 0, read = 0;
  let loading = false, loaded = false, preparing = false, granting = false, suspended = false;
  let controller = null, pending = null, catalog = [], page = 1, pageCount = 1;
  const valid = (expectedOwner, expectedVersion) => context.allowed && owner === expectedOwner && version === expectedVersion;
  const active = () => context.active && !suspended;
  function message(text, error = false) {
    const node = $('skin-distribution-message');
    node.textContent = text; node.hidden = !text; node.dataset.kind = error ? 'error' : 'success';
  }
  function sync() {
    const busy = preparing || granting;
    $('skin-grant-submit').disabled = !context.allowed || !catalog.length || busy;
    $('skin-grant-form').elements.skinId.disabled = !context.allowed || !catalog.length || busy;
    $('skin-grant-form').setAttribute('aria-busy',String(busy));
    $('skin-grant-confirm').querySelectorAll('button').forEach(button => { button.disabled = granting; });
    $('skin-records-prev').disabled = !context.allowed || loading || page <= 1;
    $('skin-records-next').disabled = !context.allowed || loading || page >= pageCount;
    $('skin-records-reload').disabled = !context.allowed || loading;
    $('skin-distribution-records').setAttribute('aria-busy',String(loading));
  }
  async function api(path, body) {
    const signal = body ? undefined : controller?.signal;
    const response = await fetch(path,{credentials:'same-origin',cache:'no-store',signal,...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
    const data = await response.json();
    if (signal?.aborted) throw Object.assign(new Error('页面已切换'),{name:'AbortError'});
    if (!response.ok) throw new Error(data.error || '暂时无法处理，请重试。');
    return data;
  }
  function renderCatalog(skins) {
    catalog = Array.isArray(skins) ? skins.filter(skin => skin && typeof skin.id === 'string' && skin.id !== 'default' && typeof skin.title === 'string') : [];
    const field = $('skin-grant-form').elements.skinId, selected = field.value;
    const options = catalog.map(skin => `<option value="${escape(skin.id)}">${escape(skin.title)}</option>`).join('');
    field.innerHTML = options || '<option value="">暂无可发放皮肤</option>';
    field.value = catalog.some(skin => skin.id === selected) ? selected : catalog[0]?.id || '';
    const filter = $('skin-records-filters').elements.skinId;
    filter.innerHTML = '<option value="all">全部皮肤</option>' + options;
    filter.value = filters.skinId;
  }
  function renderHistory(data) {
    renderCatalog(data.skins);
    page = data.page; pageCount = data.pageCount;
    const rows = (data.distributions || []).map(entry => `<tr><td class="skin-record-title"><strong>${escape(entry.skinTitle)}</strong><span class="coin-record-status" data-status="${escape(entry.status)}">${entry.status === 'active' ? '有效' : entry.status === 'expired' ? '已到期' : '—'}</span></td><td class="coin-record-reason">${escape(entry.reason)}</td><td><code class="skin-record-code">${escape(entry.code)}</code></td><td class="coin-cell-number">${number(entry.redemptionCount)}<small>已领取</small></td><td><time datetime="${escape(entry.createdAt)}">${date(entry.createdAt)}</time></td><td><time datetime="${escape(entry.expiresAt)}">${date(entry.expiresAt)}</time></td><td><button class="account-button account-subtle" type="button" data-copy-skin-code="${escape(entry.code)}" aria-label="复制皮肤兑换码">复制</button></td></tr>`).join('');
    $('skin-distribution-table').innerHTML = `<table class="coin-records-table skin-records-table"><caption class="coin-sr-only">我创建的皮肤兑换码，时间均为北京时间</caption><thead><tr><th scope="col">皮肤 / 状态</th><th scope="col">发放理由</th><th scope="col">兑换码</th><th scope="col">领取人数</th><th scope="col">创建时间</th><th scope="col">截止时间</th><th scope="col">操作</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="coin-table-empty">没有符合条件的皮肤发放记录。</td></tr>'}</tbody></table>`;
    $('skin-records-status').textContent = '仅显示我创建的皮肤兑换码 · 时间均为北京时间';
    $('skin-records-total').textContent = `共 ${number(data.total)} 条记录`;
    $('skin-records-page').textContent = `第 ${page} / ${pageCount} 页`;
  }
  async function loadHistory() {
    if (!context.allowed || !active()) return;
    controller ??= new AbortController();
    const expectedOwner = owner, expectedVersion = version, sequence = ++read;
    const current = () => active() && valid(expectedOwner,expectedVersion) && sequence === read;
    loaded = false; loading = true; sync(); $('skin-records-status').textContent = '正在读取皮肤发放记录…';
    try {
      const query = new URLSearchParams({...filters,page:String(page),pageSize:'10',expectedAccountId:context.account.id});
      const data = await api('/api/account/skins/distributions?' + query);
      if (current()) { renderHistory(data); loaded = true; }
    } catch (error) { if (current() && error.name !== 'AbortError') $('skin-records-status').textContent = `读取失败：${error.message} 点击更新记录重试。`; }
    finally { if (current()) { loading = false; sync(); } }
  }
  function expiry(value) {
    const time = Date.parse(value + ':00+08:00');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(time) || beijingInput(time) !== value || time <= Date.now()) throw new Error('兑换截止时间须晚于当前时间（北京时间）。');
    return new Date(time).toISOString();
  }
  async function checkOwner(expectedOwner, expectedVersion) {
    const data = await api('/api/auth/me?achievementView=summary');
    if (!valid(expectedOwner,expectedVersion)) return false;
    if (key(data.account) === expectedOwner) return true;
    setContext({account:null,allowed:false,active:false});
    location.replace(data.account?.name ? '/p/' + encodeURIComponent(data.account.name) + '#asset-distribution/skins' : '/auth?returnTo=' + encodeURIComponent(location.pathname + location.hash));
    return false;
  }
  $('skin-grant-form').addEventListener('submit',async event => {
    event.preventDefault();
    if (!context.allowed || !active() || preparing || granting) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const skin = catalog.find(item => item.id === form.elements.skinId.value), reason = form.elements.reason.value.trim();
    if (!skin || !reason) { message('请选择皮肤并填写发放理由。',true); return; }
    const expectedOwner = owner, expectedVersion = version;
    preparing = true; sync(); message('');
    try {
      const expiresAt = expiry(form.elements.expiresAt.value);
      if (!await checkOwner(expectedOwner,expectedVersion) || !active()) return;
      const signature = JSON.stringify({skinId:skin.id,reason,expiresAt,owner});
      if (signature !== pending?.signature) pending = {skinId:skin.id,reason,expiresAt,signature,idempotencyKey:crypto.randomUUID(),expectedAccountId:context.account.id};
      $('skin-grant-summary').innerHTML = `<div><dt>发放皮肤</dt><dd>${escape(skin.title)}</dd></div><div><dt>领取规则</dt><dd>每个账号限领一次 · 永久解锁</dd></div><div><dt>兑换截止</dt><dd>${date(expiresAt)} · 北京时间</dd></div><div><dt>发放理由</dt><dd>${escape(reason)}</dd></div>`;
      $('skin-grant-error').hidden = true; $('skin-grant-dialog').showModal();
    } catch (error) { if (valid(expectedOwner,expectedVersion) && active() && error.name !== 'AbortError') message(error.message,true); }
    finally { if (valid(expectedOwner,expectedVersion)) { preparing = false; sync(); } }
  });
  $('skin-grant-confirm').addEventListener('submit',async event => {
    event.preventDefault();
    if (!context.allowed || !active() || granting || !pending) return;
    const expectedOwner = owner, expectedVersion = version;
    const {skinId,reason,expiresAt,idempotencyKey,expectedAccountId} = pending;
    granting = true; sync(); $('skin-grant-error').hidden = true;
    try {
      const data = await api('/api/account/skins/codes',{skinId,reason,expiresAt,idempotencyKey,expectedAccountId});
      if (!valid(expectedOwner,expectedVersion)) return;
      pending = null; loaded = false; $('skin-grant-dialog').close();
      $('skin-created-code').innerHTML = `<p class="account-eyebrow">READY TO SHARE</p><strong>${escape(data.code.code)}</strong><p class="account-muted">${escape(data.code.skinTitle)} · 截止 ${date(data.code.expiresAt)}（北京时间）</p><button type="button" class="account-button account-subtle" data-copy-skin-code="${escape(data.code.code)}">复制兑换码</button>`;
      $('skin-created-code').hidden = false; message('皮肤兑换码已创建，玩家可在个人主页“兑换奖励”中领取。');
      await loadHistory();
    } catch (error) { if (valid(expectedOwner,expectedVersion)) { $('skin-grant-error').textContent = error.message; $('skin-grant-error').hidden = false; } }
    finally { if (valid(expectedOwner,expectedVersion)) { granting = false; sync(); } }
  });
  document.querySelector('[data-skin-grant-cancel]').addEventListener('click',() => { if (!granting) $('skin-grant-dialog').close(); });
  $('skin-grant-dialog').addEventListener('cancel',event => { if (granting) event.preventDefault(); });
  $('asset-skin-distribution').addEventListener('click',async event => {
    const button = event.target.closest?.('[data-copy-skin-code]');
    if (!button || !context.allowed || !active()) return;
    const expectedOwner = owner, expectedVersion = version;
    try { await navigator.clipboard.writeText(button.dataset.copySkinCode); if (valid(expectedOwner,expectedVersion) && active()) message('皮肤兑换码已复制。'); }
    catch { if (valid(expectedOwner,expectedVersion) && active()) message('未能自动复制，请选中兑换码手动复制。',true); }
  });
  function applyFilters() {
    const form = $('skin-records-filters');
    Object.assign(filters,{search:form.elements.query.value.trim(),skinId:form.elements.skinId.value,status:form.elements.status.value,sort:form.elements.sort.value,order:form.elements.order.value});
    page = 1; void loadHistory();
  }
  function resetFilters() {
    Object.assign(filters,defaults);
    const fields = $('skin-records-filters').elements;
    fields.query.value = ''; for (const name of ['skinId','status','sort','order']) fields[name].value = defaults[name];
    page = 1;
  }
  $('skin-records-filters').addEventListener('submit',event => { event.preventDefault(); applyFilters(); });
  for (const name of ['skinId','status','sort','order']) $('skin-records-filters').elements[name].addEventListener('change',applyFilters);
  $('skin-records-reset').addEventListener('click',() => { resetFilters(); void loadHistory(); });
  $('skin-records-reload').addEventListener('click',() => { void loadHistory(); });
  $('skin-records-prev').addEventListener('click',() => { if (!loading && page > 1) { page--; void loadHistory(); } });
  $('skin-records-next').addEventListener('click',() => { if (!loading && page < pageCount) { page++; void loadHistory(); } });
  function setContext(value) {
    const nextOwner = key(value.account);
    if (!value.active || nextOwner !== owner || context.allowed !== value.allowed) {
      controller?.abort(); controller = null; read++; loading = false;
      if (!granting) { preparing = false; pending = null; }
      $('skin-grant-dialog').close();
    }
    if (nextOwner !== owner || context.allowed !== value.allowed) {
      version++; owner = nextOwner; loaded = preparing = granting = false; pending = null; catalog = [];
      page = pageCount = 1; resetFilters(); $('skin-grant-form').reset();
      $('skin-grant-form').elements.skinId.innerHTML = '<option value="">正在读取可发放皮肤…</option>';
      $('skin-grant-form').elements.skinId.value = '';
      $('skin-grant-form').elements.expiresAt.value = beijingInput(Date.now() + 7 * 86400000);
      $('skin-records-filters').elements.skinId.innerHTML = '<option value="all">全部皮肤</option>';
      $('skin-records-filters').elements.skinId.value = 'all';
      $('skin-created-code').hidden = true; $('skin-created-code').innerHTML = '';
      $('skin-distribution-table').innerHTML = ''; $('skin-grant-summary').innerHTML = '';
      $('skin-grant-error').hidden = true; $('skin-grant-error').textContent = '';
      $('skin-records-status').textContent = '打开皮肤页时读取发放记录。';
      $('skin-records-total').textContent = ''; $('skin-records-page').textContent = '第 1 / 1 页'; message('');
    }
    context = value; sync();
    if (context.allowed && active() && !loaded && !loading) void loadHistory();
  }
  globalThis.addEventListener?.('pagehide',() => {
    suspended = true; controller?.abort(); controller = null; read++; loading = false; loaded = false;
    if (!granting) { preparing = false; pending = null; }
    $('skin-grant-dialog').close(); sync();
  });
  globalThis.addEventListener?.('pageshow',event => {
    if (!event.persisted) return;
    suspended = false;
    if (context.allowed && active() && !loading) void loadHistory();
  });
  globalThis.ZooSkinDistribution = {setContext};
})();
