(() => {
  'use strict';
  const kinds = {daily_rewards:'日常内战触发条件发放奖金',tournament_rewards:'组织赛事发放奖金',event_prizes:'赛事奖品与实物赞助',community_giveaways:'社区福利与抽奖',site_operations:'网站与服务器运营',broadcast_content:'直播与内容制作',other:'其他'};
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  function requestId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    // Retry IDs deduplicate mutations; the account cookie authenticates them.
    const bytes = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
    else bytes.forEach((_,index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }
  function time(value) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime())
      ? new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'}).format(parsed) : '';
  }
  function create(config) {
    const $ = suffix => document.getElementById('account-' + config.key + '-' + suffix);
    const dialog = $('dialog'), form = $('form'), entries = document.getElementById('account-identity-achievements');
    if (!dialog || !form || !entries) return;
    const fields = $('fields'), replyForm = $('reply-form'), replyFields = $('reply-fields');
    let application = null, loading = null, busy = null, editing = false, loadFailed = false, formRetry = null, replyRetry = null;
    const publicView = () => document.getElementById('account-main').dataset.publicProfile === 'true';
    function message(text = '', kind = 'error') {
      const node = $('message');
      node.textContent = text; node.dataset.kind = kind; node.hidden = !text;
    }
    function lock(disabled) {
      fields.disabled = disabled; replyFields.disabled = disabled;
      $('edit').disabled = disabled; $('cancel-edit').disabled = disabled;
    }
    function showForm(prefill = false) {
      $('receipt').hidden = true; form.hidden = false; $('public').hidden = true;
      $('cancel-edit').hidden = !application;
      $('submit').textContent = application ? '保存修改' : config.submitLabel;
      if (prefill && application) for (const name of config.fields) form.elements[name].value = application[name] || '';
    }
    function receipt() {
      if (!application) { showForm(); return; }
      editing = false; form.hidden = true; $('receipt').hidden = false;
      for (const name of config.fields) {
        const value = name === 'kind' ? kinds[application.kind] || '其他' : application[name] || '待沟通';
        $('receipt-' + name).textContent = value;
      }
      const updated = application.updatedAt && application.updatedAt !== application.createdAt;
      const label = time(updated ? application.updatedAt : application.createdAt);
      $('submitted-at').textContent = label ? label + (updated ? ' 更新' : ' 提交') : '已提交';
      $('waiting').textContent = application.claimedBy?.name
        ? application.claimedBy.name + ' 已认领此事，您可以在下方继续沟通。' : config.waiting;
      const replies = Array.isArray(application.replies) ? application.replies : [];
      $('conversation').innerHTML = replies.length ? replies.map(reply => {
        const own = reply.authorRole === 'applicant';
        return '<article class="application-message' + (own ? ' is-own' : '') + '"><header><strong class="application-message-author">'
          + escape(own ? '您' : reply.authorName || '管理') + '</strong><time class="application-message-time" datetime="'
          + escape(reply.createdAt) + '">' + escape(time(reply.createdAt) || '时间待确认') + '</time></header><p class="application-message-body">'
          + escape(reply.body) + '</p></article>';
      }).join('') : '<p class="account-muted application-conversation-empty">管理回复后，会显示在这里。</p>';
      replyForm.hidden = application.canReply !== true;
    }
    async function api(path = config.endpoint, payload) {
      const response = await fetch(path,{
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
      const alreadyOpen = dialog.open;
      if (!alreadyOpen) dialog.showModal();
      $('title').focus();
      if (publicView()) {
        form.hidden = true; $('receipt').hidden = true; replyForm.hidden = true;
        $('public').hidden = false; message(); return;
      }
      $('public').hidden = true;
      if (busy) return;
      if (loading) return loading;
      if (alreadyOpen && !loadFailed) return;
      if (application && !editing) receipt(); else showForm();
      lock(true); message('正在查看申请与管理回复…','loading');
      loading = (async () => {
        try {
          const data = await api(); application = data.application || null; loadFailed = false;
          message();
          if (editing) showForm(); else receipt();
        } catch (error) { loadFailed = true; message(error.message); }
        finally { loading = null; lock(Boolean(busy)); }
      })();
      return loading;
    }
    entries.addEventListener('click',event => { if (!event.target.closest('[data-achievement-visibility]') && event.target.closest('[data-' + config.key + '-open]')) void open(); });
    entries.addEventListener('keydown',event => {
      if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('[data-achievement-visibility]') && event.target.closest('[data-' + config.key + '-open]')) { event.preventDefault(); void open(); }
    });
    $('close').addEventListener('click',() => dialog.close());
    dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('cancel',event => { event.preventDefault(); dialog.close(); });
    $('edit').addEventListener('click',() => {
      if (publicView() || busy || loading || !application) return;
      editing = true; message(); showForm(true); form.elements.idea.focus();
    });
    $('cancel-edit').addEventListener('click',() => {
      if (publicView() || busy || loading || !application) return;
      message(); receipt();
    });
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (publicView() || busy || loading || form.hidden) return;
      const payload = Object.fromEntries(config.fields.map(name => [name,form.elements[name].value.trim()]));
      if ((config.key === 'sponsor' && !Object.hasOwn(kinds,payload.kind)) || !payload.idea) {
        message(config.missingMessage); form.elements.idea.focus(); return;
      }
      const optional = config.key === 'sponsor' ? payload.budget : payload.availability;
      if ([...payload.idea].length > 1500 || [...optional].length > 100) { message(config.lengthMessage); return; }
      const fingerprint = JSON.stringify(payload);
      if (!formRetry || formRetry.fingerprint !== fingerprint) formRetry = {fingerprint,id:requestId()};
      busy = 'form'; lock(true); $('submit').textContent = '正在提交…'; message();
      try {
        const data = await api(config.endpoint,{...payload,requestId:formRetry.id});
        if (!data.application?.id) throw new Error('未收到提交确认，请重试。');
        application = data.application; formRetry = null; loadFailed = false;
        form.reset(); receipt();
        if (dialog.open) $('receipt-title').focus();
      } catch (error) { message(error.message); }
      finally { busy = null; lock(false); $('submit').textContent = application ? '保存修改' : config.submitLabel; }
    });
    replyForm.addEventListener('submit',async event => {
      event.preventDefault();
      if (publicView() || busy || loading || replyForm.hidden || application?.canReply !== true) return;
      const body = replyForm.elements.body.value.trim();
      if (!body || [...body].length > 1500) { message('回复请填写 1–1500 字。'); replyForm.elements.body.focus(); return; }
      const fingerprint = JSON.stringify({applicationId:application.id,body});
      if (!replyRetry || replyRetry.fingerprint !== fingerprint) replyRetry = {fingerprint,id:requestId()};
      busy = 'reply'; lock(true); $('reply-submit').textContent = '正在发送…'; message();
      let sent = false;
      try {
        const path = '/api/account/applications/' + config.type + '/' + encodeURIComponent(application.id) + '/replies';
        const data = await api(path,{body,requestId:replyRetry.id});
        if (!data.application?.id) throw new Error('未收到发送确认，请重试。');
        application = data.application; replyRetry = null; replyForm.reset(); receipt(); sent = true;
      } catch (error) { message(error.message); }
      finally {
        busy = null; lock(false); $('reply-submit').textContent = '发送回复';
        if (sent && dialog.open && !replyForm.hidden) replyForm.elements.body.focus();
      }
    });
  }
  globalThis.ZooApplicationDialogs = Object.freeze({create});
  create({
    key:'sponsor',type:'sponsorship',endpoint:'/api/account/sponsorships',fields:['kind','idea','budget'],submitLabel:'提交想法',
    waiting:'相关管理已收到通知，等待回复即可。回复会出现在右上角的小铃铛中。',
    missingMessage:'请选择支持方式，并详细说说您的想法。',
    lengthMessage:'想法请控制在 1500 字内，预算请控制在 100 字内。',
  });
})();
