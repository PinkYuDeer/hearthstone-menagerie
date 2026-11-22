(() => {
  'use strict';
  if (location.pathname !== '/profile' && location.pathname !== '/profile.html' && !location.pathname.startsWith('/p/')) return;
  const params = new URLSearchParams(location.search);
  let profileName = params.has('name') ? params.get('name') : null;
  if (location.pathname.startsWith('/p/')) {
    try { profileName = decodeURIComponent(location.pathname.slice(3)); }
    catch { return; }
  }
  const type = params.get('applicationType'), id = params.get('application');
  if (!['sponsorship','management'].includes(type) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id || '')) return;
  const endpoint = '/api/account/applications/' + type + '/' + id;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const date = value => { const time = new Date(value); return Number.isFinite(time.getTime()) ? new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(time) : ''; };
  const kinds = {daily_rewards:'日常内战触发条件发放奖金',tournament_rewards:'组织赛事发放奖金',event_prizes:'赛事奖品与实物赞助',community_giveaways:'社区福利与抽奖',site_operations:'网站与服务器运营',broadcast_content:'直播与内容制作',other:'其他'};
  function requestId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    const bytes = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
    else bytes.forEach((_,index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }
  async function start(account) {
    if (profileName !== null && profileName.trim().normalize('NFC') !== account?.name?.normalize('NFC')) return;
    if (!account || document.getElementById('account-main')?.dataset.publicProfile === 'true' || document.getElementById('application-review-dialog')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'application-review-dialog'; dialog.className = 'account-quota-dialog account-sponsor-dialog application-review-dialog';
    dialog.setAttribute('aria-labelledby','application-review-title');
    dialog.innerHTML = `<div class="account-quota-dialog-content">
      <div class="account-section-heading"><div><p class="account-eyebrow">LET'S TALK</p><h2 id="application-review-title" tabindex="-1">${type === 'sponsorship' ? '赞助伙伴意向' : '小酒馆管理申请'}</h2></div><button class="account-quota-help account-quota-close" type="button" data-application-close aria-label="关闭申请详情"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button></div>
      <p class="account-sponsor-message" data-application-message role="status" aria-live="polite" hidden></p><div data-application-detail></div>
      <div class="application-review-claim" data-application-claim-area hidden><p class="account-muted">点击处理此事后，由您继续沟通，其他管理将不再收到这份申请的通知。</p><button class="account-button account-primary" type="button" data-application-claim>处理此事</button></div>
      <div class="application-conversation-heading"><h3>沟通记录</h3><button class="account-button account-subtle" type="button" data-application-refresh>刷新回复</button></div>
      <div class="application-conversation" data-application-conversation aria-label="申请沟通记录"></div>
      <form class="application-reply-form" data-application-reply hidden><label class="account-field"><span data-application-reply-label>回复</span><textarea name="body" rows="3" maxlength="1500" required placeholder="写下您的回复"></textarea></label><div class="application-reply-actions"><button class="account-button account-primary" type="submit">发送回复</button></div></form>
    </div>`;
    document.body.append(dialog);
    const $ = selector => dialog.querySelector(selector), form = $('[data-application-reply]');
    let application = null, permissions = {}, busy = false, retry = null;
    function message(text = '', loading = false) { const node = $('[data-application-message]'); node.textContent = text; node.hidden = !text; node.dataset.kind = loading ? 'loading' : 'error'; }
    async function api(path = '', body) {
      const response = await fetch(endpoint + path,{credentials:'same-origin',cache:'no-store',...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        location.replace('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search + location.hash));
        throw new Error('请重新登录后查看申请。');
      }
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : '申请暂时无法加载，请稍后重试。');
      if (!data.application?.id) throw new Error('未收到申请信息，请重试。');
      application = data.application; permissions = data.permissions || {};
      return data;
    }
    function allowed(key) { return permissions[key] ?? application?.[key] ?? false; }
    function render() {
      if (!application) return;
      const isApplicant = allowed('isApplicant'), applicant = application.applicantName || application.applicant?.name || '';
      const rows = type === 'sponsorship' ? [['支持方式',kinds[application.kind] || '其他'],['详细想法',application.idea],['预计预算',application.budget || '待沟通']] : [['参与想法',application.idea],['可以投入的时间',application.availability || '待沟通']];
      const status = application.claimedBy ? `由 ${application.claimedBy.name} 处理` : '等待管理处理';
      $('[data-application-detail]').innerHTML = `<section class="account-sponsor-receipt"><h3>${isApplicant ? '您的申请' : escape(applicant || '申请详情')}</h3><p class="account-muted">${escape(date(application.updatedAt || application.createdAt))} · ${escape(status)}</p><dl>${rows.map(([label,value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl></section>`;
      $('[data-application-claim-area]').hidden = !allowed('canClaim');
      $('[data-application-conversation]').innerHTML = (application.replies || []).map(reply => `<article class="application-message${(reply.authorRole === 'applicant') === Boolean(isApplicant) ? ' is-own' : ''}"><header><strong class="application-message-author">${escape(reply.authorName)}${reply.authorRole === 'management' ? ' · 管理' : ''}</strong><time class="application-message-time" datetime="${escape(reply.createdAt)}">${escape(date(reply.createdAt))}</time></header><p class="application-message-body">${escape(reply.body)}</p></article>`).join('') || '<p class="account-muted application-conversation-empty">暂无回复，等待管理与您沟通。</p>';
      form.hidden = !allowed('canReply');
      $('[data-application-reply-label]').textContent = isApplicant ? '回复管理' : '回复申请人';
    }
    function disabled(value) { busy = value; for (const element of dialog.querySelectorAll('form button,form textarea,[data-application-claim],[data-application-refresh]')) element.disabled = value; }
    async function refresh() {
      if (busy) return;
      disabled(true); message('正在查看申请…',true);
      try { await api(); render(); message(); }
      catch (error) { message(error.message); }
      finally { disabled(false); }
    }
    $('[data-application-close]').addEventListener('click',() => dialog.close());
    dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close',() => {
      const url = new URL(location.href); url.searchParams.delete('application'); url.searchParams.delete('applicationType');
      history.replaceState(history.state,'',url.pathname + url.search + url.hash);
    });
    $('[data-application-refresh]').addEventListener('click',() => void refresh());
    $('[data-application-claim]').addEventListener('click',async () => {
      if (busy || !allowed('canClaim')) return;
      let claimed = false;
      disabled(true); message();
      try { await api('/claim',{}); render(); claimed = true; }
      catch (error) { message(error.message); }
      finally { disabled(false); if (claimed && dialog.open) form.elements.body.focus(); }
    });
    form.addEventListener('submit',async event => {
      event.preventDefault(); if (busy || !allowed('canReply')) return;
      const body = form.elements.body.value.trim();
      if (!body) { message('请写下您的回复。'); form.elements.body.focus(); return; }
      if ([...body].length > 1500) { message('回复请控制在 1500 字内。'); return; }
      if (!retry || retry.body !== body) retry = {body,requestId:requestId()};
      let replied = false;
      disabled(true); message();
      try { await api('/replies',retry); retry = null; form.reset(); render(); replied = true; }
      catch (error) { message(error.message); }
      finally { disabled(false); if (replied && dialog.open) form.elements.body.focus(); }
    });
    dialog.showModal(); $('#application-review-title').focus();
    await refresh();
  }
  Promise.resolve(globalThis.ZooAccountReady).then(account => start(account || globalThis.ZooAccount?.account)).catch(() => {});
})();
