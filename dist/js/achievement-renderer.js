(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const tierLabels = { ordinary:'普通玩家', beta:'初创玩家', sponsor:'赞助伙伴', management:'小酒馆管理', founder:'动物园玩法创始人', tavern_founder:'萌友小酒馆创始人', developer:'网站开发者', friendship:'友情' };
  const definitions = globalThis.ZOO_ACHIEVEMENTS || [];
  const definitionById = new Map(definitions.map(item => [item.id, item]));
  const roosterIds = ['true_five_virtues_rooster', 'faux_five_virtues_rooster', 'divine_five_virtues_rooster'];
  const roosterAchievements = roosterIds.map(id => definitionById.get(id)).filter(Boolean);
  const publicGameplayAchievements = definitions.filter(item => item.category === 'gameplay' && !roosterIds.includes(item.id));
  const tutorials = definitions.filter(item => item.category === 'tutorial');
  const identityOrder = ['founder','tavern_founder','developer','management','sponsor','co_creator','beta'];
  const identityOpportunities = definitions.filter(item => item.category === 'identity' && item.hint)
    .map(item => ({ ...item, title:item.opportunityTitle || item.title }));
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
  const identityRank = id => { const index = identityOrder.indexOf(id); return index < 0 ? identityOrder.length : index; };
  const medalRank = id => tutorialIcons[id] ? identityOrder.length + (id === 'player_tutorial' ? 1 : 2) : isGameplayAchievement(id) ? identityOrder.length + 3 : identityRank(id);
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
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const date = value => { if (!value) return '—'; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN', { year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' }).format(parsed) : '—'; };
  const rarityTiers = [
    { minimum:50, id:'common', label:'常见', range:'全球解锁率至少 50%' },
    { minimum:20, id:'uncommon', label:'少见', range:'全球解锁率 20% 至不足 50%' },
    { minimum:5, id:'rare', label:'稀有', range:'全球解锁率 5% 至不足 20%' },
    { minimum:1, id:'epic', label:'史诗', range:'全球解锁率 1% 至不足 5%' },
    { minimum:0, id:'legendary', label:'传说', range:'全球解锁率不足 1%' },
  ];
  const achievementCount = earned => Number.isSafeInteger(earned?.count) && earned.count > 1 ? earned.count : 0;
  const repeatMarkup = earned => {
    const count = achievementCount(earned);
    return count ? `<span class="account-achievement-repeat" aria-label="累计达成 ${score(count)} 次" title="累计达成 ${score(count)} 次">×${score(count)}</span>` : '';
  };
  function achievementRarity(item, { achievementStats } = {}) {
    if (!Number.isSafeInteger(achievementStats?.totalPlayers) || achievementStats.totalPlayers <= 0) return null;
    const stat = Array.isArray(achievementStats.achievements) ? achievementStats.achievements.find(stat => stat?.id === item.id) : null;
    const percentage = stat?.percentage;
    if (typeof percentage !== 'number' || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) return null;
    return rarityTiers.find(tier => percentage >= tier.minimum);
  }
  function rarityAttributes(item, context) {
    const rarity = achievementRarity(item, context);
    return rarity ? ` data-rarity="${rarity.id}"` : '';
  }
  function achievementMetadata(item, { achievementStats } = {}) {
    if (!Number.isSafeInteger(achievementStats?.totalPlayers) || achievementStats.totalPlayers <= 0) return '';
    const stat = Array.isArray(achievementStats.achievements) ? achievementStats.achievements.find(stat => stat?.id === item.id) : null;
    const percentage = stat?.percentage;
    if (typeof percentage !== 'number' || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) return '';
    const rarity = rarityTiers.find(tier => percentage >= tier.minimum);
    const percent = percentage > 0 && percentage < .01 ? '<0.01' : score(percentage);
    return `<span class="account-achievement-meta"><span class="account-achievement-rarity" data-rarity="${rarity.id}" title="${rarity.range}">${rarity.label}</span><span class="account-achievement-global">全球 ${escape(percent)}% 已解锁</span></span>`;
  }
  let achievementStatsPromise;
  function loadStats() {
    // Share the first request across all achievement views, including failures.
    achievementStatsPromise ||= Promise.resolve().then(async () => {
      const response = await fetch('/api/account/achievements', { credentials:'same-origin', cache:'no-store' });
      if (!response.ok) return null;
      const data = await response.json();
      return Array.isArray(data?.achievements) ? data : null;
    }).catch(() => null);
    return achievementStatsPromise;
  }
  const prestigeMotionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const prestigeMatrixAnimations = new Map();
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
    for (const [stream, animation] of prestigeMatrixAnimations) {
      if (stream.isConnected && !prestigeMotionPreference?.matches && !document.hidden && !stream.closest('[hidden]')) continue;
      animation.onfinish = null; animation.cancel();
      delete stream.dataset.prestigeMotionBound;
      stream.style.removeProperty('animation'); prestigeMatrixAnimations.delete(stream);
    }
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

  const localAction = value => typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\\\p{Cc}]/u.test(value);
  const catalogVisible = item => item.catalogHidden !== true && item.hidden !== true && item.secret !== true;
  function hiddenAchievementIds(account) {
    const source = account?.hiddenAchievementIds ?? account?.hiddenAchievements
      ?? account?.privacy?.hiddenAchievementIds ?? account?.privacy?.hiddenAchievements;
    if (Array.isArray(source)) {
      return new Set(source.map(item => typeof item === 'string' ? item : item?.id).filter(id => id && !Object.hasOwn(tutorialIcons, id)));
    }
    if (source && typeof source === 'object') {
      return new Set(Object.entries(source).filter(([, hidden]) => hidden === true || hidden === 1 || hidden === 'true').map(([id]) => id).filter(id => !Object.hasOwn(tutorialIcons, id)));
    }
    return new Set();
  }
  function visibleAchievements(account, { publicProfile = false, includeHidden = false, mode = 'profile' } = {}) {
    const achievements = (Array.isArray(account?.achievements) ? account.achievements : []).filter(item =>
      !publicProfile || account?.privacy?.hideAchievements !== true || Object.hasOwn(tutorialIcons, item.id));
    const hidden = mode === 'catalog' || includeHidden ? null : hiddenAchievementIds(account);
    return hidden ? achievements.filter(item => !hidden.has(item.id)) : achievements;
  }
  function inspection(item, id, account) {
    if (item.id === 'founder') {
      const founderId = id.replace('co-creator', 'founder');
      return { attributes:` title="开天辟地" tabindex="0" aria-describedby="${escape(founderId)}"`, tooltip:`<span class="account-quota-tooltip" id="${escape(founderId)}" role="tooltip">开天辟地</span>` };
    }
    const gameplay = definitionById.get(item.id);
    if (gameplay?.category === 'gameplay') return { attributes:` title="${escape(achievementDescription(gameplay))}"`, tooltip:'' };
    if (item.id !== 'co_creator') return { attributes:'', tooltip:'' };
    const stats = account?.collaborationStats || {};
    const summary = `议题被采纳：${score(item.topicAdoptionCount ?? stats.topicAdoptionCount ?? 0)} 次\n评论被采纳：${score(item.commentAdoptionCount ?? stats.commentAdoptionCount ?? 0)} 次`;
    return { attributes:` tabindex="0" aria-describedby="${escape(id)}"`, tooltip:`<span class="account-quota-tooltip" id="${escape(id)}" role="tooltip">${escape(summary)}</span>` };
  }
  function visibilityControl(item, context) {
    if (Object.hasOwn(tutorialIcons, item.id) || !context?.editable || !item.earned) return '';
    const hidden = item.visibilityHidden === true;
    const title = achievementTitle(item);
    return `<button class="account-achievement-visibility account-button account-subtle" type="button" data-achievement-visibility="${escape(item.id)}" data-hidden="${hidden ? 'true' : 'false'}" aria-label="${hidden ? '显示' : '隐藏'}${escape(title)}" title="${hidden ? '显示后将重新公开，并可展示在铭牌中。' : '隐藏成就后，将从铭牌移除且仅自己可见。'}">${hidden ? '显示' : '隐藏'}</button>`;
  }
  function select(account, { mode = 'profile', publicProfile = false, includeHidden = false, gameplayAchievements } = {}) {
    const catalog = mode === 'catalog';
    const achievements = visibleAchievements(account, { publicProfile, includeHidden, mode });
    const earnedById = new Map([...achievements, ...(gameplayAchievements || [])].map(item => [item.id, item]));
    const allowed = item => !catalog || catalogVisible(item);
    const hidden = hiddenAchievementIds(account);
    const attach = item => ({ ...item, earned:earnedById.get(item.id) || null, visibilityHidden:hidden.has(item.id) });
    const selectedTutorials = tutorials.filter(allowed).map(attach);
    if (publicProfile && account?.privacy?.hideAchievements === true) return { tutorial:selectedTutorials, gameplay:[], identity:[] };
    // Progressive achievements reveal only the highest earned level.
    const rooster = [...roosterAchievements].reverse().find(item => allowed(item) && earnedById.has(item.id)) || roosterAchievements.find(allowed);
    const gameplay = [rooster, ...publicGameplayAchievements].filter(Boolean).filter(allowed)
      .filter(item => (catalog || earnedById.has(item.id)) && (!gameplayAchievements || gameplayAchievements.some(earned => earned.id === item.id))).map(attach);
    const identities = [...earnedById.values()].filter(item => catalog ? definitionById.get(item.id)?.category === 'identity' :
      Object.hasOwn(tierLabels, item.id) || item.id === 'co_creator')
      .map(item => ({ ...definitionById.get(item.id), ...item, earned:item, visibilityHidden:hidden.has(item.id) }));
    if (!publicProfile) for (const item of identityOpportunities.filter(allowed)) {
      if (!identities.some(earned => earned.id === item.id)) identities.push({ ...item, earned:null, locked:true });
    }
    identities.sort((a, b) => identityRank(a.id) - identityRank(b.id));
    return { tutorial:selectedTutorials, gameplay, identity:identities };
  }
  function renderTutorial(item, context) {
    const { publicProfile, account } = context;
    const earned = item.earned, title = item.cardTitle || item.title;
    const start = `<article class="account-tutorial-card${earned ? ' is-earned' : ''}" data-achievement-id="${escape(item.id)}"${rarityAttributes(item, context)}>${earned ? '<span class="account-cert-stamp">已通过</span>' : ''}<span class="account-tutorial-icon" aria-hidden="true">${achievementIcon(item.id)}</span>`;
    if (publicProfile) return `${start}<div><span class="account-cert-status">${earned ? '毕业认证' : '尚未获得'}</span><h3>${escape(title)}${repeatMarkup(earned)}</h3><p class="account-muted">${earned ? '已获得' + escape(title) + '。' : '尚未获得此项认证。'}</p>${achievementMetadata(item, context)}</div><div class="account-tutorial-footer"><span class="account-muted">${earned ? escape(date(earned.earnedAt)) : '—'}</span></div></article>`;
    const progress = item.mode === 'judge' && !earned && account?.judgeCertification
      ? `选手比赛 ${score(account.judgeCertification.completedPlayerRounds)} / 3 局` : '完成教程后自动认证';
    const action = localAction(item.actionHref) ? `<a class="account-button${earned ? '' : ' account-primary'}" href="${escape(item.actionHref)}">${earned ? '回顾教程' : '开始教程'}<span aria-hidden="true"> ↗</span></a>` : '';
    return `${start}<div><span class="account-cert-status">${earned ? '毕业认证' : '待解锁'}</span><h3>${escape(title)}${repeatMarkup(earned)}</h3><p class="account-muted">${escape(earned ? item.unlocked : item.caption || achievementDescription(item))}</p>${achievementMetadata(item, context)}</div><div class="account-tutorial-footer"><span class="account-muted">${earned ? escape(date(earned.earnedAt)) : escape(progress)}</span>${action}</div></article>`;
  }
  function renderGameplay(item, context) {
    const earned = item.earned;
    const icon = item.icon?.type === 'emoji' ? item.icon.value : '✦';
    const hidden = item.visibilityHidden === true;
    return `<article class="account-gameplay-card${earned ? ' is-earned' : ''}${hidden ? ' is-visibility-hidden' : ''}${item.id === 'divine_five_virtues_rooster' ? ' is-divine' : ''}${earned ? achievementStyle(item.id) : ''}" data-achievement-id="${escape(item.id)}" data-achievement-hidden="${hidden ? 'true' : 'false'}"${rarityAttributes(item, context)}><span class="account-gameplay-icon" aria-hidden="true">${escape(icon)}</span><span class="account-cert-status">${earned ? '已达成' : '待解锁'}</span><h3>${escape(item.title)}${repeatMarkup(earned)}</h3><p class="account-muted">${escape(achievementDescription(item)).replace(/\n/g, '<br>')}</p><span class="account-gameplay-date account-muted"><span>${earned ? escape(date(earned.earnedAt)) : '结算确认后自动解锁'}</span>${achievementMetadata(item, context)}<span class="account-achievement-actions">${visibilityControl(item, context)}</span></span></article>`;
  }
  const lockmark = '<svg class="account-identity-lockmark" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>';
  function renderIdentity(item, context) {
    const { mode, account, publicProfile } = context;
    const hidden = item.visibilityHidden === true;
    const itemId = escape(item.id), prefix = mode === 'catalog' ? 'catalog' : 'account';
    const navigation = mode === 'profile' && !publicProfile && item.id === 'co_creator' && localAction(item.actionHref);
    const tag = navigation ? 'a' : 'article';
    const link = navigation ? ` href="${escape(item.actionHref)}" aria-label="${escape(achievementTitle(item))}，${escape(item.actionLabel)}"` : '';
    if (item.locked) {
      const tooltipId = prefix + '-unlock-' + itemId;
      if (mode === 'profile') {
        const application = item.id === 'sponsor' ? 'sponsor' : item.id === 'management' ? 'management' : null;
        const action = application ? ` data-${application}-open role="button" aria-haspopup="dialog" aria-controls="account-${application}-dialog" aria-label="${escape(achievementTitle(item))}，点击填写申请表单"` : link;
        const preview = `<span class="account-identity-achievement${achievementStyle(item.id)} account-unlock-preview-card">${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><span class="account-unlock-preview-content"><span class="account-identity-rarity">身份成就</span><strong>${escape(achievementTitle(item))}</strong></span></span>`;
        return `<${tag} class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-achievement-inspect${application ? ' account-sponsor-entry' : ''}" data-achievement-id="${itemId}" data-identity="${itemId}"${rarityAttributes(item, context)} data-achievement-preview tabindex="0" aria-describedby="${tooltipId}"${action}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">悬浮预览解锁样式${application ? ' · 点击申请' : navigation ? ' · 前往议事厅' : ''}</p>${achievementMetadata(item, context)}</div><span class="account-quota-tooltip account-unlock-preview" id="${tooltipId}" role="tooltip" hidden><span class="account-unlock-preview-label">解锁样式预览</span><span class="account-unlock-preview-visual"><template>${preview}</template></span><span class="account-unlock-preview-hint">${escape(item.hint)}</span></span></${tag}>`;
      }
      if (item.id === 'sponsor') {
        const catalog = mode === 'catalog';
        const action = '点击查看赞助方式 <span aria-hidden="true">↗</span>';
        const attributes = catalog ? '' : ' data-sponsor-open role="button" tabindex="0" aria-haspopup="dialog" aria-controls="account-sponsor-dialog" aria-label="赞助伙伴，点击查看赞助方式"';
        return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-sponsor-entry" data-achievement-id="sponsor" data-identity="sponsor"${rarityAttributes(item, context)}${attributes}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3>${catalog ? `<a class="account-muted" href="/profile#achievements">${action}</a>` : `<p class="account-muted">${action}</p>`}${achievementMetadata(item, context)}</div></article>`;
      }
      return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-achievement-inspect" data-achievement-id="${itemId}" data-identity="${itemId}"${rarityAttributes(item, context)} tabindex="0" aria-describedby="${tooltipId}" title="${escape(item.hint)}">${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">悬浮查看获取方式</p>${achievementMetadata(item, context)}</div><span class="account-quota-tooltip" id="${tooltipId}" role="tooltip">${escape(item.hint)}</span></article>`;
    }
    const detail = inspection(item, prefix + '-co-creator-detail-tooltip', account);
    const application = mode === 'profile' && !publicProfile && ['sponsor','management'].includes(item.id) ? item.id : null;
    const action = application ? ` data-${application}-open role="button" tabindex="0" aria-haspopup="dialog" aria-controls="account-${application}-dialog" title="查看申请与回复"` : link;
    return `<${tag} class="account-identity-achievement${achievementStyle(item.id)}${hidden ? ' is-visibility-hidden' : ''}${detail.attributes ? ' account-achievement-inspect' : ''}${application ? ' account-sponsor-entry' : ''}" data-achievement-id="${itemId}" data-achievement-hidden="${hidden ? 'true' : 'false'}" data-identity="${itemId}"${rarityAttributes(item, context)}${detail.attributes}${action}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">身份成就</span><h3>${escape(achievementTitle(item))}${repeatMarkup(item.earned)}</h3><p class="account-muted">${escape(date(item.earned.earnedAt))} 获得</p>${achievementMetadata(item, context)}</div>${visibilityControl(item, context)}${detail.tooltip}</${tag}>`;
  }
  function render(account, options = {}) {
    const context = { mode:'profile', publicProfile:false, ...options, account };
    const selected = select(account, context);
    const renderers = { tutorial:renderTutorial, gameplay:renderGameplay, identity:renderIdentity };
    return Object.fromEntries(Object.entries(selected).map(([category, items]) => {
      if (category !== 'gameplay' || !Number.isSafeInteger(Number(context.gameplayPageSize)) || Number(context.gameplayPageSize) <= 0) {
        return [category, { items, total:items.length, page:1, pageSize:items.length || 1, pageCount:1, html:items.map(item => renderers[category](item, context)).join('') }];
      }
      const pageSize = Number(context.gameplayPageSize);
      const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
      const page = Math.min(Math.max(1, Number(context.gameplayPage) || 1), pageCount);
      const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
      return [category, { items:pageItems, total:items.length, page, pageSize, pageCount, html:pageItems.map(item => renderers[category](item, context)).join('') }];
    }));
  }
  globalThis.ZooAchievementRenderer = Object.freeze({
    render, select, visibleAchievements, hiddenAchievementIds, inspection, tutorialIcons, achievementStyle,
    isGameplayAchievement, achievementTitle, medalRank, achievementDecoration,
    achievementIcon, achievementCount, repeatMarkup, achievementRarity, rarityAttributes, achievementMetadata, loadStats, mount:schedulePrestigeMotion,
  });
  prestigeMotionPreference?.addEventListener?.('change', schedulePrestigeMotion);
  globalThis.document?.addEventListener?.('visibilitychange', schedulePrestigeMotion);
  globalThis.window?.addEventListener?.('pagehide', stopPrestigeMatrixMotion);
})();
