(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const profileQuery = new URLSearchParams(location.search);
  const profilePath = location.pathname.startsWith('/p/');
  const profileIdPath = location.pathname.startsWith('/u/');
  let profileId = (profileQuery.get('id') || '').trim();
  let profileName = (profileQuery.get('name') || '').trim(), publicProfile = profilePath || profileIdPath || profileQuery.has('name') || profileQuery.has('id');
  if (profileIdPath) { try { profileId = decodeURIComponent(location.pathname.slice(3)).trim(); } catch { profileId = ''; } }
  if (profilePath) {
    try { profileName = decodeURIComponent(location.pathname.slice(3)).trim(); }
    catch { profileName = ''; }
  }
  const profileApi = section => publicProfile ? '/api/profile' + (section ? '/' + section : '') + (profileIdPath || profileQuery.has('id') ? '?id=' + encodeURIComponent(profileId) : '?name=' + encodeURIComponent(profileName)) : '/api/account' + (section ? '/' + section : '');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const tierLabels = { ordinary:'内测园长', beta:'初创园长', sponsor:'赞助伙伴', management:'小酒馆管理', founder:'动物园玩法创始人', tavern_founder:'萌友小酒馆创始人', developer:'网站开发者', friendship:'友情' };
  const tierQuotaLabels = { ordinary:'0 枚邀请', beta:'2 枚邀请', sponsor:'5 枚邀请', management:'8 枚邀请', founder:'500 枚邀请', tavern_founder:'99 枚邀请', developer:'不限量', friendship:'5 枚子邀请码' };
  const achievementRenderer = globalThis.ZooAchievementRenderer;
  const { tutorialIcons, achievementStyle, isGameplayAchievement, achievementTitle, medalTitle,
    medalRank, achievementDecoration, achievementIcon, achievementCount, repeatMarkup, rarityAttributes } = achievementRenderer;
  const animalIcons = { 1:'🦁', 2:'🐘', 3:'🐭', 4:'🦌', 5:'🐢', 6:'🦡', 7:'🦜', 8:'🐱', 9:'🐰', 10:'🦊', 11:'🐻', 12:'🦨', 13:'🐍', 14:'🐵', 15:'🦔', 16:'🦅', 17:'🐺', 18:'🕷️', 19:'🦆', 20:'🐼', 21:'🦔', 22:'🦚', 23:'🦉', 24:'🐓', 25:'🦩', 26:'🐡', 27:'🐕', 28:'🐟' };
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const signedScore = value => Number(value) > 0 ? '+' + score(value) : score(value);
  const scoreTone = value => Number(value) > 0 ? 'is-positive' : Number(value) < 0 ? 'is-negative' : '';
  const date = value => { if (!value) return '—'; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN', { year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai' }).format(parsed) : '—'; };
  let account = null, invites = [], statsLoaded = false, statsLoading = false;
  let refreshCoinsEnabled = false;
  let assetWallet = null, assetOwner = '', assetLoadedAt = 0, assetReadVersion = 0, assetRequest = null, assetRedeeming = false;
  let rewardOwner = '', accountOwnerInvalid = false;
  let achievementStats = null, achievementStatsStarted = false;
  const inviteView = { query:'', status:'all', tier:'all', sort:'createdAt', direction:'desc', page:1, size:25, scope:'mine', issuer:'all' };
  const inviteStatusLabels = {active:'待兑换',used:'已兑换',expired:'已过期',revoked:'已撤回'};
  const inviteStatus = invite => invite.status === 'redeemed' ? 'used' : Object.hasOwn(inviteStatusLabels, invite.status) ? invite.status : 'expired';
  const inviteRecipient = invite => typeof invite.redeemedBy === 'object' ? invite.redeemedBy?.name || '' : invite.redeemedBy || '';
  const inviteIssuer = invite => invite.issuerName || (inviteView.scope === 'mine' ? account?.name : '') || '系统邀请';
  const inviteIssuerId = invite => invite.issuerId || '__system__';
  let inviteScopeLoading = false;
  const inviteTierLabel = invite => invite.label || tierLabels[invite.tier] || '内测园长';
  const inviteCollator = new Intl.Collator('zh-CN', { numeric:true, sensitivity:'base' });
  let animals = [], animalsLoaded = false, animalsLoading = false, selectedAnimal = null;
  const matchHistory = { page:1, pageSize:5, total:0, pageCount:1, matches:[], allMatches:null };
  const matchFilters = { score:'scored', role:'all' };
  const achievementView = { page:1, pageSize:9, pageCount:1, total:0, items:[], loaded:false, loading:false };
  let achievementVisibilitySaving = false;
  let privacySaving = false;
  globalThis.addEventListener?.('zoo:divine-office-updated', event => {
    if (!publicProfile && account?.name === event.detail?.name) account.divineOffice = event.detail.divineOffice;
  });
  const hiddenStats = () => publicProfile && account?.privacy?.hideStats === true;
  const hiddenAchievements = () => publicProfile && account?.privacy?.hideAchievements === true;
  const hiddenAchievementIds = () => achievementRenderer.hiddenAchievementIds(account);
  const visibleAchievements = () => achievementRenderer.visibleAchievements(account?.medals ? {...account, achievements:account.medals} : account, { publicProfile, mode:'profile' });
  let messageTimer = null;
  function notify(text, kind = 'error', autoDismiss = false) {
    if (messageTimer !== null) { clearTimeout(messageTimer); messageTimer = null; }
    const message = $('account-message');
    message.dataset.fading = 'false';
    message.textContent = text; message.dataset.kind = kind; message.hidden = !text;
    if (text && autoDismiss) messageTimer = setTimeout(() => {
      message.dataset.fading = 'true';
      messageTimer = setTimeout(() => { message.hidden = true; message.textContent = ''; messageTimer = null; }, 400);
    }, 3000);
  }
  function inlineMessage(text, kind = 'error') { $('account-password-message').textContent = text; $('account-password-message').dataset.kind = kind; $('account-password-message').hidden = !text; }
  const schedulePrestigeMotion = () => achievementRenderer.mount();
  function setPasswordPanel(open, clear = true) {
    $('account-details-panel').hidden = open;
    $('account-password-panel').hidden = !open;
    $('account-password-toggle').setAttribute('aria-expanded', String(open));
    $('account-password-toggle').textContent = account?.passwordSetupRequired ? '设置密码' : '修改密码';
    if (!open) $('account-password-form').reset();
    if (clear) inlineMessage('');
  }
  function renderPrivacy() {
    $('account-privacy-stats').checked = account?.privacy?.hideStats === true;
    $('account-privacy-achievements').checked = account?.privacy?.hideAchievements === true;
    $('account-privacy-god-bureau').checked = account?.privacy?.hideGodBureau === true;
    $('account-privacy-god-bureau-option').hidden = publicProfile || account?.canJudge !== true;
  }
  function renderPublicPrivacy() {
    const statsHidden = hiddenStats();
    $('account-stats-private').hidden = !statsHidden;
    $('account-stats-summary').hidden = statsHidden;
    $('account-stats-refresh').hidden = statsHidden;
    if (statsHidden) $('account-stats-summary').innerHTML = '';
    const achievementsHidden = hiddenAchievements();
    $('account-achievements-private').hidden = !achievementsHidden;
    $('account-achievements-caption').hidden = achievementsHidden;
    $('account-achievements').hidden = achievementsHidden && visibleAchievements().length === 0;
    const identitiesHidden = achievementsHidden || $('account-panel-achievements').dataset.hasIdentity === 'false';
    for (const id of ['account-identity-heading','account-identity-achievements']) $(id).hidden = identitiesHidden;
    for (const id of ['account-tutorial-heading','account-tutorial-achievements']) $(id).hidden = false;
  }
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials:'same-origin', cache:'no-store', ...options, headers:{ 'Content-Type':'application/json', ...options.headers } });
    if (response.status === 401) { location.replace('/auth?returnTo=' + encodeURIComponent(location.pathname + location.search + location.hash)); throw new Error('请重新登录。'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.message || '操作未完成，请稍后重试。');
    return data;
  }
  function post(path, body = {}) {
    if (publicProfile) return Promise.reject(new Error('请在自己的个人主页管理账户。'));
    return api(path, { method:'POST', body:JSON.stringify(body) });
  }
  const assetAccountKey = value => value ? String(value.id || value.name || '') : '';
  let assetProtectionTimer = null, assetProtectionResetRead = '';
  function renderAccountProtection(refreshExpired = false) {
    clearTimeout(assetProtectionTimer); assetProtectionTimer = null;
    const protection = assetWallet?.bankruptcyProtection;
    for (const [period, label, used, limit, reset] of [
      ['daily','日',typeof protection?.usedToday === 'boolean' ? Number(protection.usedToday) : null,1,protection?.nextDailyResetAt],
      ['weekly','周',Number.isSafeInteger(protection?.weeklyUsed) && protection.weeklyUsed >= 0 ? protection.weeklyUsed : null,5,protection?.nextResetAt],
    ]) {
      $(`account-assets-protection-${period}-used`).textContent = `${used ?? '—'} / ${limit} 枚`;
      $(`account-assets-protection-${period}-quota`).setAttribute('aria-label',used === null ? `${label}额度使用情况暂不可用` : `${label}额度已用 ${used} 枚，上限 ${limit} 枚`);
      const seconds = Math.max(0, Math.ceil((Date.parse(reset) - Date.now()) / 1000));
      const days = Math.floor(seconds / 86400), pad = value => String(value).padStart(2,'0');
      $(`account-assets-protection-${period}-reset`).textContent = !Number.isFinite(seconds) ? '重置时间暂不可用'
        : !seconds ? `${label}额度正在更新…` : `距${label}额度重置 ${days ? `${days} 天 ` : ''}${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
    }
    if (!protection || !accountAssetsActive() || document.hidden) return;
    const expired = [protection.nextDailyResetAt,protection.nextResetAt].filter(reset => Number.isFinite(Date.parse(reset)) && Date.parse(reset) <= Date.now());
    const resetKey = expired.join('|');
    if (refreshExpired && resetKey && resetKey !== assetProtectionResetRead && !assetRedeeming && !assetRequest) {
      assetProtectionResetRead = resetKey;
      void loadAccountAssets({force:true,revalidate:true});
      return;
    }
    assetProtectionTimer = setTimeout(() => renderAccountProtection(true),1000);
  }
  function accountRewardsAllowed() {
    const viewer = globalThis.ZooAccount?.account;
    return !publicProfile && !accountOwnerInvalid && Boolean(account)
      && (!viewer || assetAccountKey(viewer) === assetAccountKey(account));
  }
  function accountAssetsAllowed() { return refreshCoinsEnabled && accountRewardsAllowed(); }
  function accountAssetsActive() { return accountAssetsAllowed() && ['#account','#invites'].includes(location.hash); }
  function renderAccountAssets() {
    const currentOwner = assetAccountKey(account);
    if (currentOwner !== rewardOwner) {
      if (rewardOwner) {
        $('account-redeem-form').reset();
        $('account-redeem-message').hidden = true;
      }
      rewardOwner = currentOwner; accountOwnerInvalid = false;
    }
    const allowed = accountAssetsAllowed(), owner = allowed ? assetAccountKey(account) : '';
    if (owner !== assetOwner) {
      assetOwner = owner; assetWallet = null; assetLoadedAt = 0; assetReadVersion++; assetRequest = null;
      assetProtectionResetRead = '';
      $('account-assets-balance').textContent = '—';
      $('account-assets-status').textContent = '打开账户页时读取余额。';
      $('account-coin-receipt').close();
    }
    $('account-assets').hidden = !allowed;
    $('account-rewards-redeem').hidden = !accountRewardsAllowed();
    $('account-assets-reload').disabled = !allowed || assetRedeeming;
    $('account-redeem-submit').disabled = !accountRewardsAllowed() || assetRedeeming;
    $('account-redeem-form').setAttribute('aria-busy', String(assetRedeeming));
    renderAccountProtection();
  }
  function displayAccountWallet(wallet) {
    if (!wallet || !Number.isFinite(Number(wallet.balance))) throw new Error('暂时无法读取余额，请重试。');
    assetWallet = wallet; assetLoadedAt = Date.now();
    $('account-assets-balance').textContent = score(wallet.balance);
    $('account-assets-status').textContent = wallet.daily?.checkedIn ? '今日已签到，明天再来。' : '今日签到可领取 1 枚刷新币。';
    renderAccountProtection();
  }
  globalThis.addEventListener?.('zoo:refresh-coins-updated', event => {
    if (event.detail?.accountId !== account?.id) return;
    assetReadVersion++; assetRequest = null; assetWallet = null; assetLoadedAt = 0;
    if (accountAssetsActive()) void loadAccountAssets({force:true});
  });
  async function revalidateAccountAssetOwner(owner, {requireCoins = true} = {}) {
    const {account:viewer} = await api('/api/auth/me?achievementView=summary');
    if (owner !== assetAccountKey(account) || !accountRewardsAllowed()) return false;
    if (!viewer || assetAccountKey(viewer) !== owner) {
      assetReadVersion++; assetWallet = null; assetLoadedAt = 0;
      accountOwnerInvalid = true; refreshCoinsEnabled = false; renderAccountAssets();
      location.replace(viewer?.id ? '/u/' + encodeURIComponent(viewer.id) + location.hash : viewer?.name ? '/p/' + encodeURIComponent(viewer.name) + location.hash : '/auth?returnTo=' + encodeURIComponent(location.pathname + location.hash));
      return false;
    }
    refreshCoinsEnabled = viewer.refreshCoinsEnabled === true;
    renderAccountAssets();
    return !requireCoins || refreshCoinsEnabled;
  }
  async function loadAccountAssets({force = false, revalidate = false} = {}) {
    renderAccountAssets();
    if (!accountAssetsActive() || assetRedeeming) return;
    if (!force && assetWallet && Date.now() - assetLoadedAt < 60000) return;
    if (!force && assetRequest) return assetRequest;
    const owner = assetOwner, version = ++assetReadVersion;
    const current = () => version === assetReadVersion && !assetRedeeming && owner === assetAccountKey(account) && accountAssetsAllowed();
    $('account-assets').setAttribute('aria-busy','true');
    $('account-assets-status').textContent = '正在读取余额…';
    const request = (async () => {
      try {
        if (revalidate && !await revalidateAccountAssetOwner(owner)) return;
        if (!current()) return;
        const data = await api('/api/account/refresh-coins');
        if (current()) displayAccountWallet(data.wallet);
      } catch (error) { if (current()) $('account-assets-status').textContent = error.message; }
      finally {
        if (version === assetReadVersion) { assetRequest = null; $('account-assets').setAttribute('aria-busy','false'); }
      }
    })();
    assetRequest = request;
    return request;
  }
  function showAccountCoinReceipt(data) {
    const repeated = data.replayed === true, amount = Math.max(0, Number(data.amount) || 0);
    $('account-coin-receipt-title').textContent = repeated ? '这份奖励已领取。' : '好运已到账。';
    $('account-coin-receipt-amount').textContent = repeated ? `已领取 ${score(amount)} 枚` : `+${score(amount)} 枚`;
    $('account-coin-receipt').dataset.replayed = String(repeated);
    $('account-coin-receipt-balances').textContent = repeated ? `当前余额 ${score(data.wallet?.balance ?? data.balance)} 枚` : `${score(data.balanceBefore)} → ${score(data.balance)} 枚`;
    $('account-coin-receipt-note').textContent = repeated ? '同一兑换码的奖励不会重复增加。' : '已存入我的资产，可以在首局抽签后使用。';
    $('account-coin-receipt-close').textContent = repeated ? '知道了' : '收下这份好运';
    if (!$('account-coin-receipt').open) $('account-coin-receipt').showModal();
  }
  async function redeemAccountReward(event) {
    event.preventDefault();
    renderAccountAssets();
    if (!accountRewardsAllowed() || assetRedeeming) return;
    const form = event.currentTarget, code = form.elements.code.value.trim();
    if (!code) { form.elements.code.focus(); return; }
    const owner = assetAccountKey(account);
    assetRedeeming = true; assetReadVersion++; renderAccountAssets();
    const message = $('account-redeem-message'); message.hidden = true;
    notify('');
    try {
      if (!await revalidateAccountAssetOwner(owner, {requireCoins:false})) return;
      const previous = new Set((account.achievements || []).map(item => item.id)), friendshipCount = Number(account.friendshipInviteCount) || 0;
      const data = await post('/api/account/rewards/redeem', {code,expectedAccountId:account.id});
      if (owner !== assetAccountKey(account) || !accountRewardsAllowed()) return;
      if (data.kind === 'refresh_coins') {
        if (!accountAssetsAllowed()) return;
        displayAccountWallet(data.wallet || {balance:data.balance});
        form.reset(); showAccountCoinReceipt(data);
      } else if (data.kind === 'invite' && assetAccountKey(data.account) === owner) {
        account = data.account; updateAccount(); form.reset();
        const gained = (account.achievements || []).filter(item => !previous.has(item.id)).map(item => item.title || tierLabels[item.id]).filter(Boolean);
        notify(Number(account.friendshipInviteCount) > friendshipCount ? '友情邀请已兑换。' : '欢迎，' + (gained.join('、') || tierLabels[account.inviteTier] || '动物园伙伴') + '。专属身份已记录。', 'success');
      } else throw new Error('未能读取兑换结果，请刷新后查看奖励。');
    } catch (error) {
      if (owner === assetAccountKey(account) && accountRewardsAllowed()) { message.textContent = error.message; message.hidden = false; }
    } finally {
      assetRedeeming = false; assetRequest = null; renderAccountAssets();
      $('account-assets').setAttribute('aria-busy','false');
    }
  }
  const achievementInspection = (item, id) => achievementRenderer.inspection(item, id, account);
  function loadAchievementStats() {
    if (!account || hiddenAchievements() || $('account-panel-achievements').hidden || achievementStatsStarted) return;
    achievementStatsStarted = true;
    achievementRenderer.loadStats().then(stats => {
      if (!stats) return;
      achievementStats = stats;
      $('account-achievements').querySelectorAll('[data-achievement-id]').forEach(medal => {
        const rarity = achievementRenderer.achievementRarity({id:medal.dataset.achievementId}, {achievementStats});
        if (rarity) medal.dataset.rarity = rarity.id;
      });
      renderAchievements();
      schedulePrestigeMotion();
    });
  }
  function canDistributeCoins() {
    return accountAssetsAllowed() && Boolean(account.inviteTier === 'developer' || account.identities?.some(identity => (identity.id || identity.tier || identity) === 'developer'));
  }
  function renderAccountTools() {
    renderAccountAssets();
    const allowed = canDistributeCoins();
    $('account-coin-grants').hidden = !allowed;
    $('account-panel-coin-distribution').hidden = !allowed || location.hash !== '#coin-distribution';
    globalThis.ZooCoinDistribution?.setContext({account,allowed,active:allowed && location.hash === '#coin-distribution'});
  }
  function setTab() {
    renderAccountTools();
    $('account-tabs').hidden = publicProfile;
    if (publicProfile) {
      document.querySelectorAll('[data-account-tab]').forEach(link => { link.hidden = true; });
      ['account','invites','stats','animals','achievements','coin-distribution'].forEach(name => { $('account-panel-' + name).hidden = !['stats','achievements'].includes(name); });
      if (account) { renderPublicPrivacy(); schedulePrestigeMotion(); if (!statsLoaded && !hiddenStats()) loadStats(); loadAchievementStats(); loadGameplayAchievements(); }
      return;
    }
    const raw = location.hash.slice(1), allowed = ['account','invites','stats','animals','achievements',...(canDistributeCoins() ? ['coin-distribution'] : [])];
    const tab = allowed.includes(raw) ? raw : 'stats';
    document.querySelectorAll('[data-account-tab]').forEach(link => { link.hidden = link.dataset.accountTab === 'coin-distribution' ? !canDistributeCoins() : publicProfile && ['account','invites'].includes(link.dataset.accountTab); if (link.dataset.accountTab === (tab === 'animals' ? 'stats' : tab)) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); });
    ['account','invites','stats','animals','achievements','coin-distribution'].forEach(name => { $('account-panel-' + name).hidden = name !== tab; });
    if (tab === 'stats' && account && !statsLoaded) loadStats();
    if (tab === 'animals' && account && !animalsLoaded) loadAnimals();
    if (tab === 'achievements' && account) { loadAchievementStats(); loadGameplayAchievements(); }
    if (['account','invites'].includes(tab)) void loadAccountAssets();
    if (account) schedulePrestigeMotion();
  }
  function updateAccount() {
    if (!account) return;
    $('account-name').textContent = account.name || '个人主页';
    $('account-since').textContent = '加入动物园 · ' + date(account.createdAt);
    $('account-tier').title = account.inviteTier === 'founder' ? '开天辟地' : '';
    $('account-tier').textContent = account.inviteLabel || tierLabels[account.inviteTier] || '内测园长';
    const achievements = [...visibleAchievements()].sort((a,b) => medalRank(a.id) - medalRank(b.id)).slice(0,15);
    const medalRows = [[],[],[]];
    achievements.forEach((item,index) => medalRows[[1,2,0][index % 3]].push({item,index}));
    $('account-achievements').innerHTML = achievements.length ? medalRows.map((items,row) => `<div class="account-medal-row" data-medal-row="${row + 1}">${items.reverse().map(({item,index}) => headerMedal(item,index)).join('')}</div>`).join('') : '';
    renderAchievements();
    schedulePrestigeMotion();
    if (publicProfile) { renderPublicPrivacy(); return; }
    $('account-facts').innerHTML = `<div><dt>战网 ID</dt><dd>${escape(account.name)}</dd></div><div><dt>邀请身份</dt><dd>${escape(account.inviteLabel || tierLabels[account.inviteTier] || '内测园长')}</dd></div><div><dt>加入时间</dt><dd>${escape(date(account.createdAt))}</dd></div>`;
    const setup = Boolean(account.passwordSetupRequired), current = $('account-password-form').elements.currentPassword;
    $('account-current-field').hidden = setup; current.disabled = setup; current.required = !setup;
    $('account-password-title').textContent = setup ? '设置你的登录密码' : '修改密码';
    $('account-password-caption').textContent = setup ? '首次使用账户，请设置只有你知道的密码。' : '更新密码后，使用新密码登录。';
    if ($('account-password-panel').hidden) $('account-password-toggle').textContent = setup ? '设置密码' : '修改密码';
    renderPrivacy();
    globalThis.ZooDivineOffice?.renderCard($('account-divine-office'), account);
    const developer = account.inviteTier === 'developer', friendshipIssuer = Boolean(account.canIssueFriendship), allowed = developer || account.canInvite || Number(account.inviteLimit) > 0;
    const remaining = developer ? Infinity : Math.max(0, Number(account.remaining) || 0);
    const tab = document.querySelector('[data-account-tab="invites"]'); tab.textContent = '兑换码';
    renderAccountTools();
    $('account-invites-title').textContent = allowed ? '邀请下一位同伴' : '兑换奖励';
    $('account-invite-quota').textContent = developer ? '不限量分发' : allowed ? `剩余 ${score(remaining)} / ${score(account.inviteLimit)} 枚` : '普通账户';
    const sources = Array.isArray(account.quotaSources) ? account.quotaSources : [];
    const contributionRules = {
      topic_author: { label:'自己的议题被采纳', rate:'+ 1 枚 / 1 次', threshold:1 },
      topic_support: { label:'支持的议题被采纳', rate:'+ 1 枚 / 5 次', threshold:5 },
      comment_author: { label:'留言被议题主采纳', rate:'+ 1 枚 / 3 次', threshold:3 },
    };
    const quotaRows = sources.length ? sources.map(source => {
      const rule = contributionRules[source.id];
      if (rule) {
        const count = Math.max(0, Number(source.count) || 0);
        const amount = `+ ${score(source.amount)} 枚`;
        const detail = `（${rule.rate}） · 已采纳 ${score(count)} 次${rule.threshold > 1 ? `，距下一额度还需 ${score(rule.threshold - count % rule.threshold)} 次` : ''}`;
        return { label:rule.label, amount, detail };
      }
      return {
        label:`${source.label || tierLabels[source.id] || '参与贡献'}${Number(source.count) > 1 ? `（${score(source.count)} 次）` : ''}`,
        amount:source.amount === null ? '不限量' : `+ ${score(source.amount)} 枚`,
        detail:''
      };
    }) : [{label:developer ? '网站开发者' : Number(account.inviteLimit) > 0 ? '总额度' : '尚无分发额度', amount:developer ? '不限量' : Number(account.inviteLimit) > 0 ? `${score(account.inviteLimit)} 枚` : '—', detail:''}];
    const quotaPlainRows = quotaRows.map(row => `${row.label}：${row.amount}${row.detail ? `\n${row.detail}` : ''}`);
    const quotaMarkup = `<strong class="account-quota-tooltip-heading">额度来源</strong>${quotaRows.map(row => `<div class="account-quota-tooltip-row"><span class="account-quota-tooltip-label">${escape(row.label)}</span><span class="account-quota-tooltip-amount">${escape(row.amount)}</span>${row.detail ? `<small class="account-quota-tooltip-detail">${escape(row.detail)}</small>` : ''}</div>`).join('')}<small class="account-quota-tooltip-footer">已分发 ${score(account.issued || 0)} 枚</small>`;
    const quotaSources = $('account-quota-sources');
    quotaSources.textContent = ['额度来源', ...quotaPlainRows, `已分发 ${score(account.issued || 0)} 枚`].join('\n');
    quotaSources.innerHTML = quotaMarkup;
    for (const [id, sourceId, field] of [['account-topic-progress','topic_author','topicAdoptionCount'],['account-support-progress','topic_support','supportAdoptionCount'],['account-comment-progress','comment_author','commentAdoptionCount']]) {
      const source = sources.find(item => item.id === sourceId), rule = contributionRules[sourceId];
      const value = account.collaborationStats?.[field] ?? source?.count;
      $(id).hidden = value === undefined;
      if (value !== undefined) {
        const count = Math.max(0, Number(value) || 0);
        $(id).textContent = `已采纳 ${score(count)} 次 · 已获 ${score(Math.floor(count / rule.threshold))} 额度${rule.threshold > 1 ? ` · 距下一额度还需 ${score(rule.threshold - count % rule.threshold)} 次` : ''}`;
      }
    }
    $('account-invite-create').hidden = !allowed || remaining === 0;
    const tierSelect = $('account-invite-form').elements.tier, selectedTier = tierSelect.value;
    const availableTiers = developer ? ['ordinary','beta','sponsor','management','tavern_founder','founder','developer'] : ['ordinary'];
    if (friendshipIssuer) availableTiers.splice(1, 0, 'friendship');
    tierSelect.innerHTML = availableTiers.map(tier => `<option value="${tier}">${tierLabels[tier]} · ${tierQuotaLabels[tier]}</option>`).join('');
    tierSelect.value = availableTiers.includes(selectedTier) ? selectedTier : 'ordinary';
    $('account-invite-tier-field').hidden = !developer && !friendshipIssuer; tierSelect.disabled = !developer && !friendshipIssuer;
    $('account-invite-expiry-field').hidden = !developer; $('account-invite-form').elements.expiresAt.disabled = !developer;
    $('account-invite-note').textContent = (developer ? '为不同身份创建邀请，自定义兑换截止时间。' : friendshipIssuer ? '邀请码 7 天内有效。' : '普通邀请码 7 天内有效，每枚可兑换一个账户；接收者不再获得分发次数。') + (friendshipIssuer ? '友情邀请可让对方分发 5 枚普通子邀请码，不授予成就。' : '');
    const expiry = $('account-invite-form').elements.expiresAt;
    if (developer && !expiry.value) { const beijing = new Date(Date.now() + 7 * 86400000 + 8 * 3600000); expiry.value = beijing.toISOString().slice(0,16); }
    $('account-invite-list-heading').hidden = !allowed && invites.length === 0;
    $('account-invite-list').hidden = !allowed && invites.length === 0;
    renderInvites();
    if (setup) notify('请先在账户页设置登录密码。', 'success');
  }
  function headerMedal(item, index) {
    const category = tutorialIcons[item.id] ? 'certificates' : isGameplayAchievement(item.id) ? 'gameplay' : 'identity';
    const inspection = achievementInspection(item,'account-co-creator-tooltip-' + escape(item.id)), title = medalTitle(item);
    const count = achievementCount(item), label = `${{identity:'身份成就',certificates:'参赛证书',gameplay:'赛事成就'}[category]} · ${title}${count ? `，累计解锁 ${score(count)} 次` : ''}`;
    const visibility = publicProfile || tutorialIcons[item.id] ? '' : `<button class="account-achievement-visibility account-achievement-medal-toggle" type="button" data-achievement-visibility="${escape(item.id)}" data-hidden="false" aria-label="隐藏${escape(title)}" title="隐藏成就后，将从铭牌移除且仅自己可见。">隐藏</button>`;
    return `<span class="account-achievement${category === 'gameplay' ? ' account-achievement-gameplay' : ''}${achievementStyle(item.id)}${tutorialIcons[item.id] ? ' account-achievement-certified' : ''}${inspection.attributes ? ' account-achievement-inspect' : ''}" data-achievement-id="${escape(item.id)}"${rarityAttributes(item, { achievementStats })} data-achievement-category="${category}" data-medal-index="${index}" aria-label="${escape(label)}"${inspection.attributes || ` title="${escape(title)}"`}>${achievementDecoration(item.id)}<span class="account-achievement-content">${achievementIcon(item.id)}<span class="account-achievement-name">${escape(title)}${repeatMarkup(item)}</span></span>${visibility}${inspection.tooltip}</span>`;
  }
  function syncAchievementVisibility(id) {
    const hiddenIds = hiddenAchievementIds();
    $('account-panel-achievements').querySelectorAll('[data-achievement-id]').forEach(card => {
      if (card.dataset.achievementId !== id) return;
      const hidden = hiddenIds.has(card.dataset.achievementId);
      card.dataset.achievementHidden = String(hidden);
      card.classList.toggle('is-visibility-hidden', hidden);
      const button = card.querySelector('[data-achievement-visibility]');
      if (!button) return;
      button.dataset.hidden = String(hidden);
      button.textContent = hidden ? '显示' : '隐藏';
      button.setAttribute('aria-label', button.textContent + button.getAttribute('aria-label').replace(/^(显示|隐藏)/,''));
      button.setAttribute('title', hidden ? '显示后将重新公开，并可展示在铭牌中。' : '隐藏成就后，将从铭牌移除且仅自己可见。');
    });
    const medals = [...visibleAchievements()].sort((a,b) => medalRank(a.id) - medalRank(b.id)).slice(0,15);
    const wanted = new Set(medals.map(item => item.id)), header = $('account-achievements');
    const existing = new Map();
    header.querySelectorAll('[data-achievement-id]').forEach(medal => {
      if (wanted.has(medal.dataset.achievementId)) existing.set(medal.dataset.achievementId, medal);
      else medal.remove();
    });
    if (medals.length && !header.querySelector('.account-medal-row')) header.innerHTML = [1,2,3].map(row => `<div class="account-medal-row" data-medal-row="${row}"></div>`).join('');
    medals.forEach((item,index) => {
      const medal = existing.get(item.id);
      if (medal) { medal.style.order = -index; return; }
      // Keep existing nodes in place so canvas textures and CSS animations continue.
      const rows = [...header.querySelectorAll('.account-medal-row')];
      const row = rows.sort((a,b) => a.children.length - b.children.length || [1,2,0].indexOf(Number(a.dataset.medalRow) - 1) - [1,2,0].indexOf(Number(b.dataset.medalRow) - 1))[0];
      row.insertAdjacentHTML('beforeend',headerMedal(item,index));
      row.lastElementChild.style.order = -index;
    });
    schedulePrestigeMotion();
  }
  async function setAchievementVisibility(id, hidden) {
    if (publicProfile || !account || !id || achievementVisibilitySaving) return;
    const earned = [...(account.achievements || []), ...(account.medals || []), ...achievementView.items].find(item => item.id === id);
    const title = achievementTitle({ ...(globalThis.ZOO_ACHIEVEMENTS || []).find(item => item.id === id), ...earned, id });
    achievementVisibilitySaving = true;
    try {
      const data = await post('/api/account/achievements/visibility?achievementView=summary', { achievementId:id, hidden });
      if (data.account) account = data.account;
      syncAchievementVisibility(id);
      notify(hidden ? `「${title}」已隐藏，仅自己可见。` : `「${title}」已恢复显示。`, 'success', true);
    } catch (error) {
      notify(error.message);
    } finally { achievementVisibilitySaving = false; }
  }
  function renderAchievements({gameplayOnly = false} = {}) {
    const paged = account?.gameplayAchievementTotal !== undefined;
    const sections = achievementRenderer.render(account, {
      publicProfile, achievementStats, editable:!publicProfile,
      includeHidden:!publicProfile,
      ...(paged ? {gameplayAchievements:achievementView.items} : {gameplayPage:achievementView.page, gameplayPageSize:achievementView.pageSize}),
    });
    if (!gameplayOnly) {
      $('account-tutorial-achievements').innerHTML = sections.tutorial.html;
      $('account-identity-achievements').innerHTML = sections.identity.html;
      $('account-panel-achievements').dataset.hasIdentity = String(sections.identity.items.some(item => item.earned));
    }
    $('account-gameplay-achievements').innerHTML = sections.gameplay.html;
    if (!paged) Object.assign(achievementView, {page:sections.gameplay.page, pageCount:sections.gameplay.pageCount,
      total:sections.gameplay.total, items:sections.gameplay.items.map(item => item.earned), loaded:true});
    const gameplayTotal = paged && !achievementView.loaded ? account.gameplayAchievementTotal : achievementView.total;
    const hideGameplay = hiddenAchievements() || gameplayTotal === 0;
    $('account-gameplay-heading').hidden = $('account-gameplay-achievements').hidden = hideGameplay;
    const pagination = $('account-gameplay-pagination');
    pagination.hidden = hideGameplay || achievementView.pageCount <= 1;
    $('account-gameplay-page-status').textContent = gameplayTotal ? `${(achievementView.page - 1) * achievementView.pageSize + 1}–${Math.min(achievementView.page * achievementView.pageSize, gameplayTotal)} / ${gameplayTotal} 项` : '';
    $('account-gameplay-page-number').textContent = `第 ${achievementView.page} / ${achievementView.pageCount} 页`;
    $('account-gameplay-prev').disabled = achievementView.loading || achievementView.page <= 1;
    $('account-gameplay-next').disabled = achievementView.loading || achievementView.page >= achievementView.pageCount;
    if (paged && !achievementView.loaded && !hideGameplay) $('account-gameplay-achievements').innerHTML = `<p class="account-empty" role="status">${achievementView.loading ? '正在读取赛事成就…' : '暂时无法读取赛事成就。'}${achievementView.loading ? '' : '<button class="account-button" type="button" data-achievements-retry>重试</button>'}</p>`;
  }
  async function loadGameplayAchievements(page = achievementView.page) {
    if (!account || account.gameplayAchievementTotal === undefined || hiddenAchievements() || achievementView.loading
      || (achievementView.loaded && page === achievementView.page)) return;
    achievementView.loading = true;
    $('account-gameplay-achievements').setAttribute('aria-busy','true');
    renderAchievements({gameplayOnly:true});
    try {
      const path = profileApi('gameplay-achievements');
      const data = await api(path + (publicProfile ? '&' : '?') + 'page=' + page);
      Object.assign(achievementView, {items:data.achievements, page:data.page, total:data.total, pageCount:data.pageCount, loaded:true});
    } catch (error) { notify(error.message); }
    finally {
      achievementView.loading = false;
      renderAchievements({gameplayOnly:true});
      schedulePrestigeMotion();
      $('account-gameplay-achievements').setAttribute('aria-busy','false');
    }
  }
  async function changeAchievementPage(page) {
    if (achievementView.loading || page < 1 || page > achievementView.pageCount) return;
    if (account?.gameplayAchievementTotal === undefined) {
      achievementView.page = page;
      renderAchievements({gameplayOnly:true});
      schedulePrestigeMotion();
    } else await loadGameplayAchievements(page);
    $('account-gameplay-page-number').focus({preventScroll:true});
  }
  function visibleInvites() {
    const query = inviteView.query.trim().normalize('NFC').toLocaleLowerCase();
    const rows = invites.filter(invite => (inviteView.status === 'all' || inviteStatus(invite) === inviteView.status)
      && (inviteView.tier === 'all' || invite.tier === inviteView.tier)
      && (inviteView.scope !== 'all' || inviteView.issuer === 'all' || inviteIssuerId(invite) === inviteView.issuer)
      && (!query || [invite.code, inviteIssuer(invite), inviteRecipient(invite), inviteTierLabel(invite), inviteStatusLabels[inviteStatus(invite)]]
        .some(value => String(value || '').normalize('NFC').toLocaleLowerCase().includes(query))));
    const value = invite => inviteView.sort === 'tier' ? inviteTierLabel(invite) : inviteView.sort === 'status' ? inviteStatusLabels[inviteStatus(invite)]
      : inviteView.sort === 'redeemedBy' ? inviteRecipient(invite) : inviteView.sort === 'issuerName' ? inviteIssuer(invite) : invite[inviteView.sort];
    const temporal = ['createdAt','expiresAt','redeemedAt'].includes(inviteView.sort);
    return rows.sort((a,b) => {
      const left = value(a), right = value(b);
      // Keep missing dates and recipients at the end in either direction.
      if (!left || !right) { if (Boolean(left) !== Boolean(right)) return left ? -1 : 1; }
      const order = temporal ? (Date.parse(left) || 0) - (Date.parse(right) || 0) : inviteCollator.compare(String(left || ''), String(right || ''));
      return (inviteView.direction === 'asc' ? order : -order) || inviteCollator.compare(String(a.id), String(b.id));
    });
  }
  function inviteDate(value, empty = '—') {
    return value ? `<time datetime="${escape(value)}">${escape(date(value))}</time>` : empty;
  }
  function renderInvites() {
    const rows = visibleInvites(), pages = Math.max(1, Math.ceil(rows.length / inviteView.size));
    inviteView.page = Math.min(Math.max(1, inviteView.page), pages);
    const developer = account?.inviteTier === 'developer', global = developer && inviteView.scope === 'all';
    $('account-invite-toolbar').hidden = !invites.length && !developer;
    $('account-invite-scope-field').hidden = !developer;
    $('account-invite-scope').value = inviteView.scope;
    $('account-invite-issuer-field').hidden = !global;
    $('account-invite-records-title').textContent = global ? '全站分发记录' : '我的分发记录';
    const issuers = [...new Map(invites.map(invite => [inviteIssuerId(invite), inviteIssuer(invite)])).entries()].sort((a,b) => inviteCollator.compare(a[1],b[1]));
    $('account-invite-issuer-filter').innerHTML = '<option value="all">所有分发人</option>' + issuers.map(([id,name]) => `<option value="${escape(id)}">${escape(name)}</option>`).join('');
    $('account-invite-issuer-filter').value = inviteView.issuer;
    if (global) $('account-invite-list-heading').hidden = $('account-invite-list').hidden = false;
    $('account-invite-count').textContent = invites.length ? rows.length === invites.length ? `共 ${invites.length} 枚` : `筛选 ${rows.length} / ${invites.length} 枚` : '';
    if (!invites.length) { $('account-invite-list').innerHTML = '<p class="account-empty">还没有分发记录。生成后，可在这里复制邀请码或邀请链接。</p>'; return; }
    const columns = [['code','邀请码'],['tier','邀请身份'],['status','状态'],['redeemedBy','兑换人'],['createdAt','创建时间'],['expiresAt','截止时间'],['redeemedAt','兑换时间']];
    if (global) columns.splice(1, 0, ['issuerName','分发人']);
    const headers = columns.map(([key,label]) => `<th scope="col" aria-sort="${inviteView.sort === key ? inviteView.direction === 'asc' ? 'ascending' : 'descending' : 'none'}"><button type="button" data-invite-sort="${key}" aria-label="按${label}排序">${label}<span aria-hidden="true">${inviteView.sort === key ? inviteView.direction === 'asc' ? '↑' : '↓' : '↕'}</span></button></th>`).join('');
    const offset = (inviteView.page - 1) * inviteView.size;
    const body = rows.slice(offset, offset + inviteView.size).map(invite => {
      const status = inviteStatus(invite), recipient = inviteRecipient(invite);
      return `<tr data-invite-row="${escape(invite.id)}"><td><button type="button" class="invite-code-copy" data-invite-code-copy="${escape(invite.id)}" title="点击复制完整邀请码" aria-label="复制完整邀请码"><code class="invite-table-code">${escape(String(invite.code || '').length > 12 ? String(invite.code).slice(0,6) + '…' + String(invite.code).slice(-4) : invite.code)}</code></button></td>${global ? `<td class="invite-recipient" title="${escape(inviteIssuer(invite))}">${escape(inviteIssuer(invite))}</td>` : ''}<td>${escape(inviteTierLabel(invite))}</td><td><span class="account-status" data-status="${status}">${inviteStatusLabels[status]}</span></td><td class="invite-recipient" title="${escape(recipient)}">${escape(recipient || '—')}</td><td>${inviteDate(invite.createdAt)}</td><td>${inviteDate(invite.expiresAt, '长期有效')}</td><td>${inviteDate(invite.redeemedAt)}</td><td><div class="invite-table-actions">${status === 'active' ? `<button type="button" class="account-button" data-invite-copy="${escape(invite.id)}" title="复制邀请码">复制</button><button type="button" class="account-button" data-invite-link="${escape(invite.id)}" title="复制邀请链接">链接</button>` : ''}${status !== 'revoked' && invite.canRevoke === true ? `<button type="button" class="account-button account-danger" data-invite-revoke="${escape(invite.id)}">撤回</button>` : ''}</div></td></tr>`;
    }).join('');
    $('account-invite-list').innerHTML = `<div class="invite-table-scroll" tabindex="0" role="region" aria-label="邀请码分发记录，可横向滚动"><table class="invite-records-table"><caption class="invite-sr-only">${global ? '全站' : '我的'}邀请码分发记录</caption><thead><tr>${headers}<th scope="col">操作</th></tr></thead><tbody>${body || `<tr><td colspan="${global ? 9 : 8}" class="invite-no-results">没有符合条件的记录，试试更改搜索或筛选。</td></tr>`}</tbody></table></div><div class="invite-table-pagination"><span role="status" aria-live="polite">${rows.length ? `${offset + 1}–${Math.min(offset + inviteView.size, rows.length)} / ${rows.length} 条` : '0 条记录'}</span><div><button class="account-button" type="button" data-invite-page="1" ${inviteView.page === 1 ? 'disabled' : ''}>首页</button><button class="account-button" type="button" data-invite-page="${inviteView.page - 1}" ${inviteView.page === 1 ? 'disabled' : ''}>上一页</button><span>第 ${inviteView.page} / ${pages} 页</span><button class="account-button" type="button" data-invite-page="${inviteView.page + 1}" ${inviteView.page === pages ? 'disabled' : ''}>下一页</button><button class="account-button" type="button" data-invite-page="${pages}" ${inviteView.page === pages ? 'disabled' : ''}>末页</button></div></div>`;
  }
  async function refreshAccount() {
    const data = await api(profileApi() + (publicProfile ? '&' : '?') + 'achievementView=summary'); account = data.account;
    if (!account) throw new Error(publicProfile ? '未找到这位园长的个人主页。' : '未能读取账户，请重新登录。');
    const applicationQuery = new URLSearchParams();
    const currentQuery = new URLSearchParams(location.search);
    for (const key of ['application','applicationType']) if (currentQuery.has(key)) applicationQuery.set(key,currentQuery.get(key));
    const destination = (account.id ? '/u/' + encodeURIComponent(account.id) : '/p/' + encodeURIComponent(account.name)) + (applicationQuery.size ? '?' + applicationQuery : '') + location.hash;
    if (location.pathname + location.search + location.hash !== destination) globalThis.history?.replaceState(null, '', destination);
    if (publicProfile) { document.title = account.name + ' · 动物园里有什么？'; updateAccount(); return; }
    invites = Array.isArray(data.invites) ? data.invites : [];
    if (account.inviteTier !== 'developer') { inviteView.scope = 'mine'; inviteView.issuer = 'all'; }
    else if (inviteView.scope === 'all') {
      try { const all = await api('/api/account/invites?scope=all'); invites = Array.isArray(all.invites) ? all.invites : []; }
      catch (error) { inviteView.scope = 'mine'; inviteView.issuer = 'all'; updateAccount(); throw error; }
    }
    updateAccount();
  }
  async function changeInviteScope(scope) {
    if (publicProfile || inviteScopeLoading || account?.inviteTier !== 'developer') return;
    if (!['mine','all'].includes(scope) || scope === inviteView.scope) return;
    inviteScopeLoading = true; $('account-invite-scope').disabled = true; $('account-invite-list').setAttribute('aria-busy','true');
    try {
      const data = await api('/api/account/invites?scope=' + scope);
      invites = Array.isArray(data.invites) ? data.invites : [];
      inviteView.scope = scope; inviteView.issuer = 'all'; inviteView.page = 1; renderInvites();
    } catch (error) { $('account-invite-scope').value = inviteView.scope; notify(error.message); }
    finally { inviteScopeLoading = false; $('account-invite-scope').disabled = false; $('account-invite-list').setAttribute('aria-busy','false'); }
  }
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
    const god = match.role === 'god', judge = match.role === 'judge';
    const sum = key => details.reduce((total, detail) => total + (Number.isFinite(Number(detail[key])) ? Number(detail[key]) : 0), 0);
    const scores = details.map(detail => detail.finalScore).filter(value => typeof value === 'number' && Number.isFinite(value));
    const hasScores = !judge && scores.length > 0;
    const metric = (label,value,tone = '') => `<div><dt>${label}</dt><dd${tone ? ` class="${tone}"` : ''}>${escape(value)}</dd></div>`;
    const scoreLabel = judge ? '赛事执裁' : animalOnly ? '该动物积分' : god ? '共生积分' : '累计积分';
    const skillScore = sum('skillScore') + sum('adjustment');
    const scoreGroup = `<div class="account-match-score-group"><div class="account-match-score"><strong>${judge ? '—' : escape(score(match.totalScore))}</strong><span>${scoreLabel}</span></div>${hasScores ? `<dl class="account-match-metrics">${metric(god ? '共生名次' : '名次积分',score(sum('baseScore')))}${metric('技能奖惩',signedScore(skillScore),scoreTone(skillScore))}</dl>` : ''}</div>`;
    const averageGroup = hasScores ? `<div class="account-match-average-group"><dl class="account-match-average">${metric('场均积分',score(sum('finalScore') / scores.length))}</dl><dl class="account-match-metrics">${metric('单局最高',score(Math.max(...scores)))}${metric('单局最低',score(Math.min(...scores)))}</dl></div>` : '';
    const roleBadge = `<span class="account-match-role${god ? ' is-god' : ''}">${god ? '<span aria-hidden="true">✦</span> 上帝 · 共生' : role}</span>`;
    const animals = (Array.isArray(match.animals) ? match.animals : []).map(item => typeof item === 'string' ? item : item.name || item.animal || item.animalKey).filter(Boolean).join('、');
    const url = match.joinCode ? '/arena?r=' + encodeURIComponent(match.joinCode) : '/arena?view=history';
    return `<details class="account-match${god ? ' account-match-god' : ''}${hasScores ? '' : ' account-match-no-scores'}"><summary><div class="account-match-title"><div class="account-match-name">${roleBadge}<strong>${escape(match.title || '动物园大乱斗')}</strong></div><small>${escape(statuses[match.status] || match.status || '赛事记录')} · ${escape(score(match.rounds))} 局${!animalOnly && match.place ? ' · 总排名' + (match.tied ? '并列' : '') + '第 ' + escape(match.place) + ' 名' : ''}</small></div>${scoreGroup}${averageGroup}</summary><div class="account-match-content"><div class="account-match-actions">${match.status !== 'disbanded' ? `<a class="account-button" href="${escape(url)}">查看对局</a>` : ''}${animals ? `<span class="account-muted">${god ? '借用动物' : '使用动物'}：${escape(animals)}</span>` : ''}</div><div class="account-rounds">${details.length ? details.map(detail => `<details class="account-round"><summary><strong>第 ${escape(detail.round)} 局</strong><span>${escape(detail.animal || detail.roleId || '—')}</span><span>${detail.rank ? (god ? '共生者第 ' : '第 ') + escape(detail.rank) + ' 名' : '名次未登记'}</span><strong class="account-round-score">${escape(score(detail.finalScore))} 分</strong></summary><div class="account-round-content"><dl class="account-score-breakdown"><div><dt>${god ? '共生名次积分' : '名次积分'}</dt><dd>${escape(score(detail.baseScore))}</dd></div><div><dt>${god ? '共生技能积分' : '技能积分'}</dt><dd>${escape(signedScore(detail.skillScore))}</dd></div><div><dt>裁判修正</dt><dd>${escape(signedScore(detail.adjustment))}</dd></div></dl>${skillMarkup(detail)}</div></details>`).join('') : '<p class="account-empty">这场比赛暂时没有已结算的单局记录。</p>'}</div></div></details>`;
  }
  function renderMatchHistory() {
    if (matchHistory.allMatches) {
      const visible = filteredHistory(matchHistory.allMatches, matchFilters);
      matchHistory.total = visible.length;
      matchHistory.pageCount = Math.max(1, Math.ceil(visible.length / matchHistory.pageSize));
      matchHistory.page = Math.min(matchHistory.page, matchHistory.pageCount);
    }
    const {page,pageSize,total,pageCount} = matchHistory;
    const matches = matchHistory.allMatches ? filteredHistory(matchHistory.allMatches, matchFilters).slice((page - 1) * pageSize, page * pageSize) : matchHistory.matches;
    const empty = !matchHistory.participation ? '还没有赛事记录。到对战大厅，开始你的第一场比赛。'
      : matchFilters.role !== 'all' ? `暂无${matchFilters.role === 'god' ? '上帝' : '选手'}${matchFilters.score === 'scored' ? '已计分' : ''}比赛，可切换筛选查看其他记录。`
      : matchFilters.score === 'scored' ? '暂无已计分比赛，可切换为全部比赛查看。' : '暂无比赛记录。';
    $('account-matches').innerHTML = matches.length ? matches.map(match => matchMarkup(match)).join('') : `<p class="account-empty">${empty}</p>`;
    $('account-match-pagination').hidden = publicProfile || pageCount <= 1;
    $('account-match-page-status').textContent = total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} / ${total} 场` : '';
    $('account-match-page-number').textContent = `第 ${page} / ${pageCount} 页`;
    $('account-match-prev').disabled = statsLoading || page <= 1;
    $('account-match-next').disabled = statsLoading || page >= pageCount;
  }
  function filteredHistory(matches, filters) {
    return matches.filter(match => (filters.score === 'all' || Number(match.rounds) > 0) && (filters.role === 'all' || match.role === filters.role));
  }
  async function changeMatchFilters() {
    if (publicProfile || statsLoading) return;
    const filters = {score:$('account-match-scope').value,role:$('account-match-role').value};
    if (!['scored','all'].includes(filters.score) || !['all','player','god'].includes(filters.role)) return;
    if (filters.score === matchFilters.score && filters.role === matchFilters.role) return;
    await loadStats(1, filters);
  }
  async function changeMatchPageSize() {
    if (publicProfile || statsLoading) return;
    const pageSize = Number($('account-match-page-size').value);
    if (![5,10,15].includes(pageSize) || pageSize === matchHistory.pageSize) return;
    await loadStats(1, matchFilters, pageSize);
  }
  async function changeMatchPage(page) {
    if (publicProfile || statsLoading || !Number.isSafeInteger(page) || page < 1 || page > matchHistory.pageCount || page === matchHistory.page) return;
    if (matchHistory.allMatches) { matchHistory.page = page; renderMatchHistory(); }
    else if (!await loadStats(page)) return;
    $('account-match-heading').scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
    $('account-match-page-number').focus({ preventScroll:true });
  }
  function renderStatsSummary(data) {
    const separated = data.roleSummaries && typeof data.roleSummaries === 'object';
    const roles = separated ? ['player', 'god'] : ['all'];
    const titles = {player:'选手战绩',god:'上帝战绩',all:'全部战绩'};
    const icons = {
      player:'<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3M8 17h8"/>',
      god:'<path d="m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7Z"/>',
      all:'<path d="M5 20V10m7 10V4m7 16v-7"/>',
    };
    const metric = (key, label, value, format = 'score', caption = '', hint = '') => {
      const empty = value === null || value === undefined;
      const signed = ['signed', 'signedScore', 'signedPerPerson'].includes(format);
      const rendered = empty ? '—' : signed ? escape(signedScore(value)) : escape(score(value));
      const unit = empty ? '' : format === 'rank' ? '名' : format === 'percent' ? '%' : ['score', 'signedScore'].includes(format) ? '分' : format === 'signedPerPerson' ? '分/人' : '';
      return `<div data-stat-key="${key}"${hint ? ` title="${hint}"` : ''}><dt>${label}</dt><dd><strong${signed && scoreTone(value) ? ` class="${scoreTone(value)}"` : ''}>${rendered}</strong>${unit ? `<span class="account-stat-unit">${unit}</span>` : ''}</dd>${caption ? `<dd class="account-stat-caption">${caption}</dd>` : ''}</div>`;
    };
    const skillImpact = (impact = {}, role) => {
      const samples = Number(impact.samples) || 0;
      const value = (key, number = impact[key], signed = true) => {
        const present = samples > 0 && typeof number === 'number' && Number.isFinite(number);
        const tone = present && signed ? scoreTone(number) : '';
        return `<strong data-impact-key="${key}"${tone ? ` class="${tone}"` : ''}>${present ? escape(signed ? signedScore(number) : score(number)) : '—'}</strong>`;
      };
      const rows = [
        [role === 'god' ? '对共生者' : '对自己效果', 'Self', '场均净收益', role === 'god' ? '上帝借用技能作用于共生者的分数变化' : '自己的动物技能作用于自己的分数变化'],
        [role === 'god' ? '共生者受影响' : '被他人影响', 'Received', '场均受到净影响', role === 'god' ? '共生者受到其他技能（含其自身原生技能）的分数变化' : '自己受到其他来源技能（含上帝借用）的分数变化'],
        ['对其他玩家', 'Opponent', '受影响者人均变化', '自己的技能对其他玩家造成的累计加分、扣分除以受影响人次，同一玩家每局最多计一次'],
      ];
      return `<section class="account-skill-impact" aria-labelledby="account-${role}-impact-title"><header><h4 id="account-${role}-impact-title">技能影响</h4></header><p class="account-impact-caption">自身与受到影响按完整结算局数计算，对其他玩家按受影响人次计算；不含名次积分与裁判修正；缺少完整技能记录的对局不参与均值计算</p><div class="account-impact-groups">${rows.map(([label,key,subtitle,hint]) => {
        const outgoing = key === 'Opponent', prefix = `average${key}${outgoing ? 'PerPerson' : ''}`;
        const component = sign => {
          const field = `${prefix}${sign}`;
          if (Object.hasOwn(impact, field)) return impact[field];
          const prior = impact[`average${key}${sign}`];
          return outgoing ? typeof prior === 'number' && impact.averageOpponentCount > 0 ? prior / impact.averageOpponentCount : null : prior;
        };
        const positive = component('Positive'), negative = component('Negative');
        const net = Object.hasOwn(impact, `${prefix}Net`) ? impact[`${prefix}Net`] : typeof positive === 'number' && typeof negative === 'number' ? positive + negative : null;
        return `<div class="account-impact-group${outgoing ? ' account-impact-outgoing' : ''}" title="${hint}"><header><h5>${label}</h5></header><div class="account-impact-main"><p class="account-impact-subtitle">${subtitle}</p><p class="account-impact-net">${value(`${prefix}Net`, net)}<span>${outgoing ? '分/人' : '分'}</span></p></div><div class="account-impact-details"><p><span>平均加分</span>${value(`${prefix}Positive`, positive)}</p><p><span>平均扣分</span>${value(`${prefix}Negative`, negative)}</p></div>${outgoing ? `<div class="account-skill-reach" title="场均影响其他玩家"><span>场均影响</span><p>${value('averageOpponentCount', impact.averageOpponentCount, false)}<span>人</span></p></div>` : ''}</div>`;
      }).join('')}</div></section>`;
    };
    $('account-stats-summary').innerHTML = roles.map(role => {
      const summary = separated ? data.roleSummaries[role] || {} : data.summary || {};
      const god = role === 'god';
      const hasWinRate = typeof summary.winRate === 'number' && Number.isFinite(summary.winRate);
      const lowWinRate = hasWinRate && summary.winRate < 5;
      const lowTopFourRate = typeof summary.topFourRate === 'number' && Number.isFinite(summary.topFourRate) && summary.topFourRate < 15;
      const lowPlacement = typeof summary.averageRank === 'number' && Number.isFinite(summary.averageRank) && summary.averageRank > 5;
      const impact = summary.skillImpact || {};
      const skillAverage = (key, sampleKey) => impact.samples > 0 && impact[sampleKey] > 0 && typeof impact[key] === 'number' && Number.isFinite(impact[key]) ? impact[key] : null;
      const count = key => `<span data-stat-key="${key}">${escape(score(summary[key] ?? 0))}</span>`;
      const positiveHeadline = () => metric('averageSelfPositiveWhenScoring', '加分对局平均收益', skillAverage('averageSelfPositiveWhenScoring', 'selfPositiveSamples'), 'signedScore', god ? '借用技能 · 加分对局' : '自身技能 · 加分对局', '自身技能产生的正向加分总额 ÷ 产生正向加分的完整结算局数；上帝按借用技能对共生者的收益统计；不含名次积分与裁判修正');
      const negativeHeadline = () => metric('averageOpponentNegativeWhenPenalizing', '扣分时对手平均减益', skillAverage('averageOpponentNegativeWhenPenalizing', 'opponentNegativeSamples'), 'signedPerPerson', '仅计被扣分对手', '自身技能对其他玩家造成的累计扣分 ÷ 被该技能实际扣分的对手人次；同一对手每局最多计一次，不含只获加分、0 分或免疫记录');
      const placement = [
        lowPlacement
          ? metric('totalScore', god ? '共生总积分' : '总积分', summary.totalScore ?? 0, 'score', '累计结算积分', '所有已结算对局的积分总和，包含名次积分、技能奖惩与裁判修正')
          : metric('averageRank', '平均名次', summary.averageRank, 'rank', summary.placementSamples ? `${count('placementSamples')} 局有效名次` : '暂无名次记录'),
        lowTopFourRate
          ? positiveHeadline()
          : metric('topFourRate', '胜率<span class="account-stat-qualifier">前四</span>', summary.topFourRate, 'percent', `${count('topFour')} 次进入前四`, '前四次数 ÷ 已登记有效名次的结算局数'),
        lowWinRate
          ? (lowTopFourRate ? negativeHeadline() : positiveHeadline())
          : hasWinRate ? metric('winRate', '夺冠率', summary.winRate, 'percent', `${count('wins')} 次夺冠`, '夺冠次数 ÷ 已登记有效名次的结算局数') : '',
      ].join('');
      const total = metric('totalScore', god ? '累计共生积分' : '累计积分', summary.totalScore ?? 0);
      const average = metric('averageScore', god ? '场均共生积分' : '场均积分', summary.rounds ? summary.averageScore : null);
      const composition = metric('baseScore', '名次积分', summary.baseScore, 'number') + metric('skillScore', '技能奖惩', summary.skillScore, 'signed', '', '包含动物技能加减分与裁判修正');
      const extremes = metric('highestScore', '单局最高', summary.highestScore, 'number') + metric('lowestScore', '单局最低', summary.lowestScore, 'number');
      return `<section class="account-role-stats" data-stat-role="${role}" aria-labelledby="account-${role}-stats-title"><header class="account-role-stats-heading"><h3 id="account-${role}-stats-title"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[role]}</svg>${titles[role]}</h3><p title="赛事数包含已参与但尚未结算的赛事">${count('tournaments')} 场赛事<span aria-hidden="true"> · </span>${count('rounds')} 局结算</p></header>${god ? '<p class="account-role-context">名次表现按共生者统计</p>' : ''}<dl class="account-role-placements${hasWinRate ? '' : ' account-role-placements-no-wins'}">${placement}</dl><details class="account-role-details"><summary aria-label="${titles[role]}：积分明细与技能影响">积分明细与技能影响<span aria-hidden="true">＋</span></summary><div class="account-role-scores"><div><dl class="account-role-score-main">${total}</dl><dl class="account-role-score-breakdown">${composition}</dl></div><div><dl class="account-role-score-main">${average}</dl><dl class="account-role-score-breakdown">${extremes}</dl></div></div>${skillImpact(summary.skillImpact, role)}</details></section>`;
    }).join('');
  }
  async function loadStats(page = matchHistory.page, filters = matchFilters, pageSize = matchHistory.pageSize) {
    if (!account || statsLoading || hiddenStats()) return; statsLoading = true; $('account-stats-refresh').disabled = true;
    $('account-match-prev').disabled = $('account-match-next').disabled = true;
    $('account-match-scope').disabled = $('account-match-role').disabled = $('account-match-page-size').disabled = true;
    $('account-panel-stats').setAttribute('aria-busy','true');
    const requested = {...filters};
    try {
      const query = new URLSearchParams();
      if (!publicProfile) {
        if (page > 1) query.set('page', page);
        if (pageSize !== 5) query.set('pageSize', pageSize);
        if (requested.score !== 'scored') query.set('score', requested.score);
        if (requested.role !== 'all') query.set('role', requested.role);
      }
      const path = profileApi('stats') + (query.size ? '?' + query : '');
      const data = await api(path), summary = data.summary || {};
      if (publicProfile && data.hidden) {
        account.privacy = {...account.privacy, hideStats:true};
        statsLoaded = true; renderPublicPrivacy(); notify(''); return true;
      }
      renderStatsSummary(data);
      if (!publicProfile) {
        Object.assign(matchFilters, requested);
        const matches = Array.isArray(data.matches) ? data.matches : [];
        matchHistory.participation = Number(summary.tournaments) || matches.length;
        if (data.pagination) Object.assign(matchHistory, data.pagination, {matches,allMatches:null});
        else {
          Object.assign(matchHistory, {matches,allMatches:matches,page,pageSize});
        }
      }
      statsLoaded = true;
      animalsLoaded = false;
      notify('');
      return true;
    } catch (error) { notify(error.message); if (!statsLoaded) $('account-matches').innerHTML = '<p class="account-empty">暂时无法读取赛事记录，请点击刷新统计重试。</p>'; return false; }
    finally {
      statsLoading = false; $('account-stats-refresh').disabled = false;
      $('account-match-scope').disabled = $('account-match-role').disabled = $('account-match-page-size').disabled = false;
      $('account-match-scope').value = matchFilters.score; $('account-match-role').value = matchFilters.role;
      $('account-match-page-size').value = String(matchHistory.pageSize);
      if (!publicProfile && statsLoaded) renderMatchHistory();
      $('account-panel-stats').setAttribute('aria-busy','false');
    }
  }
  function renderAnimals() {
    const key = $('account-animal-sort').value;
    const ordered = [...animals].sort((a,b) => Number(b[key]) - Number(a[key]) || Number(b.uses) - Number(a.uses));
    $('account-animal-toolbar').hidden = !animals.length;
    $('account-animals-count').textContent = `共 ${animals.length} 种动物 · ${score(animals.reduce((sum,item) => sum + item.uses, 0))} 次出场`;
    $('account-animals').innerHTML = ordered.length ? ordered.map(animal => `<button type="button" class="account-animal account-animal-select" data-animal="${escape(animal.animalKey)}" aria-pressed="${animal.animalKey === selectedAnimal}" aria-controls="account-animal-history"><span class="account-animal-name"><span aria-hidden="true">${animalIcons[animal.animalKey] || '✦'}</span><strong>${escape(animal.name)}</strong><span class="account-animal-uses">${escape(score(animal.uses))} 次出场</span></span><span class="account-animal-metrics"><span><small>夺冠</small><strong>${escape(score(animal.wins))}</strong></span><span><small>累计积分</small><strong>${escape(score(animal.totalScore))}</strong></span><span><small>平均积分</small><strong>${escape(score(animal.averageScore))}</strong></span></span><span class="account-animal-card-footer">${animal.animalKey === selectedAnimal ? '正在查看' : '查看使用记录'}<span aria-hidden="true">${animal.animalKey === selectedAnimal ? '↓' : '↗'}</span></span></button>`).join('') : publicProfile ? '<p class="account-empty">这位园长还没有动物出场记录。</p>' : '<div class="account-empty"><p>还没有动物出场记录。</p><p>完成一局后，再来看看你的动物战绩。</p><a class="account-button" href="/arena">前往对战大厅</a></div>';
    const selected = animals.find(item => item.animalKey === selectedAnimal);
    $('account-animal-history').hidden = !selected;
    if (selected) {
      $('account-animal-history-title').textContent = `${selected.name} · 使用记录`;
      $('account-animal-matches').innerHTML = (selected.matches || []).map(match => matchMarkup(match, true)).join('');
    }
  }
  async function loadAnimals() {
    if (publicProfile || !account || animalsLoading) return;
    animalsLoading = true; $('account-animals-refresh').disabled = true;
    $('account-panel-animals').setAttribute('aria-busy','true');
    $('account-animal-toolbar').hidden = true; $('account-animal-history').hidden = true;
    $('account-animals').innerHTML = '<p class="account-empty" role="status">正在读取动物记录…</p>';
    try {
      const data = await api(profileApi('animals'));
      animals = Array.isArray(data.animals) ? data.animals : [];
      if (!animals.some(item => item.animalKey === selectedAnimal)) selectedAnimal = null;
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
  $('account-password-panel').hidden = true;
  const accountLifecycle = globalThis.ZooAccountLifecycle?.create({
    getAccount: () => account,
    isPublic: () => publicProfile,
    post,
    onOpen: () => setPasswordPanel(false),
    onRenamed: data => { account = data.account; location.replace('/profile#account'); },
  });
  $('account-password-toggle').addEventListener('click', () => {
    if (publicProfile || !account || $('account-password-toggle').disabled) return;
    accountLifecycle?.close();
    setPasswordPanel(true);
    $('account-password-form').elements[account.passwordSetupRequired ? 'password' : 'currentPassword'].focus();
  });
  $('account-password-back').addEventListener('click', () => {
    if (publicProfile || !account || $('account-password-back').disabled) return;
    setPasswordPanel(false);
    $('account-password-toggle').focus();
  });
  $('account-privacy-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (publicProfile || !account || privacySaving) return;
    const settings = {hideStats:$('account-privacy-stats').checked,hideAchievements:$('account-privacy-achievements').checked,hideGodBureau:$('account-privacy-god-bureau').checked};
    privacySaving = true;
    for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-god-bureau','account-privacy-save']) $(id).disabled = true;
    const message = $('account-privacy-message'); message.textContent = '正在保存…'; message.dataset.kind = 'success';
    try {
      const data = await post('/api/account/privacy', settings);
      account.privacy = data.account?.privacy || settings;
      renderPrivacy(); message.textContent = '隐私设置已保存。';
    } catch (error) { renderPrivacy(); message.textContent = error.message; message.dataset.kind = 'error'; }
    finally { privacySaving = false; for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-god-bureau','account-privacy-save']) $(id).disabled = false; }
  });
  $('account-password-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]');
    if (publicProfile || !account || button.disabled) return;
    if (form.elements.password.value !== form.elements.confirmation.value) { inlineMessage('两次输入的密码不一致。'); form.elements.confirmation.focus(); return; }
    button.disabled = true; $('account-password-toggle').disabled = true; inlineMessage('正在保存…', 'success');
    try { const data = await post('/api/account/password', {currentPassword:account?.passwordSetupRequired ? '' : form.elements.currentPassword.value, password:form.elements.password.value}); if (data.account) account = data.account; else account.passwordSetupRequired = false; setPasswordPanel(false); notify(''); updateAccount(); inlineMessage('密码已更新。', 'success'); }
    catch (error) { inlineMessage(error.message); } finally { button.disabled = false; $('account-password-toggle').disabled = false; }
  });
  $('account-logout').addEventListener('click', async event => { const button = event.currentTarget; button.disabled = true; try { await post('/api/auth/logout'); location.replace('/auth?returnTo=' + encodeURIComponent('/profile')); } catch (error) { notify(error.message); button.disabled = false; } });
  $('account-invite-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]'); if (button.disabled) return;
    const developer = account?.inviteTier === 'developer', body = {tier:developer || account?.canIssueFriendship ? form.elements.tier.value : 'ordinary'};
    if (developer) { const expiry = new Date(form.elements.expiresAt.value + '+08:00'); if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) { notify('兑换截止时间应晚于现在。'); return; } body.expiresAt = expiry.toISOString(); }
    button.disabled = true; notify('');
    try { const data = await post('/api/account/invites', body); await refreshAccount(); if (data.invite && !invites.some(item => item.id === data.invite.id)) { invites.unshift(data.invite); renderInvites(); } notify('邀请码已生成。复制邀请码或邀请链接，发给下一位同伴。', 'success'); }
    catch (error) { notify(error.message); } finally { button.disabled = false; }
  });
  $('account-redeem-form').addEventListener('submit', redeemAccountReward);
  $('account-assets-reload').addEventListener('click', () => loadAccountAssets({force:true}));
  $('account-assets-help').addEventListener('click', event => {
    const button = event.currentTarget, open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded',String(open));
    $('account-assets-tooltip').dataset.open = String(open);
  });
  $('account-assets-help').parentElement?.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    $('account-assets-help').setAttribute('aria-expanded','false'); $('account-assets-tooltip').dataset.open = 'false';
  });
  const resetAssetTooltip = () => {
    $('account-assets-help').setAttribute('aria-expanded','false');
    delete $('account-assets-tooltip').dataset.open;
  };
  $('account-assets-help').addEventListener('blur', resetAssetTooltip);
  $('account-assets-help').parentElement?.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') resetAssetTooltip();
  });
  $('account-coin-receipt-close').addEventListener('click', () => $('account-coin-receipt').close());
  $('account-coin-receipt').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
  document.addEventListener?.('visibilitychange', () => {
    if (document.hidden) { clearTimeout(assetProtectionTimer); assetProtectionTimer = null; }
    else if (accountAssetsActive()) void loadAccountAssets({force:true,revalidate:true});
  });
  window.addEventListener('pageshow', event => { if (event.persisted && accountAssetsActive()) void loadAccountAssets({force:true,revalidate:true}); });
  $('account-invite-list').addEventListener('click', async event => {
    const sortButton = event.target.closest('[data-invite-sort]');
    if (sortButton?.dataset.inviteSort) {
      const key = sortButton.dataset.inviteSort;
      if (!['code','tier','status','redeemedBy','createdAt','expiresAt','redeemedAt','issuerName'].includes(key)) return;
      inviteView.direction = inviteView.sort === key ? inviteView.direction === 'asc' ? 'desc' : 'asc' : ['createdAt','expiresAt','redeemedAt'].includes(key) ? 'desc' : 'asc';
      inviteView.sort = key; inviteView.page = 1; renderInvites(); return;
    }
    const pageButton = event.target.closest('[data-invite-page]');
    if (pageButton?.dataset.invitePage) { if (!pageButton.disabled) { inviteView.page = Number(pageButton.dataset.invitePage) || 1; renderInvites(); } return; }
    const button = event.target.closest('[data-invite-copy],[data-invite-link],[data-invite-revoke]') || event.target.closest('[data-invite-code-copy]'); if (!button || button.disabled) return;
    const id = button.dataset.inviteCopy || button.dataset.inviteLink || button.dataset.inviteRevoke || button.dataset.inviteCodeCopy, invite = invites.find(item => item.id === id); if (!invite) return;
    if (button.dataset.inviteRevoke && !confirm((invite.status === 'used' || invite.status === 'redeemed') ? '撤回这枚已兑换的邀请码？仅取消接收者由此获得的身份与额度，保留账户及其他权限，并返还你的分发额度。' : '撤回这枚邀请码？撤回后无法兑换，并返还你的分发额度。')) return;
    button.disabled = true;
    try { if (button.dataset.inviteCodeCopy) { await copy(invite.code); notify('完整邀请码已复制。', 'success'); } else if (button.dataset.inviteRevoke) { await post('/api/account/invites/' + encodeURIComponent(id) + '/revoke'); await refreshAccount(); notify('邀请码已撤回，分发额度已返还。', 'success'); } else { const label = invite.tier === 'ordinary' ? '内测' : invite.tier === 'friendship' ? '小鹿友谊' : invite.label || tierLabels[invite.tier] || '内测园长', invitation = label + '专属邀请码：' + invite.code, directUrl = invite.tier === 'ordinary' ? 'web.pinkyudeer.asia/i?=' + encodeURIComponent(invite.code) : location.origin.replace(/^https?:\/\//,'') + '/auth?redeem=1#invite=' + encodeURIComponent(invite.code); const text = button.dataset.inviteLink ? invitation + '\n点击链接直达：\n' + directUrl : invitation; await copy(text); notify(button.dataset.inviteLink ? '邀请链接已复制。' : '邀请码已复制。', 'success'); } }
    catch (error) { notify(error.message); } finally { button.disabled = false; }
  });
  $('account-invite-scope').addEventListener('change', event => changeInviteScope(event.target.value));
  $('account-invite-issuer-filter').addEventListener('change', event => { inviteView.issuer = event.target.value; inviteView.page = 1; renderInvites(); });
  $('account-invite-search').addEventListener('input', event => { inviteView.query = event.target.value; inviteView.page = 1; renderInvites(); });
  $('account-invite-status-filter').addEventListener('change', event => { inviteView.status = event.target.value; inviteView.page = 1; renderInvites(); });
  $('account-invite-tier-filter').addEventListener('change', event => { inviteView.tier = event.target.value; inviteView.page = 1; renderInvites(); });
  $('account-invite-page-size').addEventListener('change', event => { inviteView.size = [25,50,100].includes(Number(event.target.value)) ? Number(event.target.value) : 25; inviteView.page = 1; renderInvites(); });
  $('account-invite-reset').addEventListener('click', () => {
    Object.assign(inviteView, { query:'', status:'all', tier:'all', sort:'createdAt', direction:'desc', page:1, size:25, issuer:'all' });
    $('account-invite-search').value = ''; $('account-invite-status-filter').value = 'all'; $('account-invite-tier-filter').value = 'all'; $('account-invite-page-size').value = '25'; renderInvites();
  });
  $('account-stats-refresh').addEventListener('click', () => loadStats());
  $('account-match-prev').addEventListener('click', () => changeMatchPage(matchHistory.page - 1));
  $('account-match-next').addEventListener('click', () => changeMatchPage(matchHistory.page + 1));
  $('account-match-scope').addEventListener('change', changeMatchFilters);
  $('account-match-role').addEventListener('change', changeMatchFilters);
  $('account-match-page-size').addEventListener('change', changeMatchPageSize);
  $('account-gameplay-prev').addEventListener('click', () => changeAchievementPage(achievementView.page - 1));
  $('account-gameplay-next').addEventListener('click', () => changeAchievementPage(achievementView.page + 1));
  $('account-gameplay-achievements').addEventListener('click', event => {
    if (event.target.closest('[data-achievements-retry]')) loadGameplayAchievements();
  });
  $('account-achievements').addEventListener('click', event => {
    const button = event.target.closest('[data-achievement-visibility]');
    if (!button || publicProfile) return;
    event.preventDefault(); event.stopPropagation();
    const id = button.dataset.achievementVisibility;
    if (id) setAchievementVisibility(id, button.dataset.hidden !== 'true');
  });
  $('account-panel-achievements').addEventListener('click', event => {
    const button = event.target.closest('[data-achievement-visibility]');
    if (!button || publicProfile) return;
    event.preventDefault(); event.stopPropagation();
    const id = button.dataset.achievementVisibility;
    if (id) setAchievementVisibility(id, button.dataset.hidden !== 'true');
  });
  const quotaDialog = $('account-quota-dialog');
  $('account-quota-help').addEventListener('click', () => { if (!quotaDialog.open) quotaDialog.showModal(); });
  $('account-quota-close').addEventListener('click', () => quotaDialog.close());
  quotaDialog.addEventListener('click', event => { if (event.target === quotaDialog) quotaDialog.close(); });
  quotaDialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); quotaDialog.close(); } });
  $('account-animals-refresh').addEventListener('click', () => loadAnimals());
  $('account-animal-sort').addEventListener('change', renderAnimals);
  $('account-animals').addEventListener('click', event => {
    if (event.target.closest('[data-animals-retry]')) { loadAnimals(); return; }
    const button = event.target.closest('[data-animal]');
    if (!button) return;
    selectedAnimal = button.dataset.animal; renderAnimals();
    $('account-animals').querySelector(`[data-animal="${selectedAnimal}"]`)?.focus({ preventScroll:true });
    $('account-animal-history').scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
  });
  async function initializeProfile() {
    const viewer = await (globalThis.ZooAccountReady ?? globalThis.ZooAccount?.account);
    refreshCoinsEnabled = viewer?.refreshCoinsEnabled === true;
    if (publicProfile && (profileId ? viewer?.id === profileId : !profileIdPath && !profileQuery.has('id') && profileName && viewer?.name?.normalize('NFC') === profileName.normalize('NFC'))) publicProfile = false;
    if (publicProfile) {
      $('account-main').dataset.publicProfile = 'true';
      $('account-name').textContent = profileName || '个人主页';
      $('account-eyebrow').textContent = 'PLAYER PROFILE';
      $('account-stats-eyebrow').textContent = '01 / GAMES';
      $('account-stats-title').textContent = '比赛总结';
      ['account-history','account-animal-entry','account-match-heading','account-match-filters','account-matches','account-match-pagination'].forEach(id => { $(id).hidden = true; });
      $('account-animals-eyebrow').textContent = 'ANIMAL ARCHIVE';
      $('account-achievements-title').textContent = '成就与认证';
      $('account-achievements-caption').textContent = '记录园长的参赛证书与身份荣誉，赛事成就在结算确认后自动解锁。';
    } else {
      try { const pending = sessionStorage.getItem('zoo_pending_invite'); if (pending) { $('account-redeem-form').elements.code.value = pending.slice(0,1000); sessionStorage.removeItem('zoo_pending_invite'); } } catch {}
    }
    setTab();
    await refreshAccount();
    $('account-main').setAttribute('aria-busy','false'); setTab();
  }
  window.addEventListener('hashchange', setTab);
  initializeProfile().catch(error => {
    $('account-main').setAttribute('aria-busy','false'); notify(error.message);
    $('account-since').textContent = '暂时无法读取个人资料。';
    $('account-matches').innerHTML = `<p class="account-empty">${escape(error.message)}</p>`;
    $('account-animals').innerHTML = `<p class="account-empty">${escape(error.message)}</p>`;
    $('account-stats-refresh').disabled = $('account-animals-refresh').disabled = true;
  });
})();
