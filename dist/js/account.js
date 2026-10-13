(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const profileQuery = new URLSearchParams(location.search);
  const profilePath = location.pathname.startsWith('/p/');
  let profileName = (profileQuery.get('name') || '').trim(), publicProfile = profilePath || profileQuery.has('name');
  if (profilePath) {
    try { profileName = decodeURIComponent(location.pathname.slice(3)).trim(); }
    catch { profileName = ''; }
  }
  const profileApi = section => publicProfile ? '/api/profile' + (section ? '/' + section : '') + '?name=' + encodeURIComponent(profileName) : '/api/account' + (section ? '/' + section : '');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const tierLabels = { ordinary:'普通玩家', beta:'初创玩家', sponsor:'赞助伙伴', management:'小酒馆管理', founder:'动物园玩法创始人', tavern_founder:'萌友小酒馆创始人', developer:'网站开发者', friendship:'友情' };
  const tierQuotaLabels = { ordinary:'0 枚邀请', beta:'2 枚邀请', sponsor:'5 枚邀请', management:'8 枚邀请', founder:'500 枚邀请', tavern_founder:'99 枚邀请', developer:'不限量', friendship:'5 枚子邀请码' };
  const roosterAchievements = [
    { id:'true_five_virtues_rooster', title:'真·五德鸡', descriptionLines:['触发条件：以雄鸡在同一局触发文、武、勇、仁加分，且信不扣分。'] },
    { id:'faux_five_virtues_rooster', title:'伪·五德鸡', descriptionLines:['触发条件：以鹦鹉复制或上帝借用雄鸡，在同一局达成五德上限。'] },
    { id:'divine_five_virtues_rooster', title:'神·五德鸡', descriptionLines:['触发条件：真·五德鸡与伪·五德鸡均已达成。'] },
  ];
  const publicGameplayAchievements = [
    { id:'unlucky_mandarin_ducks', title:'苦命鸳鸯', icon:'🦆', descriptionLines:['触发条件：与绑定对象分列第 7、8 名。','双方均可获得，比赛时鸳鸯二人各自 +1 分。'] },
    { id:'flying_together_mandarin_ducks', title:'比翼双飞', icon:'🕊️', descriptionLines:['触发条件：与实际绑定对象同局分列第 1、2 名。','双方均可获得，仅为成就，不额外加分。'] },
    { id:'great_sage_monkey', title:'齐天大圣', icon:'🐵', descriptionLines:['在同一局的猴子竞猜中，全部猜中选手最终名次。'] },
    { id:'stone_monkey', title:'山中石猴', icon:'🐵', descriptionLines:['在同一局的猴子竞猜中，所有名次均未猜中。'] },
  ];
  const tutorialIcons = {
    player_tutorial:'<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
    judge_tutorial:'<path d="M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z"/>',
  };
  const identityIcons = {
    founder:'<path d="m3 7 4 4 5-7 5 7 4-4-2 13H5L3 7Zm3 9h12"/><path d="M10 2h4"/>',
    tavern_founder:'<path d="M4 8h13v9a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8Zm13 2h2a3 3 0 0 1 0 6h-2M7 2v3m4-3v3m4-3v3"/>',
    developer:'<path d="m8 6-5 6 5 6m8-12 5 6-5 6m-3-15-2 18"/>',
    management:'<path d="M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6l-9-4Z"/><path d="m8 12 3 3 5-6"/>',
    sponsor:'<path d="m3 8 4-5h10l4 5-9 13L3 8Zm0 0h18M7 3l5 18 5-18M7 3l5 5 5-5"/>',
    co_creator:'<path d="m14 4 6 6M3 21l5-1L21 7a2.1 2.1 0 0 0-4-4L4 16l-1 5Zm1-5 4 4M3 3h5M3 7h3M14 21h7"/>',
    beta:'<path d="M12 21v-9M12 13C5 14 3 9 3 4c6 0 10 3 9 9Zm0 3c0-5 3-8 9-8 0 6-3 9-9 8Z"/>',
  };
  const certificateTitles = { player_tutorial:'选手证', judge_tutorial:'裁判证' };
  const prestige = { founder:'founder', tavern_founder:'tavern-founder', management:'management', developer:'developer', sponsor:'sponsor', beta:'beta', co_creator:'contributor', true_five_virtues_rooster:'rooster', faux_five_virtues_rooster:'rooster', divine_five_virtues_rooster:'divine' };
  const achievementStyle = id => prestige[id] ? ' account-prestige-' + prestige[id] : '';
  const isGameplayAchievement = id => [...roosterAchievements, ...publicGameplayAchievements].some(item => item.id === id);
  const achievementTitle = item => certificateTitles[item.id] || (item.id === 'beta' || item.id === 'tavern_founder' ? tierLabels[item.id] : '') || item.title || item.label || tierLabels[item.id] || item.id;
  const achievementDescription = item => Array.isArray(item.descriptionLines) ? item.descriptionLines.join('\n') : (item.description || '');
  const identityOrder = ['founder','tavern_founder','developer','management','sponsor','co_creator','beta'];
  const identityRank = id => { const index = identityOrder.indexOf(id); return index < 0 ? identityOrder.length : index; };
  const medalRank = id => tutorialIcons[id] ? identityOrder.length + (id === 'player_tutorial' ? 1 : 2) : isGameplayAchievement(id) ? identityOrder.length + 3 : identityRank(id);
  const identityOpportunities = [
    {id:'management',title:tierLabels.management,hint:'只要有心想要建设萌友小酒馆，联系萌友小酒馆管理沟通即可'},
    {id:'sponsor',title:tierLabels.sponsor,hint:'点击查看赞助方式，填写想法后由管理与您沟通。'},
    {id:'co_creator',title:'共同创作者',hint:'在动物议事厅参与策划，自己的议题被采纳后即可获得'},
  ];
  const matrixAlphabet = [...'012345789ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾗﾘﾙﾚﾛ'];
  const starNodes = (color, count = 5) => Array.from({length:count},() => `<i style="--star-left:${(8 + Math.random() * 84).toFixed(1)}%;--star-top:${(14 + Math.random() * 70).toFixed(1)}%;--star-delay:${(-Math.random() * 4).toFixed(2)}s;--star-duration:${(2.5 + Math.random() * 3.5).toFixed(2)}s;--star-size:${(2 + Math.random() * 2.4).toFixed(1)}px;--star-brightness:${(.35 + Math.random() * .65).toFixed(2)};--star-color:${color}"></i>`).join('');
  const chainDuration = kind => kind === 'co_creator' ? 7.5 : 12;
  function starChainMarkup(kind) {
    const bends = kind === 'co_creator' ? 2 + Math.floor(Math.random() * 5) : 1 + Math.floor(Math.random() * 3);
    const count = bends + 2, phase = Math.floor(Math.random() * 2), step = 380 / (count - 1);
    const points = Array.from({length:count},(_,index) => ({
      x:10 + index * step + (index > 0 && index < count - 1 ? (Math.random() - .5) * step * .32 : 0),
      y:(index + phase) % 2 ? 72 + Math.random() * 28 : 20 + Math.random() * 28,
    }));
    const vertexStart = kind === 'co_creator' ? 0 : chainDuration(kind) * .06, lineStart = vertexStart + .3;
    const segmentTime = (chainDuration(kind) * (kind === 'co_creator' ? .72 : .64) - lineStart) / (count - 1);
    const lines = points.slice(1).map((point,index) => `<path d="M${points[index].x.toFixed(1)} ${points[index].y.toFixed(1)}L${point.x.toFixed(1)} ${point.y.toFixed(1)}" pathLength="1" style="--segment-delay:${(lineStart + index * segmentTime).toFixed(2)}s;--segment-duration:${segmentTime.toFixed(2)}s"/>`).join('');
    const vertices = points.map((point,index) => `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${index === 0 || index === count - 1 ? '2.8' : '2.2'}" style="--vertex-delay:${(index === 0 ? vertexStart : lineStart + index * segmentTime).toFixed(2)}s"/>`).join('');
    return lines + vertices;
  }
  const starChainDecoration = kind => `<span class="account-prestige-effect account-star-chain" data-random-chain="${kind}" style="--chain-duration:${chainDuration(kind)}s" aria-hidden="true"><svg viewBox="0 0 400 120" preserveAspectRatio="none">${starChainMarkup(kind)}</svg>${kind === 'co_creator' ? `<span class="account-shift-stars">${starNodes('#e1bcff')}</span>` : ''}</span>`;
  const achievementDecoration = id => {
    if (id === 'developer') return `<span class="account-matrix-code" aria-hidden="true">${Array.from({length:28},(_,index) => {
      const stream = Array.from({length:18 + Math.floor(Math.random() * 39)},() => matrixAlphabet[Math.floor(Math.random() * matrixAlphabet.length)]).join('\n') + '\n';
      return `<span style="--matrix-left:${((index + Math.random() * .8) / 28 * 100).toFixed(2)}%;--matrix-top:${(-85 + Math.random() * 60).toFixed(1)}%;--matrix-duration:${(2.8 + Math.random() * 5.2).toFixed(2)}s;--matrix-delay:${(-Math.random() * 16).toFixed(2)}s;--matrix-size:${(7 + Math.random() * 8).toFixed(1)}px;--matrix-opacity:${(.25 + Math.random() * .55).toFixed(2)}">${stream.repeat(2)}</span>`;
    }).join('')}</span>`;
    if (id === 'founder' || id === 'tavern_founder') return `<span class="account-prestige-effect account-material-surface account-plush-surface" aria-hidden="true"><span class="account-plush-fallback"></span><canvas class="account-material-canvas" data-material="${id === 'founder' ? 'plush-iridescent' : 'plush-champagne'}"></canvas></span>`;
    if (id === 'management') return '<span class="account-prestige-effect account-gold-sweep account-material-surface account-rigid-surface" aria-hidden="true"><b class="account-metal-highlight"></b><canvas class="account-material-canvas" data-material="brushed-gold"></canvas></span>';
    if (id === 'co_creator') return starChainDecoration('co_creator');
    if (id === 'sponsor') return '<span class="account-prestige-effect account-liquid-surface account-material-surface" aria-hidden="true"><span></span><span></span><canvas class="account-material-canvas" data-material="liquid-gold"></canvas></span>';
    if (id === 'beta') return starChainDecoration('beta');
    return '';
  };
  const achievementIcon = id => `<svg viewBox="0 0 24 24" aria-hidden="true"${identityIcons[id] ? ` data-identity-icon="${id}"` : ''}>${tutorialIcons[id] || identityIcons[id] || '<path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z"/>'}</svg>`;
  const animalIcons = { 1:'🦁', 2:'🐘', 3:'🐭', 4:'🦌', 5:'🐢', 6:'🦡', 7:'🦜', 8:'🐱', 9:'🐰', 10:'🦊', 11:'🐻', 12:'🦨', 13:'🐍', 14:'🐵', 15:'🦔', 16:'🦅', 17:'🐺', 18:'🕷️', 19:'🦆', 20:'🐼', 21:'🦔', 22:'🦚', 23:'🦉', 24:'🐓', 25:'🦩' };
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const signedScore = value => Number(value) > 0 ? '+' + score(value) : score(value);
  const date = value => { if (!value) return '—'; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN', { year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' }).format(parsed) : '—'; };
  let account = null, invites = [], statsLoaded = false, statsLoading = false;
  const inviteView = { query:'', status:'all', tier:'all', sort:'createdAt', direction:'desc', page:1, size:25, scope:'mine', issuer:'all' };
  const inviteStatusLabels = {active:'待兑换',used:'已兑换',expired:'已过期',revoked:'已撤回'};
  const inviteStatus = invite => invite.status === 'redeemed' ? 'used' : Object.hasOwn(inviteStatusLabels, invite.status) ? invite.status : 'expired';
  const inviteRecipient = invite => typeof invite.redeemedBy === 'object' ? invite.redeemedBy?.name || '' : invite.redeemedBy || '';
  const inviteIssuer = invite => invite.issuerName || (inviteView.scope === 'mine' ? account?.name : '') || '系统邀请';
  const inviteIssuerId = invite => invite.issuerId || '__system__';
  let inviteScopeLoading = false;
  const inviteTierLabel = invite => invite.label || tierLabels[invite.tier] || '普通玩家';
  const inviteCollator = new Intl.Collator('zh-CN', { numeric:true, sensitivity:'base' });
  let animals = [], animalsLoaded = false, animalsLoading = false, selectedAnimal = null;
  const matchHistory = { page:1, pageSize:10, total:0, pageCount:1, matches:[], allMatches:null };
  const matchFilters = { score:'scored', role:'all' };
  const prestigeMotionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const prestigeMatrixAnimations = new Map();
  let privacySaving = false;
  const hiddenStats = () => publicProfile && account?.privacy?.hideStats === true;
  const hiddenAchievements = () => publicProfile && account?.privacy?.hideAchievements === true;
  const visibleAchievements = () => (Array.isArray(account?.achievements) ? account.achievements : []).filter(item => !hiddenAchievements() || Object.hasOwn(tutorialIcons, item.id));
  function notify(text, kind = 'error') { $('account-message').textContent = text; $('account-message').dataset.kind = kind; $('account-message').hidden = !text; }
  function inlineMessage(text, kind = 'error') { $('account-password-message').textContent = text; $('account-password-message').dataset.kind = kind; $('account-password-message').hidden = !text; }
  function placePrestigeStar(star, shiftOnly = false) {
    const teleport = !shiftOnly || Number(globalThis.getComputedStyle?.(star).opacity || 0) < .05;
    if (teleport) star.style.transition = 'none';
    star.style.setProperty('--star-left', (8 + Math.random() * 84).toFixed(1) + '%');
    star.style.setProperty('--star-top', (14 + Math.random() * 70).toFixed(1) + '%');
    if (!shiftOnly) {
      star.style.setProperty('--star-size', (2 + Math.random() * 2.4).toFixed(1) + 'px');
      star.style.setProperty('--star-brightness', (.35 + Math.random() * .65).toFixed(2));
    }
    if (teleport) {
      // Commit the hidden position before restoring movement for the next chain cycle.
      void star.offsetWidth;
      star.style.removeProperty('transition');
    }
  }
  function stopPrestigeMatrixMotion() {
    prestigeMatrixAnimations.forEach((animation,stream) => {
      animation.onfinish = null;
      animation.cancel();
      delete stream.dataset.prestigeMotionBound;
      stream.style.removeProperty('animation');
    });
    prestigeMatrixAnimations.clear();
  }
  function schedulePrestigeMotion() {
    stopPrestigeMatrixMotion();
    globalThis.ZooPrestigeMaterials?.mount(document.querySelectorAll?.('.account-material-canvas') || []);
    if (typeof document?.querySelectorAll !== 'function' || prestigeMotionPreference?.matches || document.hidden) return;
    const bindIteration = (element, animationName, callback) => {
      if (element.dataset.prestigeMotionBound) return;
      element.dataset.prestigeMotionBound = 'true';
      element.addEventListener('animationiteration', event => { if (event.animationName === animationName && event.target === element) callback(); });
    };
    document.querySelectorAll('[data-random-stars] i, .account-shift-stars i').forEach(star => {
      bindIteration(star, 'account-star-fade', () => placePrestigeStar(star));
    });
    document.querySelectorAll('[data-random-chain]').forEach(chain => {
      const svg = chain.querySelector('svg');
      const cycleName = chain.dataset.randomChain === 'co_creator' ? 'account-contributor-chain-cycle' : 'account-chain-cycle';
      if (svg) bindIteration(svg, cycleName, () => {
        svg.innerHTML = starChainMarkup(chain.dataset.randomChain);
        chain.style.setProperty('--chain-hue', (-12 + Math.random() * 28).toFixed(1) + 'deg');
        chain.querySelectorAll('.account-shift-stars i').forEach(star => placePrestigeStar(star, true));
      });
    });
    document.querySelectorAll('.account-matrix-code>span').forEach(stream => {
      if (stream.dataset.prestigeMotionBound || typeof stream.animate !== 'function' || stream.closest('[hidden]')) return;
      stream.dataset.prestigeMotionBound = 'true';
      stream.style.animation = 'none';
      const fall = (initial = false) => {
        if (!stream.isConnected || prestigeMotionPreference?.matches || document.hidden || stream.closest('[hidden]')) {
          delete stream.dataset.prestigeMotionBound;
          return;
        }
        const count = 8 + Math.floor(Math.random() * 36), size = 7 + Math.random() * 13;
        const text = Array.from({length:count},() => matrixAlphabet[Math.floor(Math.random() * matrixAlphabet.length)]).join('\n');
        const opacity = .2 + Math.random() * .65, duration = 2800 + Math.random() * 5200;
        stream.textContent = text;
        stream.style.setProperty('--matrix-left', (Math.random() * 98).toFixed(2) + '%');
        stream.style.setProperty('--matrix-size', size.toFixed(1) + 'px');
        stream.style.setProperty('--matrix-opacity', opacity.toFixed(2));
        const animation = stream.animate([
          {transform:'translateY(-100%)',opacity:0},
          {transform:'translateY(-88%)',opacity,offset:.12},
          {transform:`translateY(${stream.parentElement.clientHeight + 24}px)`,opacity:0},
        ], {duration,easing:'linear'});
        prestigeMatrixAnimations.set(stream,animation);
        if (initial) animation.currentTime = Math.random() * duration;
        animation.onfinish = () => { prestigeMatrixAnimations.delete(stream); fall(); };
      };
      fall(true);
    });
  }
  function setPasswordPanel(open, clear = true) {
    $('account-password-panel').hidden = !open;
    $('account-password-toggle').setAttribute('aria-expanded', String(open));
    $('account-password-toggle').textContent = open ? '收起' : account?.passwordSetupRequired ? '设置密码' : '修改密码';
    if (!open) $('account-password-form').reset();
    if (clear) inlineMessage('');
  }
  function renderPrivacy() {
    $('account-privacy-stats').checked = account?.privacy?.hideStats === true;
    $('account-privacy-achievements').checked = account?.privacy?.hideAchievements === true;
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
  function coCreatorSummary(item) {
    const stats = account.collaborationStats || {};
    return `议题被采纳：${score(item.topicAdoptionCount ?? stats.topicAdoptionCount ?? 0)} 次\n评论被采纳：${score(item.commentAdoptionCount ?? stats.commentAdoptionCount ?? 0)} 次`;
  }
  function achievementInspection(item, id) {
    if (item.id === 'founder') { const founderId = id.replace('co-creator', 'founder'); return {attributes:` title="开天辟地" tabindex="0" aria-describedby="${founderId}"`,tooltip:`<span class="account-quota-tooltip" id="${founderId}" role="tooltip">开天辟地</span>`}; }
    const gameplay = [...roosterAchievements, ...publicGameplayAchievements].find(achievement => achievement.id === item.id);
    if (gameplay) return { attributes:` title="${escape(achievementDescription(gameplay))}"`, tooltip:'' };
    if (item.id !== 'co_creator') return {attributes:'',tooltip:''};
    return {attributes:` tabindex="0" aria-describedby="${id}"`,tooltip:`<span class="account-quota-tooltip" id="${id}" role="tooltip">${escape(coCreatorSummary(item))}</span>`};
  }
  function setTab() {
    $('account-tabs').hidden = publicProfile;
    if (publicProfile) {
      document.querySelectorAll('[data-account-tab]').forEach(link => { link.hidden = true; });
      ['account','invites','stats','animals','achievements'].forEach(name => { $('account-panel-' + name).hidden = !['stats','achievements'].includes(name); });
      if (account) { renderPublicPrivacy(); schedulePrestigeMotion(); if (!statsLoaded && !hiddenStats()) loadStats(); }
      return;
    }
    const raw = location.hash.slice(1), allowed = ['account','invites','stats','animals','achievements'];
    const tab = allowed.includes(raw) ? raw : 'stats';
    document.querySelectorAll('[data-account-tab]').forEach(link => { link.hidden = publicProfile && ['account','invites'].includes(link.dataset.accountTab); if (link.dataset.accountTab === (tab === 'animals' ? 'stats' : tab)) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); });
    ['account','invites','stats','animals','achievements'].forEach(name => { $('account-panel-' + name).hidden = name !== tab; });
    if (tab === 'stats' && account && !statsLoaded) loadStats();
    if (tab === 'animals' && account && !animalsLoaded) loadAnimals();
    if (account) schedulePrestigeMotion();
  }
  function updateAccount() {
    if (!account) return;
    $('account-name').textContent = account.name || '个人主页';
    $('account-since').textContent = '加入动物园 · ' + date(account.createdAt);
    $('account-tier').title = account.inviteTier === 'founder' ? '开天辟地' : '';
    $('account-tier').textContent = account.inviteLabel || tierLabels[account.inviteTier] || '普通玩家';
    const achievements = [...visibleAchievements()].sort((a,b) => medalRank(a.id) - medalRank(b.id)).slice(0,15);
    const medalRows = [[],[],[]], categoryLabels = {identity:'身份成就',certificates:'参赛证书',gameplay:'赛事成就'};
    achievements.forEach((item,index) => medalRows[[1,2,0][index % 3]].push({item,index}));
    $('account-achievements').innerHTML = achievements.length ? medalRows.map((items,row) => `<div class="account-medal-row" data-medal-row="${row + 1}">${items.reverse().map(({item,index}) => {
      const category = tutorialIcons[item.id] ? 'certificates' : isGameplayAchievement(item.id) ? 'gameplay' : 'identity';
      const inspection = achievementInspection(item,'account-co-creator-tooltip-' + index), title = achievementTitle(item);
      return `<span class="account-achievement${category === 'gameplay' ? ' account-achievement-gameplay' : ''}${achievementStyle(item.id)}${tutorialIcons[item.id] ? ' account-achievement-certified' : ''}${inspection.attributes ? ' account-achievement-inspect' : ''}" data-achievement-category="${category}" data-medal-index="${index}" aria-label="${categoryLabels[category]} · ${escape(title)}"${inspection.attributes || ` title="${escape(title)}"`}>${achievementDecoration(item.id)}<span class="account-achievement-content">${achievementIcon(item.id)}${escape(title)}</span>${inspection.tooltip}</span>`;
    }).join('')}</div>`).join('') : '';
    renderAchievements();
    schedulePrestigeMotion();
    if (publicProfile) { renderPublicPrivacy(); return; }
    $('account-facts').innerHTML = `<div><dt>战网 ID</dt><dd>${escape(account.name)}</dd></div><div><dt>邀请身份</dt><dd>${escape(account.inviteLabel || tierLabels[account.inviteTier] || '普通玩家')}</dd></div><div><dt>加入时间</dt><dd>${escape(date(account.createdAt))}</dd></div>`;
    const setup = Boolean(account.passwordSetupRequired), current = $('account-password-form').elements.currentPassword;
    $('account-current-field').hidden = setup; current.disabled = setup; current.required = !setup;
    $('account-password-title').textContent = setup ? '设置你的登录密码' : '修改密码';
    $('account-password-caption').textContent = setup ? '首次使用账户，请设置只有你知道的密码。' : '更新密码后，使用新密码登录。';
    if ($('account-password-panel').hidden) $('account-password-toggle').textContent = setup ? '设置密码' : '修改密码';
    renderPrivacy();
    const developer = account.inviteTier === 'developer', friendshipIssuer = Boolean(account.canIssueFriendship), allowed = developer || account.canInvite || Number(account.inviteLimit) > 0;
    const remaining = developer ? Infinity : Math.max(0, Number(account.remaining) || 0);
    const tab = document.querySelector('[data-account-tab="invites"]'); tab.textContent = allowed ? '邀请码分发' : '邀请码';
    $('account-invites-title').textContent = allowed ? '邀请下一位同伴' : '兑换你的专属邀请';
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
    if (developer && !expiry.value) { const next = new Date(Date.now() + 7 * 86400000); const local = new Date(next.getTime() - next.getTimezoneOffset() * 60000); expiry.value = local.toISOString().slice(0,16); }
    $('account-invite-list-heading').hidden = !allowed && invites.length === 0;
    $('account-invite-list').hidden = !allowed && invites.length === 0;
    renderInvites();
    if (setup) notify('请先在账户页设置登录密码。', 'success');
  }
  function renderAchievements() {
    const achievements = visibleAchievements();
    const tutorials = [
      { id:'player_tutorial', mode:'player', title:'选手教程毕业认证', caption:'认识入座、选角与技能登记，完成你的第一场演练。', unlocked:'你已掌握选手的比赛流程。' },
      { id:'judge_tutorial', mode:'judge', title:'裁判教程毕业认证', caption:'完成至少 3 局真实选手比赛与裁判教程，解锁裁判身份。', unlocked:'裁判身份已解锁，可以创建和主持赛事。' },
    ];
    $('account-tutorial-achievements').innerHTML = tutorials.map(item => {
      const earned = achievements.find(achievement => achievement.id === item.id);
      if (publicProfile) return `<article class="account-tutorial-card${earned ? ' is-earned' : ''}">${earned ? '<span class="account-cert-stamp">已通过</span>' : ''}<span class="account-tutorial-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-cert-status">${earned ? '毕业认证' : '尚未获得'}</span><h3>${item.title}</h3><p class="account-muted">${earned ? '已获得' + item.title + '。' : '尚未获得此项认证。'}</p></div><div class="account-tutorial-footer"><span class="account-muted">${earned ? escape(date(earned.earnedAt)) : '—'}</span></div></article>`;
      const progress = item.mode === 'judge' && !earned && account.judgeCertification
        ? `选手比赛 ${score(account.judgeCertification.completedPlayerRounds)} / 3 局` : '完成教程后自动认证';
      return `<article class="account-tutorial-card${earned ? ' is-earned' : ''}">${earned ? '<span class="account-cert-stamp">已通过</span>' : ''}<span class="account-tutorial-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-cert-status">${earned ? '毕业认证' : '待解锁'}</span><h3>${item.title}</h3><p class="account-muted">${earned ? item.unlocked : item.caption}</p></div><div class="account-tutorial-footer">${earned ? `<span class="account-muted">${escape(date(earned.earnedAt))}</span>` : `<span class="account-muted">${progress}</span>`}<a class="account-button${earned ? '' : ' account-primary'}" href="/arena?demo=${item.mode}">${earned ? '回顾教程' : '开始教程'}<span aria-hidden="true"> ↗</span></a></div></article>`;
    }).join('');
    const rooster = [...roosterAchievements].reverse().find(item => achievements.some(earned => earned.id === item.id)) || roosterAchievements[0];
    if (hiddenAchievements()) {
      for (const id of ['account-identity-achievements','account-gameplay-achievements']) $(id).innerHTML = '';
      $('account-panel-achievements').dataset.hasIdentity = 'false';
      $('account-gameplay-heading').hidden = $('account-gameplay-achievements').hidden = true;
      return;
    }
    const gameplay = [rooster, ...publicGameplayAchievements].filter(item => !publicProfile || achievements.some(earned => earned.id === item.id));
    const hideGameplay = publicProfile && gameplay.length === 0;
    $('account-gameplay-heading').hidden = hideGameplay;
    $('account-gameplay-achievements').hidden = hideGameplay;
    $('account-gameplay-achievements').innerHTML = gameplay.map(item => {
      const earned = achievements.find(achievement => achievement.id === item.id);
      return `<article class="account-gameplay-card${earned ? ' is-earned' : ''}${item.id === 'divine_five_virtues_rooster' ? ' is-divine' : ''}${earned ? achievementStyle(item.id) : ''}"><span class="account-gameplay-icon" aria-hidden="true">${item.icon || (item.id === 'divine_five_virtues_rooster' ? '✦' : '🐓')}</span><span class="account-cert-status">${earned ? '已达成' : '待解锁'}</span><h3>${item.title}</h3><p class="account-muted">${escape(achievementDescription(item)).replace(/\n/g, '<br>')}</p><span class="account-gameplay-date account-muted">${earned ? escape(date(earned.earnedAt)) : '结算确认后自动解锁'}</span></article>`;
    }).join('');
    const identities = achievements.filter(item => Object.hasOwn(tierLabels, item.id) || item.id === 'co_creator');
    $('account-panel-achievements').dataset.hasIdentity = String(identities.length > 0);
    if (!publicProfile) for (const item of identityOpportunities) if (!identities.some(earned => earned.id === item.id)) identities.push({...item,locked:true});
    identities.sort((a,b) => identityRank(a.id) - identityRank(b.id));
    $('account-identity-achievements').innerHTML = identities.map(item => {
      if (item.locked) {
        const tooltipId = 'account-unlock-' + item.id;
        if (item.id === 'sponsor') return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-sponsor-entry" data-identity="sponsor" data-sponsor-open role="button" tabindex="0" aria-haspopup="dialog" aria-controls="account-sponsor-dialog" aria-label="赞助伙伴，点击查看赞助方式">${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity"><svg class="account-identity-lockmark" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">点击查看赞助方式 <span aria-hidden="true">↗</span></p></div></article>`;
        return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-achievement-inspect" data-identity="${item.id}" tabindex="0" aria-describedby="${tooltipId}" title="${escape(item.hint)}">${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity"><svg class="account-identity-lockmark" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">悬浮查看获取方式</p></div><span class="account-quota-tooltip" id="${tooltipId}" role="tooltip">${escape(item.hint)}</span></article>`;
      }
      const inspection = achievementInspection(item,'account-co-creator-detail-tooltip');
      return `<article class="account-identity-achievement${achievementStyle(item.id)}${inspection.attributes ? ' account-achievement-inspect' : ''}" data-identity="${item.id}"${inspection.attributes}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${'身份成就'}</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">${escape(date(item.earnedAt))} 获得</p></div>${inspection.tooltip}</article>`;
    }).join('');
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
    const data = await api(profileApi()); account = data.account;
    if (!account) throw new Error(publicProfile ? '未找到这位玩家的个人主页。' : '未能读取账户，请重新登录。');
    const destination = '/p/' + encodeURIComponent(account.name) + location.hash;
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
    const dimensions = [
      [god ? '共生名次' : '名次积分', score(sum('baseScore'))],
      ['技能奖惩', signedScore(sum('skillScore') + sum('adjustment'))],
      ['平均 / 局', scores.length ? score(sum('finalScore') / scores.length) : '—'],
      ['单局最高', scores.length ? score(Math.max(...scores)) : '—'],
      ['单局最低', scores.length ? score(Math.min(...scores)) : '—'],
    ];
    const metrics = !judge && details.length ? `<dl class="account-match-metrics">${dimensions.map(([label,value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>` : '';
    const roleBadge = `<span class="account-match-role${god ? ' is-god' : ''}">${god ? '<span aria-hidden="true">✦</span> 上帝 · 共生' : role}</span>`;
    const animals = (Array.isArray(match.animals) ? match.animals : []).map(item => typeof item === 'string' ? item : item.name || item.animal || item.roleId).filter(Boolean).join('、');
    const url = match.joinCode ? '/arena?r=' + encodeURIComponent(match.joinCode) : '/arena?view=history';
    return `<details class="account-match${god ? ' account-match-god' : ''}${metrics ? '' : ' account-match-no-scores'}"><summary><div class="account-match-title"><div class="account-match-name">${roleBadge}<strong>${escape(match.title || '动物园大乱斗')}</strong></div><small>${escape(statuses[match.status] || match.status || '赛事记录')} · ${escape(score(match.rounds))} 局${!animalOnly && match.place ? ' · 总排名' + (match.tied ? '并列' : '') + '第 ' + escape(match.place) + ' 名' : ''}</small></div>${metrics}<div class="account-match-score"><strong>${judge ? '—' : escape(score(match.totalScore))}</strong><span>${judge ? '赛事执裁' : animalOnly ? '该动物积分' : god ? '共生积分' : '累计积分'}</span></div></summary><div class="account-match-content"><div class="account-match-actions">${match.status !== 'disbanded' ? `<a class="account-button" href="${escape(url)}">查看对局</a>` : ''}${animals ? `<span class="account-muted">${god ? '借用动物' : '使用动物'}：${escape(animals)}</span>` : ''}</div><div class="account-rounds">${details.length ? details.map(detail => `<details class="account-round"><summary><strong>第 ${escape(detail.round)} 局</strong><span>${escape(detail.animal || detail.roleId || '—')}</span><span>${detail.rank ? (god ? '共生者第 ' : '第 ') + escape(detail.rank) + ' 名' : '名次未登记'}</span><strong class="account-round-score">${escape(score(detail.finalScore))} 分</strong></summary><div class="account-round-content"><dl class="account-score-breakdown"><div><dt>${god ? '共生名次积分' : '名次积分'}</dt><dd>${escape(score(detail.baseScore))}</dd></div><div><dt>${god ? '共生技能积分' : '技能积分'}</dt><dd>${escape(signedScore(detail.skillScore))}</dd></div><div><dt>裁判修正</dt><dd>${escape(signedScore(detail.adjustment))}</dd></div></dl>${skillMarkup(detail)}</div></details>`).join('') : '<p class="account-empty">这场比赛暂时没有已结算的单局记录。</p>'}</div></div></details>`;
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
  async function changeMatchPage(page) {
    if (publicProfile || statsLoading || !Number.isSafeInteger(page) || page < 1 || page > matchHistory.pageCount || page === matchHistory.page) return;
    if (matchHistory.allMatches) { matchHistory.page = page; renderMatchHistory(); }
    else if (!await loadStats(page)) return;
    $('account-match-heading').scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
    $('account-match-page-number').focus({ preventScroll:true });
  }
  async function loadStats(page = matchHistory.page, filters = matchFilters) {
    if (!account || statsLoading || hiddenStats()) return; statsLoading = true; $('account-stats-refresh').disabled = true;
    $('account-match-prev').disabled = $('account-match-next').disabled = true;
    $('account-match-scope').disabled = $('account-match-role').disabled = true;
    $('account-panel-stats').setAttribute('aria-busy','true');
    const requested = {...filters};
    try {
      const query = new URLSearchParams();
      if (!publicProfile) {
        if (page > 1) query.set('page', page);
        if (requested.score !== 'scored') query.set('score', requested.score);
        if (requested.role !== 'all') query.set('role', requested.role);
      }
      const path = profileApi('stats') + (query.size ? '?' + query : '');
      const data = await api(path), summary = data.summary || {};
      if (publicProfile && data.hidden) {
        account.privacy = {...account.privacy, hideStats:true};
        statsLoaded = true; renderPublicPrivacy(); notify(''); return true;
      }
      const values = [['tournaments','参加比赛'],['rounds','完成局数'],['wins','单局夺冠'],['totalScore','累计积分'],['averageScore','平均单局积分']];
      $('account-stats-summary').innerHTML = values.map(([key,label]) => `<div class="account-stat"><strong>${escape(score(summary[key] ?? 0))}</strong><span>${label}</span></div>`).join('');
      if (!publicProfile) {
        Object.assign(matchFilters, requested);
        const matches = Array.isArray(data.matches) ? data.matches : [];
        matchHistory.participation = Number(summary.tournaments) || matches.length;
        if (data.pagination) Object.assign(matchHistory, data.pagination, {matches,allMatches:null});
        else {
          Object.assign(matchHistory, {matches,allMatches:matches,page});
        }
      }
      statsLoaded = true;
      animalsLoaded = false;
      notify('');
      return true;
    } catch (error) { notify(error.message); if (!statsLoaded) $('account-matches').innerHTML = '<p class="account-empty">暂时无法读取赛事记录，请点击刷新统计重试。</p>'; return false; }
    finally {
      statsLoading = false; $('account-stats-refresh').disabled = false;
      $('account-match-scope').disabled = $('account-match-role').disabled = false;
      $('account-match-scope').value = matchFilters.score; $('account-match-role').value = matchFilters.role;
      if (!publicProfile && statsLoaded) renderMatchHistory();
      $('account-panel-stats').setAttribute('aria-busy','false');
    }
  }
  function renderAnimals() {
    const key = $('account-animal-sort').value;
    const ordered = [...animals].sort((a,b) => Number(b[key]) - Number(a[key]) || Number(b.uses) - Number(a.uses) || a.roleId - b.roleId);
    $('account-animal-toolbar').hidden = !animals.length;
    $('account-animals-count').textContent = `共 ${animals.length} 种动物 · ${score(animals.reduce((sum,item) => sum + item.uses, 0))} 次出场`;
    $('account-animals').innerHTML = ordered.length ? ordered.map(animal => `<button type="button" class="account-animal account-animal-select" data-animal="${escape(animal.roleId)}" aria-pressed="${animal.roleId === selectedAnimal}" aria-controls="account-animal-history"><span class="account-animal-name"><span aria-hidden="true">${animalIcons[animal.roleId] || '✦'}</span><strong>${escape(animal.name)}</strong><span class="account-animal-uses">${escape(score(animal.uses))} 次出场</span></span><span class="account-animal-metrics"><span><small>夺冠</small><strong>${escape(score(animal.wins))}</strong></span><span><small>累计积分</small><strong>${escape(score(animal.totalScore))}</strong></span><span><small>平均积分</small><strong>${escape(score(animal.averageScore))}</strong></span></span><span class="account-animal-card-footer">${animal.roleId === selectedAnimal ? '正在查看' : '查看使用记录'}<span aria-hidden="true">${animal.roleId === selectedAnimal ? '↓' : '↗'}</span></span></button>`).join('') : publicProfile ? '<p class="account-empty">这位玩家还没有动物出场记录。</p>' : '<div class="account-empty"><p>还没有动物出场记录。</p><p>完成一局后，再来看看你的动物战绩。</p><a class="account-button" href="/arena">前往对战大厅</a></div>';
    const selected = animals.find(item => item.roleId === selectedAnimal);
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
  $('account-password-panel').hidden = true;
  $('account-password-toggle').addEventListener('click', () => {
    if (publicProfile || !account || $('account-password-toggle').disabled) return;
    const open = $('account-password-panel').hidden;
    setPasswordPanel(open);
    if (open) $('account-password-form').elements[account.passwordSetupRequired ? 'password' : 'currentPassword'].focus();
  });
  $('account-privacy-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (publicProfile || !account || privacySaving) return;
    const settings = {hideStats:$('account-privacy-stats').checked,hideAchievements:$('account-privacy-achievements').checked};
    privacySaving = true;
    for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-save']) $(id).disabled = true;
    const message = $('account-privacy-message'); message.textContent = '正在保存…'; message.dataset.kind = 'success';
    try {
      const data = await post('/api/account/privacy', settings);
      account.privacy = data.account?.privacy || settings;
      renderPrivacy(); message.textContent = '隐私设置已保存。';
    } catch (error) { renderPrivacy(); message.textContent = error.message; message.dataset.kind = 'error'; }
    finally { privacySaving = false; for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-save']) $(id).disabled = false; }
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
    try { if (button.dataset.inviteCodeCopy) { await copy(invite.code); notify('完整邀请码已复制。', 'success'); } else if (button.dataset.inviteRevoke) { await post('/api/account/invites/' + encodeURIComponent(id) + '/revoke'); await refreshAccount(); notify('邀请码已撤回，分发额度已返还。', 'success'); } else { const label = invite.tier === 'ordinary' ? '内测' : invite.tier === 'friendship' ? '小鹿友谊' : invite.label || tierLabels[invite.tier] || '普通玩家', invitation = label + '专属邀请码：' + invite.code, directUrl = invite.tier === 'ordinary' ? 'web.pinkyudeer.asia/i?=' + encodeURIComponent(invite.code) : location.origin + '/auth?redeem=1#invite=' + encodeURIComponent(invite.code); const text = button.dataset.inviteLink ? invitation + '\n点击链接直达：\n' + directUrl : invitation; await copy(text); notify(button.dataset.inviteLink ? '邀请链接已复制。' : '邀请码已复制。', 'success'); } }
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
    selectedAnimal = Number(button.dataset.animal); renderAnimals();
    $('account-animals').querySelector(`[data-animal="${selectedAnimal}"]`)?.focus({ preventScroll:true });
    $('account-animal-history').scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'start' });
  });
  async function initializeProfile() {
    const viewer = await (globalThis.ZooAccountReady ?? globalThis.ZooAccount?.account);
    if (publicProfile && profileName && viewer?.name?.normalize('NFC') === profileName.normalize('NFC')) publicProfile = false;
    if (publicProfile) {
      $('account-main').dataset.publicProfile = 'true';
      $('account-name').textContent = profileName || '个人主页';
      $('account-eyebrow').textContent = 'PLAYER PROFILE';
      $('account-stats-eyebrow').textContent = '01 / GAMES';
      $('account-stats-title').textContent = '比赛总结';
      ['account-animal-entry','account-match-heading','account-match-filters','account-matches','account-match-pagination'].forEach(id => { $(id).hidden = true; });
      $('account-animals-eyebrow').textContent = 'ANIMAL ARCHIVE';
      $('account-achievements-title').textContent = '成就与认证';
      $('account-achievements-caption').textContent = '记录参赛证书、身份成就与赛事成就。';
    } else {
      try { const pending = sessionStorage.getItem('zoo_pending_invite'); if (pending) { $('account-redeem-form').elements.inviteCode.value = pending.slice(0,100); sessionStorage.removeItem('zoo_pending_invite'); } } catch {}
    }
    setTab();
    await refreshAccount();
    $('account-main').setAttribute('aria-busy','false'); setTab();
  }
  prestigeMotionPreference?.addEventListener?.('change', schedulePrestigeMotion);
  document.addEventListener?.('visibilitychange', schedulePrestigeMotion);
  window.addEventListener('pagehide', stopPrestigeMatrixMotion);
  window.addEventListener('hashchange', setTab);
  initializeProfile().catch(error => {
    $('account-main').setAttribute('aria-busy','false'); notify(error.message);
    $('account-since').textContent = '暂时无法读取个人资料。';
    $('account-matches').innerHTML = `<p class="account-empty">${escape(error.message)}</p>`;
    $('account-animals').innerHTML = `<p class="account-empty">${escape(error.message)}</p>`;
    $('account-stats-refresh').disabled = $('account-animals-refresh').disabled = true;
  });
})();
