(() => {
  'use strict';
  const $ = id => globalThis.ZooProfilePanels?.get(id) || document.getElementById(id);
  const panel = $('account-panel-skins');
  if (!panel) return;
  const effect = globalThis.ZooDimensionalIdentity;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const number = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits:1}).format(Number(value) || 0);
  const key = account => String(account?.id || account?.name || '');
  let context = {account:null,allowed:false,active:false}, owner = '', generation = 0;
  let data = null, controller = null, loading = false, saving = false, pendingSponsor = false, suspended = false;
  effect?.applySettings(panel, {palette:'violet',period:8,intensity:100});
  function status(text, error = false) {
    $('account-skins-status').textContent = text;
    $('account-skins-status').dataset.kind = error ? 'error' : 'normal';
  }
  function active() {
    const viewer = globalThis.ZooAccount?.account;
    return !suspended && context.allowed && context.active && location.hash === '#skins'
      && (!viewer || key(viewer) === owner);
  }
  function preview(id) {
    const name = escape(context.account?.name || '园长');
    if (id === 'starry-god') return `<div class="account-skin-preview dimensional-identity">${effect?.ornamentMarkup('seat') || ''}<span class="account-skin-preview-mark" aria-hidden="true">✦</span><span class="account-skin-preview-name">${effect?.nameMarkup(context.account?.name || '园长') || name}</span></div>`;
    return `<div class="account-skin-preview account-skin-preview-default"><span class="account-skin-preview-mark" aria-hidden="true">Z.</span><span class="account-skin-preview-name">${name}</span></div>`;
  }
  function card(skin) {
    const id = skin.id, starry = id === 'starry-god', locked = !skin.unlocked;
    const selected = data.selectedSkinId === id;
    const description = starry ? '星云流转，星轨环绕。' : '熟悉的名字，轻盈的出场。';
    const stats = skin.stats || {};
    const action = locked
      ? '<span class="account-button account-skin-unlock">前往解锁 <span aria-hidden="true">→</span><span id="account-skin-unlock-hint" class="account-skin-unlock-tooltip" role="tooltip">点击解锁 · 查看赞助伙伴身份</span></span>'
      : `<button class="account-button${selected ? ' account-subtle' : ' account-primary'}" type="button" data-skin-select="${id}" aria-pressed="${selected}"${selected || loading || saving ? ' disabled' : ''}>${selected ? '正在使用' : saving ? '正在保存…' : '使用皮肤'}</button>`;
    const tag = locked ? 'a' : 'article';
    return `<${tag} class="account-skin-card${locked ? ' account-skin-locked' : ''}${selected ? ' is-selected' : ''}" data-skin-id="${id}"${locked ? ' href="#achievements" data-skin-unlock aria-describedby="account-skin-unlock-hint" title="点击解锁 · 查看赞助伙伴身份"' : ''}>
      ${preview(id)}<div class="account-skin-copy"><div class="account-skin-title"><h3>${escape(skin.title)}</h3><span class="account-skin-badge">${locked ? '未解锁' : selected ? '使用中' : '已解锁'}</span></div><p class="account-muted">${description}</p>
      <dl class="account-skin-metrics"><div><dt>已解锁</dt><dd>${number(stats.unlockedUsers)}<span>人</span></dd></div><div><dt>正在使用</dt><dd>${number(stats.equippedUsers)}<span>人</span></dd></div><div><dt>解锁比例</dt><dd>${number(Number(stats.unlockRate) * 100)}<span>%</span></dd></div></dl>
      <div class="account-skin-footer"><span class="account-muted">${locked ? '成为赞助伙伴后解锁' : starry ? '专属星空特效' : '每位园长均可使用'}</span>${action}</div></div></${tag}>`;
  }
  function render() {
    $('account-skins-reload').disabled = loading || saving || !active();
    panel.setAttribute('aria-busy', String(loading || saving));
    if (!data) return;
    const selected = data.skins.find(skin => skin.id === data.selectedSkinId);
    $('account-skins-summary').innerHTML = `<div><dt>我的皮肤</dt><dd>${number(data.summary.unlocked)}<span> / ${number(data.summary.total)} 款</span></dd></div><div><dt>当前展示</dt><dd class="account-skins-current">${escape(selected?.title || '默认皮肤')}</dd></div><div><dt>累计切换</dt><dd>${number(data.summary.switchCount)}<span> 次</span></dd></div>`;
    $('account-skins-grid').innerHTML = data.skins.filter(skin => ['default','starry-god'].includes(skin.id)).map(card).join('') + `<article class="account-skin-card account-skin-creative"><div class="account-skin-preview account-skin-preview-creative"><span class="account-skin-creative-lines" aria-hidden="true">＋</span><span>下一种样子，由你想象</span></div><div class="account-skin-copy"><div class="account-skin-title"><h3>创意投稿</h3><span class="account-skin-badge">共创</span></div><p class="account-muted">把喜欢的配色、主题与动效带到议事厅，让新皮肤从一个念头开始。</p><div class="account-skin-creative-space" aria-hidden="true">✧</div><div class="account-skin-footer"><span class="account-muted">议事厅 · 网站 · 新增</span><a class="account-button account-subtle" href="/discussions?compose=skin">提交创意 <span aria-hidden="true">↗</span></a></div></div></article>`;
    for (const element of $('account-skins-grid').querySelectorAll('.dimensional-identity')) effect?.updateOrbitCount(element, 'seat');
  }
  async function api(path, options) {
    const response = await fetch(path, {credentials:'same-origin',cache:'no-store',...options});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || result.message || '皮肤设置暂时不可用，请稍后重试。');
    return result;
  }
  function belongs(result) {
    return (!result.accountId || result.accountId === context.account?.id)
      && (!result.accountName || result.accountName === context.account?.name);
  }
  async function load() {
    if (!active() || loading || saving) return;
    controller?.abort(); controller = new AbortController();
    const signal = controller.signal, version = ++generation;
    const current = () => !signal.aborted && version === generation && active();
    loading = true; status('正在读取皮肤资产…'); render();
    try {
      const result = await api('/api/account/skins', {signal});
      if (!current()) return;
      if (!belongs(result)) throw new Error('当前登录账户已变化，请刷新个人主页。');
      data = result; status('选择后立即保存，并应用到对局中的展示。');
    } catch (error) { if (current()) status(error.message, true); }
    finally { if (version === generation) { loading = false; render(); } }
  }
  async function select(skinId) {
    const skin = data?.skins.find(item => item.id === skinId);
    if (!active() || loading || saving || !skin?.unlocked || skinId === data.selectedSkinId) return;
    controller?.abort(); controller = new AbortController();
    const signal = controller.signal, version = ++generation, accountName = context.account.name;
    const current = () => !signal.aborted && version === generation && active();
    saving = true; status('正在保存皮肤设置…'); render();
    try {
      const {account:viewer} = await api('/api/auth/me?achievementView=summary', {signal});
      if (!current()) return;
      if (key(viewer) !== owner) throw new Error('当前登录账户已变化，请刷新个人主页。');
      const result = await api('/api/account/skins', {signal,method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({skinId,accountName})});
      if (!current()) return;
      if (!belongs(result)) throw new Error('当前登录账户已变化，请刷新个人主页。');
      data = result; status(`已切换为${skin.title}。`);
      globalThis.dispatchEvent?.(new CustomEvent('zoo:skin-updated', {detail:{accountId:context.account.id,skinId}}));
    } catch (error) { if (current()) status(error.message, true); }
    finally { if (version === generation) { saving = false; render(); } }
  }
  function focusSponsor() {
    if (!pendingSponsor || location.hash !== '#achievements' || !context.allowed) return;
    const achievementPanel = $('account-panel-achievements');
    const sponsor = $('account-identity-achievements')?.querySelector('[data-achievement-id="sponsor"]');
    // Panel lookups intentionally retain detached nodes. Wait for activation to
    // mount the visible achievement panel before consuming the focus request.
    if (!sponsor?.isConnected || !achievementPanel?.isConnected || achievementPanel.hidden) return;
    pendingSponsor = false;
    if (!sponsor.hasAttribute('tabindex')) sponsor.setAttribute('tabindex','-1');
    sponsor.focus({preventScroll:true});
    sponsor.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  $('account-skins-grid').addEventListener('click', event => {
    const unlock = event.target.closest('[data-skin-unlock]');
    if (unlock && context.allowed) {
      event.preventDefault(); pendingSponsor = true; location.hash = 'achievements'; requestAnimationFrame(focusSponsor); return;
    }
    const button = event.target.closest('[data-skin-select]');
    if (button && !button.disabled) void select(button.dataset.skinSelect);
  });
  $('account-skins-reload').addEventListener('click', () => void load());
  globalThis.addEventListener?.('zoo:profile-panels-changed', () => { if (pendingSponsor) requestAnimationFrame(focusSponsor); });
  globalThis.addEventListener?.('pagehide', () => { suspended = true; controller?.abort(); generation++; loading = saving = false; });
  globalThis.addEventListener?.('pageshow', event => { if (event.persisted) { suspended = false; if (active()) void load(); } });
  globalThis.ZooAccountSkins = {
    setContext(value) {
      const nextOwner = key(value.account), changed = nextOwner !== owner || value.allowed !== context.allowed;
      if (!value.active || changed) { controller?.abort(); generation++; loading = saving = false; }
      if (changed) {
        owner = nextOwner; data = null; pendingSponsor = false;
        $('account-skins-summary').innerHTML = ''; $('account-skins-grid').innerHTML = '';
        status(value.allowed ? '打开此页时读取皮肤资产。' : '请在自己的个人主页设置皮肤。');
      }
      const activated = value.active && (!context.active || changed);
      context = value; render();
      if (activated && active()) void load();
    },
  };
})();
