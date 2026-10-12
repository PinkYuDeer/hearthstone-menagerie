(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const tierLabels = { ordinary:'普通玩家', beta:'最初内测玩家', sponsor:'赞助伙伴', management:'小酒馆管理', developer:'网站开发者', friendship:'友情' };
  const tierQuotaLabels = { ordinary:'0 枚邀请', beta:'2 枚邀请', sponsor:'5 枚邀请', management:'8 枚邀请', developer:'不限量', friendship:'5 枚子邀请码' };
  const animalIcons = { 1:'🦁', 2:'🐘', 3:'🐭', 4:'🦌', 5:'🐢', 6:'🦡', 7:'🦜', 8:'🐱', 9:'🐰', 10:'🦊', 11:'🐻', 12:'🦨', 13:'🐍', 14:'🐵', 15:'🦔', 16:'🦅', 17:'🐺', 18:'🕷️', 19:'🦆', 20:'🐼', 21:'🦔', 22:'🦚', 23:'🦉', 24:'🐓', 25:'🦩' };
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const signedScore = value => Number(value) > 0 ? '+' + score(value) : score(value);
  const date = value => { if (!value) return '—'; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN', { year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' }).format(parsed) : '—'; };
  let account = null, invites = [], statsLoaded = false, statsLoading = false;
  let animals = [], animalsLoaded = false, animalsLoading = false, selectedAnimal = null;
  function notify(text, kind = 'error') { $('account-message').textContent = text; $('account-message').dataset.kind = kind; $('account-message').hidden = !text; }
  function inlineMessage(text, kind = 'error') { $('account-password-message').textContent = text; $('account-password-message').dataset.kind = kind; }
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials:'same-origin', cache:'no-store', ...options, headers:{ 'Content-Type':'application/json', ...options.headers } });
    if (response.status === 401) { location.replace('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search + location.hash)); throw new Error('请重新登录。'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.message || '操作未完成，请稍后重试。');
    return data;
  }
  function post(path, body = {}) { return api(path, { method:'POST', body:JSON.stringify(body) }); }
  function setTab() {
    const raw = location.hash.slice(1), tab = ['account','invites','stats','animals','achievements'].includes(raw) ? raw : 'stats';
    document.querySelectorAll('[data-account-tab]').forEach(link => { if (link.dataset.accountTab === (tab === 'animals' ? 'stats' : tab)) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); });
    ['account','invites','stats','animals','achievements'].forEach(name => { $('account-panel-' + name).hidden = name !== tab; });
    if (tab === 'stats' && account && !statsLoaded) loadStats();
    if (tab === 'animals' && account && !animalsLoaded) loadAnimals();
  }
  function updateAccount() {
    if (!account) return;
    $('account-name').textContent = account.name || '个人主页';
    $('account-since').textContent = '加入动物园 · ' + date(account.createdAt);
    $('account-tier').textContent = account.inviteLabel || tierLabels[account.inviteTier] || '普通玩家';
    $('account-achievements').innerHTML = (Array.isArray(account.achievements) ? account.achievements : []).map(item => `<span class="account-achievement"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z"/></svg>${escape(item.title || item.label || tierLabels[item.id] || item.id)}</span>`).join('');
    renderAchievements();
    $('account-facts').innerHTML = `<div><dt>战网 ID</dt><dd>${escape(account.name)}</dd></div><div><dt>邀请身份</dt><dd>${escape(account.inviteLabel || tierLabels[account.inviteTier] || '普通玩家')}</dd></div><div><dt>加入时间</dt><dd>${escape(date(account.createdAt))}</dd></div>`;
    const setup = Boolean(account.passwordSetupRequired), current = $('account-password-form').elements.currentPassword;
    $('account-current-field').hidden = setup; current.disabled = setup; current.required = !setup;
    $('account-password-title').textContent = setup ? '设置你的登录密码' : '修改密码';
    $('account-password-caption').textContent = setup ? '首次使用账户，请设置只有你知道的密码。' : '更新密码后，使用新密码登录。';
    const developer = account.inviteTier === 'developer', friendshipIssuer = Boolean(account.canIssueFriendship), allowed = developer || account.canInvite || Number(account.inviteLimit) > 0;
    const remaining = developer ? Infinity : Math.max(0, Number(account.remaining) || 0);
    const tab = document.querySelector('[data-account-tab="invites"]'); tab.textContent = allowed ? '邀请码分发' : '邀请码';
    $('account-invites-title').textContent = allowed ? '邀请下一位同伴' : '兑换你的专属邀请';
    $('account-invite-quota').textContent = developer ? '不限量分发' : allowed ? `剩余 ${score(remaining)} / ${score(account.inviteLimit)} 枚` : '普通账户';
    $('account-invite-create').hidden = !allowed || remaining === 0;
    const tierSelect = $('account-invite-form').elements.tier, selectedTier = tierSelect.value;
    const availableTiers = developer ? ['ordinary','beta','sponsor','management','developer'] : ['ordinary'];
    if (friendshipIssuer) availableTiers.splice(1, 0, 'friendship');
    tierSelect.innerHTML = availableTiers.map(tier => `<option value="${tier}">${tierLabels[tier]} · ${tierQuotaLabels[tier]}</option>`).join('');
    tierSelect.value = availableTiers.includes(selectedTier) ? selectedTier : 'ordinary';
    $('account-invite-tier-field').hidden = !developer && !friendshipIssuer; tierSelect.disabled = !developer && !friendshipIssuer;
    $('account-invite-expiry-field').hidden = !developer; $('account-invite-form').elements.expiresAt.disabled = !developer;
    $('account-invite-note').textContent = (developer ? '为不同身份创建邀请，自定义兑换截止时间。' : friendshipIssuer ? '邀请码 7 天内有效。' : '普通邀请码 7 天内有效，每枚可兑换一个账户；接收者不再获得分发次数。') + (friendshipIssuer ? '友情邀请可让对方分发 5 枚普通子邀请码，不授予成就。' : '');
    const expiry = $('account-invite-form').elements.expiresAt;
    if (developer && !expiry.value) { const next = new Date(Date.now() + 7 * 86400000); const local = new Date(next.getTime() - next.getTimezoneOffset() * 60000); expiry.value = local.toISOString().slice(0,16); }
    $('account-invite-list-heading').hidden = !allowed && invites.length === 0;
    $('account-invite-list').hidden = !allowed && invites.length === 0;
    renderInvites();
    if (setup) notify('请先在账户页设置登录密码。', 'success');
  }
  function renderAchievements() {
    const achievements = Array.isArray(account.achievements) ? account.achievements : [];
    const tutorials = [
      { id:'player_tutorial', mode:'player', title:'选手教程毕业认证', icon:'↗', caption:'认识入座、选角与技能登记，完成你的第一场演练。', unlocked:'你已掌握选手的比赛流程。' },
      { id:'judge_tutorial', mode:'judge', title:'裁判教程毕业认证', icon:'✓', caption:'练习技能确认、推进赛程与结算，毕业后解锁裁判身份。', unlocked:'裁判身份已解锁，可以创建和主持赛事。' },
    ];
    $('account-tutorial-achievements').innerHTML = tutorials.map(item => {
      const earned = achievements.find(achievement => achievement.id === item.id);
      return `<article class="account-tutorial-card${earned ? ' is-earned' : ''}"><span class="account-tutorial-icon" aria-hidden="true">${item.icon}</span><div><span class="account-cert-status">${earned ? '已获得' : '待解锁'}</span><h3>${item.title}</h3><p class="account-muted">${earned ? item.unlocked : item.caption}</p></div><div class="account-tutorial-footer">${earned ? `<span class="account-muted">${escape(date(earned.earnedAt))}</span>` : '<span class="account-muted">完成教程后自动认证</span>'}<a class="account-button${earned ? '' : ' account-primary'}" href="/arena?demo=${item.mode}">${earned ? '回顾教程' : '开始教程'}<span aria-hidden="true"> ↗</span></a></div></article>`;
    }).join('');
    const identities = achievements.filter(item => Object.hasOwn(tierLabels, item.id));
    $('account-identity-achievements').innerHTML = identities.length ? identities.map(item => `<article class="account-identity-achievement"><span aria-hidden="true">✦</span><div><h3>${escape(item.title || tierLabels[item.id])}</h3><p class="account-muted">${escape(date(item.earnedAt))} 获得</p></div></article>`).join('') : '<p class="account-empty">还没有身份成就。兑换专属邀请后，身份印记会留在这里。</p>';
  }
  function renderInvites() {
    $('account-invite-count').textContent = invites.length ? `共 ${invites.length} 枚` : '';
    if (!invites.length) { $('account-invite-list').innerHTML = '<p class="account-empty">还没有分发记录。生成后，可在这里复制邀请码或邀请链接。</p>'; return; }
    const statusLabels = {active:'待兑换',used:'已兑换',expired:'已过期',revoked:'已撤回'};
    $('account-invite-list').innerHTML = invites.map(invite => {
      const status = invite.status === 'redeemed' ? 'used' : ['active','used','expired','revoked'].includes(invite.status) ? invite.status : 'expired';
      return `<article class="account-invite"><div><div class="account-invite-title"><strong>${escape(invite.label || tierLabels[invite.tier] || '普通玩家')}</strong><span class="account-status" data-status="${status}">${statusLabels[status]}</span></div><code class="account-invite-code">${escape(invite.code)}</code><p class="account-muted">创建于 ${escape(date(invite.createdAt))} · ${invite.expiresAt ? escape(date(invite.expiresAt)) + ' 到期' : '长期有效'}${invite.redeemedBy ? ' · 已由 ' + escape(typeof invite.redeemedBy === 'object' ? invite.redeemedBy.name : invite.redeemedBy) + ' 兑换' : ''}</p></div><div class="account-invite-actions">${status === 'active' ? `<button type="button" class="account-button" data-invite-copy="${escape(invite.id)}">复制邀请码</button><button type="button" class="account-button" data-invite-link="${escape(invite.id)}">复制邀请链接</button>${invite.canRevoke !== false ? `<button type="button" class="account-button account-danger" data-invite-revoke="${escape(invite.id)}">撤回</button>` : ''}` : ''}</div></article>`;
    }).join('');
  }
  async function refreshAccount() { const data = await api('/api/account'); account = data.account; invites = Array.isArray(data.invites) ? data.invites : []; if (!account) throw new Error('未能读取账户，请重新登录。'); updateAccount(); }
  async function copy(text) {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
    const field = document.createElement('textarea'); field.value = text; field.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.append(field); field.select(); const result = document.execCommand('copy'); field.remove(); if (!result) throw new Error('复制失败，请手动复制邀请码。');
  }
  function skillMarkup(detail) {
    const list = Array.isArray(detail.skillDetails) ? detail.skillDetails : [];
    if (!list.length) return '<p class="account-muted">本局没有技能加减分。</p>';
    return '<ul class="account-skill-list">' + list.map(item => {
      if (typeof item === 'string') return '<li><span>' + escape(item) + '</span></li>';
      const label = item.label || item.name || item.skillName || item.reason || item.description || '技能积分';
      const points = item.score ?? item.points ?? item.delta ?? item.amount;
      return `<li><span>${escape(label)}${item.description && item.description !== label ? ' · ' + escape(item.description) : ''}</span>${points !== undefined ? `<strong>${escape(signedScore(points))}</strong>` : ''}</li>`;
    }).join('') + '</ul>';
  }
  function matchMarkup(match, animalOnly = false) {
    const statuses = {settlement:'已结算',finished:'已结束',completed:'已结束',ended:'已结束',playing:'进行中',postgame:'局后技能',preparation:'赛前准备',draft:'选角中',seating:'入座中',disbanded:'已解散'};
    const role = match.role === 'judge' ? '裁判' : match.role === 'god' ? '上帝' : '选手';
    const details = Array.isArray(match.details) ? match.details : [];
    const animals = (Array.isArray(match.animals) ? match.animals : []).map(item => typeof item === 'string' ? item : item.name || item.animal || item.roleId).filter(Boolean).join('、');
    const url = match.joinCode ? '/arena?r=' + encodeURIComponent(match.joinCode) : '/arena?view=history';
    return `<details class="account-match"><summary><div class="account-match-title"><strong>${escape(match.title || '动物园大乱斗')}</strong><small>${escape(statuses[match.status] || match.status || '赛事记录')} · ${role} · ${escape(score(match.rounds))} 局${!animalOnly && match.place ? ' · 总排名第 ' + escape(match.place) + ' 名' : ''}</small></div><div class="account-match-score"><strong>${escape(score(match.totalScore))}</strong><span>${animalOnly ? '该动物积分' : '累计积分'}</span></div></summary><div class="account-match-content"><div class="account-match-actions">${match.status !== 'disbanded' ? `<a class="account-button" href="${escape(url)}">查看对局</a>` : ''}${animals ? `<span class="account-muted">使用动物：${escape(animals)}</span>` : ''}</div><div class="account-rounds">${details.length ? details.map(detail => `<details class="account-round"><summary><strong>第 ${escape(detail.round)} 局</strong><span>${escape(detail.animal || detail.roleId || '—')}</span><span>${detail.rank ? '第 ' + escape(detail.rank) + ' 名' : '名次未登记'}</span><strong class="account-round-score">${escape(score(detail.finalScore))} 分</strong></summary><div class="account-round-content"><dl class="account-score-breakdown"><div><dt>名次积分</dt><dd>${escape(score(detail.baseScore))}</dd></div><div><dt>技能积分</dt><dd>${escape(signedScore(detail.skillScore))}</dd></div><div><dt>裁判修正</dt><dd>${escape(signedScore(detail.adjustment))}</dd></div></dl>${skillMarkup(detail)}</div></details>`).join('') : '<p class="account-empty">这场比赛暂时没有已结算的单局记录。</p>'}</div></div></details>`;
  }
  async function loadStats() {
    if (statsLoading) return; statsLoading = true; $('account-stats-refresh').disabled = true;
    $('account-panel-stats').setAttribute('aria-busy','true');
    try {
      const data = await api('/api/account/stats'), summary = data.summary || {};
      const values = [['tournaments','参加比赛'],['rounds','完成局数'],['wins','单局夺冠'],['totalScore','累计积分'],['averageScore','平均单局积分']];
      $('account-stats-summary').innerHTML = values.map(([key,label]) => `<div class="account-stat"><strong>${escape(score(summary[key] ?? 0))}</strong><span>${label}</span></div>`).join('');
      const matches = Array.isArray(data.matches) ? data.matches : [];
      $('account-matches').innerHTML = matches.length ? matches.map(match => matchMarkup(match)).join('') : '<p class="account-empty">还没有赛事记录。到对战大厅，开始你的第一场比赛。</p>';
      statsLoaded = true;
      animalsLoaded = false;
    } catch (error) { notify(error.message); $('account-matches').innerHTML = '<p class="account-empty">暂时无法读取赛事记录，请点击刷新统计重试。</p>'; }
    finally { statsLoading = false; $('account-stats-refresh').disabled = false; $('account-panel-stats').setAttribute('aria-busy','false'); }
  }
  function renderAnimals() {
    const key = $('account-animal-sort').value;
    const ordered = [...animals].sort((a,b) => Number(b[key]) - Number(a[key]) || Number(b.uses) - Number(a.uses) || a.roleId - b.roleId);
    $('account-animal-toolbar').hidden = !animals.length;
    $('account-animals-count').textContent = `共 ${animals.length} 种动物 · ${score(animals.reduce((sum,item) => sum + item.uses, 0))} 次出场`;
    $('account-animals').innerHTML = ordered.length ? ordered.map(animal => `<button type="button" class="account-animal account-animal-select" data-animal="${escape(animal.roleId)}" aria-pressed="${animal.roleId === selectedAnimal}" aria-controls="account-animal-history"><span class="account-animal-name"><span aria-hidden="true">${animalIcons[animal.roleId] || '✦'}</span><strong>${escape(animal.name)}</strong><span class="account-animal-uses">${escape(score(animal.uses))} 次出场</span></span><span class="account-animal-metrics"><span><small>夺冠</small><strong>${escape(score(animal.wins))}</strong></span><span><small>累计积分</small><strong>${escape(score(animal.totalScore))}</strong></span><span><small>平均积分</small><strong>${escape(score(animal.averageScore))}</strong></span></span><span class="account-animal-card-footer">${animal.roleId === selectedAnimal ? '正在查看' : '查看使用记录'}<span aria-hidden="true">${animal.roleId === selectedAnimal ? '↓' : '↗'}</span></span></button>`).join('') : '<div class="account-empty"><p>还没有动物出场记录。</p><p>完成一局后，再来看看你的动物战绩。</p><a class="account-button" href="/arena">前往对战大厅</a></div>';
    const selected = animals.find(item => item.roleId === selectedAnimal);
    $('account-animal-history').hidden = !selected;
    if (selected) {
      $('account-animal-history-title').textContent = `${selected.name} · 使用记录`;
      $('account-animal-matches').innerHTML = (selected.matches || []).map(match => matchMarkup(match, true)).join('');
    }
  }
  async function loadAnimals() {
    if (animalsLoading) return;
    animalsLoading = true; $('account-animals-refresh').disabled = true;
    $('account-panel-animals').setAttribute('aria-busy','true');
    $('account-animal-toolbar').hidden = true; $('account-animal-history').hidden = true;
    $('account-animals').innerHTML = '<p class="account-empty" role="status">正在读取动物记录…</p>';
    try {
      const data = await api('/api/account/animals');
      animals = Array.isArray(data.animals) ? data.animals : [];
      if (!animals.some(item => item.roleId === selectedAnimal)) selectedAnimal = null;
      animalsLoaded = true;
      renderAnimals();
    } catch (error) {
      animalsLoaded = false;
      $('account-animals').innerHTML = `<div class="account-empty" role="status"><p>${escape(error.message)}</p><button class="account-button" type="button" data-animals-retry>重新加载</button></div>`;
    } finally {
      animalsLoading = false; $('account-animals-refresh').disabled = false;
      $('account-panel-animals').setAttribute('aria-busy','false');
    }
  }
  $('account-password-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]');
    if (button.disabled) return;
    if (form.elements.password.value !== form.elements.confirmation.value) { inlineMessage('两次输入的密码不一致。'); form.elements.confirmation.focus(); return; }
    button.disabled = true; inlineMessage('正在保存…', 'success');
    try { const data = await post('/api/account/password', {currentPassword:account?.passwordSetupRequired ? '' : form.elements.currentPassword.value, password:form.elements.password.value}); if (data.account) account = data.account; else account.passwordSetupRequired = false; form.reset(); notify(''); updateAccount(); inlineMessage('密码已更新。', 'success'); }
    catch (error) { inlineMessage(error.message); } finally { button.disabled = false; }
  });
  $('account-logout').addEventListener('click', async event => { const button = event.currentTarget; button.disabled = true; try { await post('/api/auth/logout'); location.replace('/auth?returnTo=' + encodeURIComponent('/profile')); } catch (error) { notify(error.message); button.disabled = false; } });
  $('account-invite-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]'); if (button.disabled) return;
    const developer = account?.inviteTier === 'developer', body = {tier:developer || account?.canIssueFriendship ? form.elements.tier.value : 'ordinary'};
    if (developer) { const expiry = new Date(form.elements.expiresAt.value); if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) { notify('兑换截止时间应晚于现在。'); return; } body.expiresAt = expiry.toISOString(); }
    button.disabled = true; notify('');
    try { const data = await post('/api/account/invites', body); await refreshAccount(); if (data.invite && !invites.some(item => item.id === data.invite.id)) { invites.unshift(data.invite); renderInvites(); } notify('邀请码已生成。复制邀请码或邀请链接，发给下一位同伴。', 'success'); }
    catch (error) { notify(error.message); } finally { button.disabled = false; }
  });
  $('account-redeem-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]'); if (button.disabled) return; button.disabled = true; notify('');
    try { const previous = new Set((account.achievements || []).map(item => item.id)), friendshipCount = Number(account.friendshipInviteCount) || 0; const data = await post('/api/account/redeem', {inviteCode:form.elements.inviteCode.value.trim()}); form.reset(); if (data.account) account = data.account; await refreshAccount(); const gained = (account.achievements || []).filter(item => !previous.has(item.id)).map(item => item.title || tierLabels[item.id]).filter(Boolean); notify(Number(account.friendshipInviteCount) > friendshipCount ? '友情邀请已兑换。' : '欢迎，' + (gained.join('、') || tierLabels[account.inviteTier] || '动物园伙伴') + '。专属身份已记录。', 'success'); }
    catch (error) { notify(error.message); } finally { button.disabled = false; }
  });
  $('account-invite-list').addEventListener('click', async event => {
    const button = event.target.closest('[data-invite-copy],[data-invite-link],[data-invite-revoke]'); if (!button || button.disabled) return;
    const id = button.dataset.inviteCopy || button.dataset.inviteLink || button.dataset.inviteRevoke, invite = invites.find(item => item.id === id); if (!invite) return;
    if (button.dataset.inviteRevoke && !confirm('撤回这枚尚未兑换的邀请码？撤回后将无法使用。')) return;
    button.disabled = true;
    try { if (button.dataset.inviteRevoke) { await post('/api/account/invites/' + encodeURIComponent(id) + '/revoke'); await refreshAccount(); notify('邀请码已撤回。', 'success'); } else { const label = invite.tier === 'friendship' ? '小鹿友谊' : invite.label || tierLabels[invite.tier] || '普通玩家', invitation = label + '专属邀请码：' + invite.code; const text = button.dataset.inviteLink ? invitation + '\n点击链接直达：\n' + location.origin + '/auth?redeem=1#invite=' + encodeURIComponent(invite.code) : invitation; await copy(text); notify(button.dataset.inviteLink ? '邀请链接已复制。' : '邀请码已复制。', 'success'); } }
    catch (error) { notify(error.message); } finally { button.disabled = false; }
  });
  $('account-stats-refresh').addEventListener('click', () => loadStats());
  $('account-animals-refresh').addEventListener('click', () => loadAnimals());
  $('account-animal-sort').addEventListener('change', renderAnimals);
  $('account-animals').addEventListener('click', event => {
    if (event.target.closest('[data-animals-retry]')) { loadAnimals(); return; }
    const button = event.target.closest('[data-animal]');
    if (!button) return;
    selectedAnimal = Number(button.dataset.animal); renderAnimals();
    $('account-animals').querySelector(`[data-animal="${selectedAnimal}"]`)?.focus({ preventScroll:true });
    $('account-animal-history').scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
  });
  try { const pending = sessionStorage.getItem('zoo_pending_invite'); if (pending) { $('account-redeem-form').elements.inviteCode.value = pending.slice(0,100); sessionStorage.removeItem('zoo_pending_invite'); } } catch {}
  window.addEventListener('hashchange', setTab); setTab();
  refreshAccount().then(() => { $('account-main').setAttribute('aria-busy','false'); setTab(); }).catch(error => { $('account-main').setAttribute('aria-busy','false'); notify(error.message); });
})();
