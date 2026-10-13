(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = $('account-sponsor-dialog'), form = $('account-sponsor-form');
  if (!dialog || !form) return;
  const kinds = {daily_rewards:'日常比赛触发条件发放奖金',tournament_rewards:'比赛发放奖金',other:'其他'};
  const fields = $('account-sponsor-fields');
  let application = null, loaded = false, loading = null, submitting = false, retry = null;
  const publicView = () => $('account-main').dataset.publicProfile === 'true';
  function requestId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    // This ID only deduplicates retries; the account cookie authenticates the request.
    const bytes = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
    else bytes.forEach((_,index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }
  function message(text = '', kind = 'error') {
    const node = $('account-sponsor-message');
    node.textContent = text; node.dataset.kind = kind; node.hidden = !text;
  }
  function showForm() {
    $('account-sponsor-receipt').hidden = true; form.hidden = false;
    $('account-sponsor-public').hidden = true;
  }
  function receipt() {
    if (!application) { showForm(); return; }
    form.hidden = true; $('account-sponsor-receipt').hidden = false;
    $('account-sponsor-receipt-kind').textContent = kinds[application.kind] || '其他';
    $('account-sponsor-receipt-idea').textContent = application.idea;
    $('account-sponsor-receipt-budget').textContent = application.budget || '待沟通';
    const time = new Date(application.createdAt);
    $('account-sponsor-submitted-at').textContent = Number.isFinite(time.getTime())
      ? new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(time) + ' 提交' : '已提交';
  }
  async function api(payload) {
    const response = await fetch('/api/account/sponsorships',{
      credentials:'same-origin',cache:'no-store',...(payload ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)} : {}),
    });
    const data = await response.json();
    if (response.status === 401) {
      location.replace('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search + '#achievements'));
      throw new Error('请重新登录后提交。');
    }
    if (!response.ok) throw new Error(data.error || '暂时无法提交，请稍后重试。');
    return data;
  }
  async function open() {
    if (!dialog.open) dialog.showModal();
    $('account-sponsor-title').focus();
    if (publicView()) {
      form.hidden = true; $('account-sponsor-receipt').hidden = true;
      $('account-sponsor-public').hidden = false; message(); return;
    }
    $('account-sponsor-public').hidden = true;
    if (submitting) return;
    if (loaded) { receipt(); return; }
    if (loading) return loading;
    showForm(); fields.disabled = true; message('正在查看您之前提交的想法…','loading');
    loading = (async () => {
      try { const data = await api(); application = data.application || null; loaded = true; message(); receipt(); }
      catch (error) { message(error.message); }
      finally { fields.disabled = submitting; loading = null; }
    })();
    return loading;
  }
  const entries = $('account-identity-achievements');
  entries.addEventListener('click',event => { if (event.target.closest('[data-sponsor-open]')) void open(); });
  entries.addEventListener('keydown',event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('[data-sponsor-open]')) { event.preventDefault(); void open(); }
  });
  $('account-sponsor-close').addEventListener('click',() => dialog.close());
  dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
  $('account-sponsor-new').addEventListener('click',() => { if (!publicView() && !submitting) { message(); showForm(); form.elements.kind.focus(); } });
  form.addEventListener('submit',async event => {
    event.preventDefault(); if (publicView() || submitting || loading) return;
    const payload = {kind:form.elements.kind.value,idea:form.elements.idea.value.trim(),budget:form.elements.budget.value.trim()};
    if (!Object.hasOwn(kinds,payload.kind) || !payload.idea) { message('请选择支持方式，并详细说说您的想法。'); form.elements.idea.focus(); return; }
    if ([...payload.idea].length > 1500 || [...payload.budget].length > 100) { message('想法请控制在 1500 字内，预算请控制在 100 字内。'); return; }
    const fingerprint = JSON.stringify(payload);
    if (!retry || retry.fingerprint !== fingerprint) retry = {fingerprint,id:requestId()};
    submitting = true; fields.disabled = true; $('account-sponsor-submit').textContent = '正在提交…'; message();
    try {
      const data = await api({...payload,requestId:retry.id});
      if (!data.application?.id) throw new Error('未收到提交确认，请重试。');
      application = data.application; loaded = true; retry = null;
      form.reset(); receipt(); $('account-sponsor-receipt-title').focus();
    } catch (error) { message(error.message); }
    finally { submitting = false; fields.disabled = false; $('account-sponsor-submit').textContent = '提交想法'; }
  });
})();
