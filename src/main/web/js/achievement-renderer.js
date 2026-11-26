(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const tierLabels = { ordinary:'内测园长', beta:'初创园长', sponsor:'赞助伙伴', management:'小酒馆管理', founder:'动物园玩法创始人', tavern_founder:'萌友小酒馆创始人', developer:'网站开发者', friendship:'友情' };
  const definitions = globalThis.ZOO_ACHIEVEMENTS || [];
  const definitionById = new Map(definitions.map(item => [item.id, item]));
  const roosterIds = ['true_five_virtues_rooster', 'faux_five_virtues_rooster', 'divine_five_virtues_rooster'];
  const roosterAchievements = roosterIds.map(id => definitionById.get(id)).filter(Boolean);
  const minerAchievements = ['golden_miner', 'million_pounds'].map(id => definitionById.get(id)).filter(Boolean);
  const publicGameplayAchievements = definitions.filter(item => item.category === 'gameplay' && !roosterIds.includes(item.id) && item.id !== 'million_pounds');
  const tutorials = definitions.filter(item => item.category === 'tutorial');
  const godServiceIds = ['god_service_apprentice','god_service_junior','god_service_senior','god_service_master'];
  const godServiceById = new Map(godServiceIds.map(id => [id, definitionById.get(id)]));
  const identityOrder = ['founder','tavern_founder','developer','management','zoo_promoter','zoo_chair','sponsor','co_creator','beta','beta_cup_20261017_player','beta_cup_20261017_judge',...[...godServiceIds].reverse()];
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
    zoo_chair:'<path d="M7 18H5l-3 3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-2"/><path d="M9 12c-1.5 1-2 3 0 3.5 1 .3 2-.5 3-.5s2 1 3 .5c2-.5 1.5-2.5 0-3.5-1-.8-1.5-2-3-2s-2 1.2-3 2Z"/><path d="m6.5 9 .5 1m3-4 .5 1m3-1-.5 1m4 2-.5 1"/>',
    co_creator:'<path d="m14 4 6 6M3 21l5-1L21 7a2.1 2.1 0 0 0-4-4L4 16l-1 5Zm1-5 4 4M3 3h5M3 7h3M14 21h7"/>',
    beta:'<path d="M12 21v-9M12 13C5 14 3 9 3 4c6 0 10 3 9 9Zm0 3c0-5 3-8 9-8 0 6-3 9-9 8Z"/>',
  };
  const commemorativeStyles = { beta_cup_20261017_player:'player', beta_cup_20261017_judge:'judge' };
  // The same vector compass is used on profile cards, header medals and the bureau directory.
  function godServiceIcon(id = 'god_service_master') {
    const service = godServiceById.get(id)?.godService;
    if (!service) return '';
    const level = godServiceIds.indexOf(id);
    const diagonals = level > 0 ? '<path class="account-god-compass-secondary" d="m17 17 13 8 17-8-8 13 8 17-17-8-13 8 8-17Z"/>' : '';
    const meridians = level > 1 ? '<circle class="account-god-compass-inner" cx="32" cy="32" r="17.5"/><path class="account-god-compass-engraving" d="m16 21 2-3 3-2m22 0 3 2 2 3m0 22-2 3-3 2m-22 0-3-2-2-3"/>' : '';
    const stars = level > 2 ? '<g class="account-god-compass-stars"><path d="m11 7 1 3 3 1-3 1-1 3-1-3-3-1 3-1Zm42 42 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"/><circle cx="52" cy="12" r="1.6"/><circle cx="12" cy="52" r="1.6"/></g>' : '';
    return `<svg class="account-god-service-compass" viewBox="0 0 64 64" aria-hidden="true" data-identity-icon="${id}" data-god-service-tier="${service.tier}"><g class="account-god-compass-orbit"><ellipse cx="32" cy="32" rx="30" ry="12" transform="rotate(-35 32 32)"/><circle class="account-god-compass-satellite" cx="8" cy="48" r="2"/></g><path class="account-god-compass-frame" d="m32 3 20.5 8.5L61 32l-8.5 20.5L32 61l-20.5-8.5L3 32l8.5-20.5Z"/><circle class="account-god-compass-face" cx="32" cy="32" r="24"/><circle class="account-god-compass-ticks" cx="32" cy="32" r="21"/><path class="account-god-compass-facet" d="M9 32a23 23 0 0 1 39-16L16 48A23 23 0 0 1 9 32Z"/>${meridians}${diagonals}<path class="account-god-compass-axis" d="M32 7v9m0 32v9M7 32h9m32 0h9"/><path class="account-god-compass-rose" d="m32 10 4.5 17.5L54 32l-17.5 4.5L32 54l-4.5-17.5L10 32l17.5-4.5Z"/><path class="account-god-compass-needle" d="M32 10v22l4.5-4.5Zm22 22H32l4.5 4.5ZM32 54V32l-4.5 4.5ZM10 32h22l-4.5-4.5Z"/><circle class="account-god-compass-jewel" cx="32" cy="32" r="3.4"/><circle class="account-god-compass-jewel-glint" cx="31" cy="31" r=".9"/>${stars}</svg>`;
  }
  function godServiceDecoration() {
    return '<span class="account-prestige-effect account-god-service-surface" aria-hidden="true"><span class="account-god-service-etching"></span><span class="account-god-service-nebula"></span><svg class="account-god-service-sky" viewBox="0 0 360 180" preserveAspectRatio="xMaxYMid slice"><g class="account-god-service-sky-rotor"><circle cx="290" cy="90" r="67"/><circle cx="290" cy="90" r="77" stroke-dasharray="1 8"/><ellipse cx="290" cy="90" rx="94" ry="31" transform="rotate(-30 290 90)"/><path d="M290 13v12m0 130v12m-77-77h12m130 0h12"/></g><path class="account-god-service-constellation" d="m213 52 43 20 34-30 34 55-49 40-19-65m34-30 12 81"/><g class="account-god-service-sky-stars"><circle cx="213" cy="52" r="2"/><circle cx="256" cy="72" r="2.5"/><circle cx="290" cy="42" r="2"/><circle cx="324" cy="97" r="2"/><circle cx="275" cy="137" r="2"/><path d="m302 115 1.7 6.3 6.3 1.7-6.3 1.7-1.7 6.3-1.7-6.3-6.3-1.7 6.3-1.7Z"/></g></svg><span class="account-god-service-reflection"></span><span class="account-god-service-dust"><i></i><i></i><i></i></span></span>';
  }
  const commemorativeIcon = id => {
    const symbol = '<path class="account-commemorative-symbol" d="M24 29c-2.4 1.9-4.2 4.8-2.3 7.2 2.2 2.8 5.9.4 10.3.4s8.1 2.4 10.3-.4c1.9-2.4.1-5.3-2.3-7.2-2.4-1.9-3.9-6.1-8-6.1s-5.6 4.2-8 6.1Z"/><ellipse class="account-commemorative-symbol" cx="21" cy="24" rx="3" ry="4" transform="rotate(-28 21 24)"/><ellipse class="account-commemorative-symbol" cx="28" cy="18.5" rx="3" ry="4" transform="rotate(-10 28 18.5)"/><ellipse class="account-commemorative-symbol" cx="36" cy="18.5" rx="3" ry="4" transform="rotate(10 36 18.5)"/><ellipse class="account-commemorative-symbol" cx="43" cy="24" rx="3" ry="4" transform="rotate(28 43 24)"/>';
    return `<svg class="account-commemorative-medal-svg" viewBox="0 0 64 64" aria-hidden="true" data-identity-icon="${id}"><path class="account-commemorative-ribbon" d="m18 42-3 19 10-5 7 6 2-19m12-1 3 19-10-5-7 6-2-19"/><circle class="account-commemorative-seal" cx="32" cy="28" r="23"/><circle class="account-commemorative-rim" cx="32" cy="28" r="19.5"/><path class="account-commemorative-medal-facet" d="M12 29A20 20 0 0 1 43 12L19 43A20 20 0 0 1 12 29Z"/><path class="account-commemorative-glint" d="M12 28a20 20 0 0 1 32-16M48 40a20 20 0 0 1-27 5"/><g class="account-commemorative-wreath"><path d="M19 45C8 40 4 28 10 17m35 28c11-5 15-17 9-28"/><path d="M12 38c-6 1-9-3-9-6 5-1 9 2 9 6Zm-3-9c-6-1-7-5-6-8 5 1 7 5 6 8Zm2-8c-4-3-4-7-2-10 4 3 5 7 2 10Zm6 22c-5 3-9 1-11-2 5-3 9-2 11 2Zm35-5c6 1 9-3 9-6-5-1-9 2-9 6Zm3-9c6-1 7-5 6-8-5 1-7 5-6 8Zm-2-8c4-3 4-7 2-10-4 3-5 7-2 10Zm-6 22c5 3 9 1 11-2-5-3-9-2-11 2Z"/></g>${symbol}<path class="account-commemorative-spark" d="m49 5 1.2 3.8L54 10l-3.8 1.2L49 15l-1.2-3.8L44 10l3.8-1.2Z"/></svg>`;
  };
  function commemorativeDecoration() {
    const motif = '<svg class="account-commemorative-celestial" viewBox="0 0 360 180" preserveAspectRatio="xMaxYMid slice"><circle class="account-commemorative-halo" cx="280" cy="88" r="66"/><g class="account-commemorative-orbits"><ellipse cx="280" cy="88" rx="96" ry="36"/><ellipse cx="280" cy="88" rx="96" ry="36" transform="rotate(62 280 88)"/><circle class="account-commemorative-orbit-star" cx="203" cy="109" r="2.4"/><circle class="account-commemorative-orbit-star" cx="349" cy="64" r="1.8"/></g><g class="account-commemorative-orbits-counter"><circle cx="280" cy="88" r="82" stroke-dasharray="1 8"/><ellipse cx="280" cy="88" rx="52" ry="23" transform="rotate(-30 280 88)"/><path class="account-commemorative-orbit-star" d="m312 25 1.6 5.4L319 32l-5.4 1.6L312 39l-1.6-5.4L305 32l5.4-1.6Z"/></g><path class="account-commemorative-constellation" d="m238 44 42 44 38-21 24 42m-62-21-15 48"/><circle class="account-commemorative-orbit-star" cx="280" cy="88" r="2"/></svg>';
    return `<span class="account-prestige-effect account-commemorative-surface" data-commemorative-material="astral-alloy" aria-hidden="true"><span class="account-commemorative-grain"></span><span class="account-commemorative-foil"></span>${motif}<span class="account-commemorative-reflection"></span><span class="account-commemorative-reflection account-commemorative-reflection-fine"></span><span class="account-commemorative-dust"><i></i><i></i><i></i></span></span>`;
  }
  const certificateTitles = { player_tutorial:'选手证', judge_tutorial:'裁判证' };
  const prestige = { founder:'founder', tavern_founder:'tavern-founder', management:'management', zoo_chair:'chair', zoo_promoter:'messenger', developer:'developer', sponsor:'sponsor', beta:'beta', co_creator:'contributor', true_five_virtues_rooster:'virtue', faux_five_virtues_rooster:'virtue', divine_five_virtues_rooster:'divine' };
  const achievementStyle = id => godServiceById.get(id)?.godService ? ' account-prestige-god-service account-prestige-god-service-' + godServiceById.get(id).godService.tier : commemorativeStyles[id] ? ' account-prestige-commemorative account-prestige-beta-cup-' + commemorativeStyles[id] : prestige[id] ? ' account-prestige-' + prestige[id] : '';
  const isGameplayAchievement = id => definitionById.get(id)?.category === 'gameplay';
  const achievementTitle = item => certificateTitles[item.id] || (item.id === 'beta' || item.id === 'tavern_founder' ? tierLabels[item.id] : '') || item.title || item.label || tierLabels[item.id] || definitionById.get(item.id)?.title || item.id;
  const medalTitle = item => definitionById.get(item.id)?.commemorative?.role
    ? definitionById.get(item.id).displayTitle : achievementTitle(item);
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
  const messengerBird = `<svg viewBox="0 0 120 100" data-identity-icon="zoo_promoter" aria-hidden="true"><g stroke="currentColor" stroke-linejoin="round" stroke-linecap="round"><path fill="currentColor" stroke-width="1.5" d="M9 69l32-15C32 43 26 30 23 12c16 17 32 22 50 29 6 2 11 6 13 10 5-10 12-12 19-7l8 2-7 5c-2 21-21 32-44 29L36 91l8-15-29 6 18-12z"/><g fill="none" stroke="var(--cut)" stroke-width="2.2"><path d="M32 28c9 18 22 31 44 37M38 35c13 9 26 15 42 20M41 44c10 10 21 16 34 20M53 71c8 3 16 4 23 2"/></g><circle cx="100" cy="46" r="1.9" fill="var(--cut)" stroke="none"/><g transform="translate(84 69) rotate(-12)" fill="var(--cut)" stroke-width="2.8"><path d="M0 0h24v15H0z"/><path d="m1 1 11 8 11-8" fill="none"/></g></g></svg>`;
  const achievementDecoration = id => {
    if (id === 'zoo_promoter') return `<svg class="delivery-scene" viewBox="0 0 126 65" aria-hidden="true" focusable="false">
      <path class="delivery-route" d="M8 46C27 52 32 15 56 18S82 41 99 30" pathLength="1"/>
      <g class="delivery-letter"><path class="delivery-wing" d="M-7-1c-7-2-12-7-13-13 6 3 13 3 17 9M-9 0l-8-3"/>
        <rect x="-9" y="-6" width="19" height="13" rx="2"/><path class="delivery-fold" d="m-8-5 8 6 9-6"/></g>
      <g transform="translate(102 32) rotate(-12)"><g class="delivery-postmark">
        <circle r="13"/><circle r="10" stroke-dasharray="2 2"/>
        <g class="delivery-paw"><path d="M-5 3c0-2 3-5 5-5s5 3 5 5-3 2-5 1-5 1-5-1Z"/><circle cx="-5" cy="-2.8" r="1.4"/><circle cx="-1.6" cy="-5" r="1.5"/><circle cx="2" cy="-5" r="1.5"/><circle cx="5.2" cy="-2.6" r="1.3"/></g>
      </g></g>
    </svg>`;
    if (godServiceById.has(id)) return godServiceDecoration();
    if (commemorativeStyles[id]) return commemorativeDecoration();
    if (id === 'developer') return `<span class="account-matrix-code" aria-hidden="true">${Array.from({length:28},(_,index) => {
      const stream = Array.from({length:18 + Math.floor(Math.random() * 39)},() => matrixAlphabet[Math.floor(Math.random() * matrixAlphabet.length)]).join('\n') + '\n';
      return `<span style="--matrix-left:${((index + Math.random() * .8) / 28 * 100).toFixed(2)}%;--matrix-top:${(-85 + Math.random() * 60).toFixed(1)}%;--matrix-duration:${(2.8 + Math.random() * 5.2).toFixed(2)}s;--matrix-delay:${(-Math.random() * 16).toFixed(2)}s;--matrix-size:${(7 + Math.random() * 8).toFixed(1)}px;--matrix-opacity:${(.25 + Math.random() * .55).toFixed(2)}">${stream.repeat(2)}</span>`;
    }).join('')}</span>`;
    if (id === 'founder' || id === 'tavern_founder') return `<span class="account-prestige-effect account-material-surface account-plush-surface" aria-hidden="true"><span class="account-plush-fallback"></span><canvas class="account-material-canvas" data-material="${id === 'founder' ? 'plush-iridescent' : 'plush-champagne'}"></canvas></span>`;
    if (id === 'management') return '<span class="account-prestige-effect account-gold-sweep account-material-surface account-rigid-surface" aria-hidden="true"><b class="account-metal-highlight"></b><canvas class="account-material-canvas" data-material="brushed-gold"></canvas></span>';
    if (id === 'zoo_chair') return '<span class="account-prestige-effect account-chair-surface" aria-hidden="true"><svg class="account-chair-assembly" viewBox="0 0 360 112" preserveAspectRatio="xMaxYMid slice"><g class="account-chair-orbit"><circle cx="291" cy="56" r="42"/><circle cx="291" cy="56" r="51" stroke-dasharray="1 7"/><path d="M291 14v9m0 66v9m-42-42h9m66 0h9"/></g><g class="account-chair-voices"><path d="m263 28 28 28 28-28m-56 56 28-28 28 28M249 56h84"/><circle cx="263" cy="28" r="2.2"/><circle cx="319" cy="28" r="2.2"/><circle cx="263" cy="84" r="2.2"/><circle cx="319" cy="84" r="2.2"/><circle cx="249" cy="56" r="2.2"/><circle cx="333" cy="56" r="2.2"/></g><path class="account-chair-seal" d="m291 44 3.5 8.5L303 56l-8.5 3.5L291 68l-3.5-8.5L279 56l8.5-3.5Z"/></svg><span class="account-chair-reflection"></span></span>';
    if (id === 'co_creator') return starChainDecoration('co_creator');
    if (id === 'sponsor') return '<span class="account-prestige-effect account-liquid-surface account-material-surface" aria-hidden="true"><span></span><span></span><canvas class="account-material-canvas" data-material="liquid-gold"></canvas></span>';
    if (id === 'beta') return starChainDecoration('beta');
    return '';
  };
  const achievementIcon = id => id === 'zoo_promoter' ? messengerBird : godServiceById.has(id) ? godServiceIcon(id) : commemorativeStyles[id] ? commemorativeIcon(id) : `<svg viewBox="0 0 24 24" aria-hidden="true"${identityIcons[id] ? ` data-identity-icon="${id}"` : ''}>${tutorialIcons[id] || identityIcons[id] || '<path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z"/>'}</svg>`;
  const score = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 }).format(Number(value)) : '—';
  const date = value => { if (!value) return '—'; const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('zh-CN', { year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai' }).format(parsed) : '—'; };
  const rarityTiers = [
    { id:'common', label:'普通' },
    { id:'uncommon', label:'优秀' },
    { id:'rare', label:'稀有' },
    { id:'epic', label:'史诗' },
    { id:'legendary', label:'传说' },
    { id:'mythic', label:'神话' },
  ];
  const achievementCount = earned => Number.isSafeInteger(earned?.count) && earned.count > 1 ? earned.count : 0;
  const repeatMarkup = earned => {
    const count = achievementCount(earned);
    return count ? `<small class="account-achievement-repeat" aria-label="累计解锁 ${score(count)} 次" title="累计解锁 ${score(count)} 次">×${score(count)}</small>` : '';
  };
  function achievementStat(item, { achievementStats } = {}) {
    if (!Number.isSafeInteger(achievementStats?.totalPlayers) || achievementStats.totalPlayers <= 0) return null;
    const stat = Array.isArray(achievementStats.achievements) ? achievementStats.achievements.find(stat => stat?.id === item.id) : null;
    const percentage = stat?.percentage;
    return typeof percentage === 'number' && Number.isFinite(percentage) && percentage >= 0 && percentage <= 100 ? stat : null;
  }
  function achievementRarity(item) {
    const fixed = definitionById.get(item.id)?.rarity || item.rarity;
    return rarityTiers.find(tier => tier.id === fixed);
  }
  function rarityAttributes(item) {
    const rarity = achievementRarity(item);
    return rarity ? ` data-rarity="${rarity.id}"` : '';
  }
  function achievementMetadata(item, context) {
    const rarity = achievementRarity(item), stat = (definitionById.get(item.id)?.category || item.category) === 'identity' ? null : achievementStat(item, context);
    if (!rarity && !stat) return '';
    const percent = stat?.percentage > 0 && stat.percentage < .01 ? '<0.01' : score(stat?.percentage);
    const medal = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="5"/><path d="m9 12-2 9 5-3 5 3-2-9"/></svg>';
    return `<span class="account-achievement-meta">${rarity ? `<span class="account-achievement-rarity" data-rarity="${rarity.id}">${medal}${rarity.label}</span>` : ''}${stat ? `<span class="account-achievement-global" title="全园已注册园长中，解锁此成就的比例">全园 ${escape(percent)}% 已解锁</span>` : ''}</span>`;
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
    const awarded = Array.isArray(account?.achievements) ? account.achievements : [];
    // Collapse before applying visibility: hiding the current honor must not reveal an older grade.
    const highestGodService = [...godServiceIds].reverse().find(id => awarded.some(item => item.id === id));
    const achievements = awarded.filter(item => !godServiceById.has(item.id) || (mode !== 'catalog' && item.id === highestGodService))
      .filter(item => !publicProfile || account?.privacy?.hideAchievements !== true || Object.hasOwn(tutorialIcons, item.id));
    const hidden = mode === 'catalog' || includeHidden ? null : hiddenAchievementIds(account);
    const visible = hidden ? achievements.filter(item => !hidden.has(item.id)) : achievements;
    return visible.some(item => item.id === 'million_pounds') ? visible.filter(item => item.id !== 'golden_miner') : visible;
  }
  function inspection(item, id, account) {
    if (item.id === 'founder') {
      const founderId = id.replace('co-creator', 'founder');
      return { attributes:` title="开天辟地" tabindex="0" aria-describedby="${escape(founderId)}"`, tooltip:`<span class="account-quota-tooltip" id="${escape(founderId)}" role="tooltip">开天辟地</span>` };
    }
    const definition = definitionById.get(item.id);
    if (definition?.category === 'gameplay') return { attributes:` title="${escape(achievementDescription(definition))}"`, tooltip:'' };
    if (definition?.godService) {
      const lines = definition.descriptionLines.map(line => `<span>${escape(line)}</span>`).join('');
      return {
        attributes:` tabindex="0" aria-describedby="${escape(id)}"`,
        tooltip:`<span class="account-quota-tooltip account-god-service-tooltip" id="${escape(id)}" role="tooltip"><span class="account-god-service-tooltip-kicker">神明调度局 · 永久荣誉</span><strong>${escape(definition.title)}</strong><span class="account-god-service-tooltip-description">${lines}</span></span>`,
      };
    }
    if (definition?.commemorative) {
      const memorial = definition.commemorative, rank = item.placement ?? item.earned?.placement;
      const placement = item.id === 'beta_cup_20261017_player' && [1,2,3].includes(rank) ? rank : null;
      const placementAttribute = placement ? ` data-memorial-placement="${placement}"` : '';
      const distinction = placement ? `<span class="account-commemorative-placement"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.5 5.1 5.6.8-4.1 4 .9 5.6-4.9-2.6-4.9 2.6.9-5.6-4.1-4 5.6-.8Z"/><path d="M4 16c1.4 3.2 4 5 8 5s6.6-1.8 8-5"/></svg><strong>${['','冠军','亚军','季军'][placement]}</strong><span>${escape(memorial.eventTitle)} · 第 ${placement} 名</span></span>` : '';
      const descriptionLines = (Array.isArray(definition.descriptionLines) ? definition.descriptionLines : [achievementDescription(definition)])
        .map(line => `<span class="account-commemorative-tooltip-line">${escape(line)}</span>`).join('');
      return {
        attributes:`${placementAttribute} tabindex="0" aria-describedby="${escape(id)}"`,
        tooltip:`<span class="account-quota-tooltip account-commemorative-tooltip" id="${escape(id)}" role="tooltip"${placementAttribute}><span class="account-commemorative-tooltip-kicker">身份成就 · 赛事纪念</span><strong class="account-commemorative-tooltip-title">${escape(achievementTitle(definition))}</strong><span class="account-commemorative-tooltip-date">${escape(memorial.date)} · ${escape(memorial.role)}纪念</span><span class="account-commemorative-tooltip-description">${descriptionLines}</span>${distinction}</span>`,
      };
    }
    if (item.id === 'zoo_promoter') {
      const tooltipId = id.replace('co-creator', 'zoo-promoter');
      return { attributes:` tabindex="0" aria-describedby="${escape(tooltipId)}"`, tooltip:`<span class="account-quota-tooltip" id="${escape(tooltipId)}" role="tooltip">${escape(achievementDescription(definition))}</span>` };
    }
    if (item.id === 'zoo_chair') {
      const chairId = id.replace('co-creator', 'zoo-chair');
      return { attributes:` tabindex="0" aria-describedby="${escape(chairId)}"`, tooltip:`<span class="account-quota-tooltip account-chair-tooltip" id="${escape(chairId)}" role="tooltip"><strong>动物园议长</strong><span>${escape(achievementDescription(definition))}</span></span>` };
    }
    if (item.id !== 'co_creator') return { attributes:'', tooltip:'' };
    const stats = account?.collaborationStats || {};
    const summary = `议题被采纳：${score(item.topicAdoptionCount ?? stats.topicAdoptionCount ?? 0)} 次\n评论被采纳：${score(item.commentAdoptionCount ?? stats.commentAdoptionCount ?? 0)} 次`;
    return { attributes:` tabindex="0" aria-describedby="${escape(id)}"`, tooltip:`<span class="account-quota-tooltip" id="${escape(id)}" role="tooltip">${escape(summary)}</span>` };
  }
  function visibilityControl(item, context) {
    if (Object.hasOwn(tutorialIcons, item.id) || !context?.editable || (!item.earned && item.visibilityHidden !== true)) return '';
    const hidden = item.visibilityHidden === true;
    const title = achievementTitle(item);
    return `<button class="account-achievement-visibility account-button account-subtle" type="button" data-achievement-visibility="${escape(item.id)}" data-hidden="${hidden ? 'true' : 'false'}" aria-label="${hidden ? '显示' : '隐藏'}${escape(title)}" title="${hidden ? '显示后将重新公开，并可展示在铭牌中。' : '隐藏成就后，将从铭牌移除且仅自己可见。'}">${hidden ? '显示' : '隐藏'}</button>`;
  }
  function select(account, { mode = 'profile', publicProfile = false, includeHidden = false, gameplayAchievements } = {}) {
    const catalog = mode === 'catalog';
    const achievements = visibleAchievements(account, { publicProfile, includeHidden, mode });
    const earnedById = new Map([...achievements, ...(gameplayAchievements || [])].map(item => [item.id, item]));
    const allowed = item => (!item.hiddenUntilEarned || earnedById.has(item.id)) && (!catalog || catalogVisible(item));
    const hidden = hiddenAchievementIds(account);
    const attach = item => ({ ...item, earned:earnedById.get(item.id) || null, visibilityHidden:hidden.has(item.id) });
    const selectedTutorials = tutorials.filter(allowed).map(attach);
    if (publicProfile && account?.privacy?.hideAchievements === true) return { tutorial:selectedTutorials, gameplay:[], identity:[] };
    // Progressive achievements reveal only the highest earned level.
    const variant = group => [...group].reverse().find(item => allowed(item) && earnedById.has(item.id)) || group.find(allowed);
    const rooster = variant(roosterAchievements), miner = variant(minerAchievements);
    const gameplay = [rooster, ...publicGameplayAchievements.map(item => item.id === 'golden_miner' ? miner : item)].filter(Boolean).filter(allowed)
      .filter(item => (catalog || earnedById.has(item.id)) && (!gameplayAchievements || gameplayAchievements.some(earned => earned.id === item.id))).map(attach);
    const identities = [...earnedById.values()].filter(item => (definitionById.get(item.id)?.category || item.category) === 'identity' ||
      (!catalog && (Object.hasOwn(tierLabels, item.id) || item.id === 'co_creator')))
      .map(item => ({ ...definitionById.get(item.id), ...item, earned:item, visibilityHidden:hidden.has(item.id) }));
    if (!publicProfile) for (const item of identityOpportunities.filter(allowed)) {
      if (!identities.some(earned => earned.id === item.id)) identities.push({ ...item, earned:null, locked:true });
    }
    // Shown unlocked identities first, then locked opportunities, then cards the owner hid.
    const identityGroup = item => item.visibilityHidden === true ? 2 : item.earned ? 0 : 1;
    identities.sort((a, b) => identityGroup(a) - identityGroup(b) || identityRank(a.id) - identityRank(b.id));
    return { tutorial:selectedTutorials, gameplay, identity:identities };
  }
  function renderTutorial(item, context) {
    const { publicProfile, account } = context;
    const earned = item.earned, title = item.cardTitle || item.title;
    const hidden = item.visibilityHidden === true;
    const tutorialVersion = account?.tutorialVersions?.[item.mode] || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.[item.mode] || 1;
    const versionLabel = `V${tutorialVersion}`;
    const completion = account?.tutorialCompletions?.[item.mode];
    const expired = item.mode === 'judge' && account?.judgeCertificate?.expired === true;
    const completedVersion = completion?.version || (item.mode === 'judge' && account?.judgeCertificate?.completedVersion) || 1;
    const completedRounds = Math.max(0, Number(account?.judgeCertification?.completedPlayerRounds) || 0);
    const requiredRounds = Math.max(3, Number(account?.judgeCertification?.requiredPlayerRounds) || 3);
    const tutorialAllowed = item.mode !== 'judge' || account?.canJudge === true || account?.hasJudgeCertification === true || account?.judgeCertificate?.certified === true || !!earned
      || completedRounds >= requiredRounds;
    const actionLabel = !earned ? '开始教程' : expired || tutorialVersion > completedVersion ? '进修教程' : '回顾教程';
    const action = publicProfile ? '' : !tutorialAllowed
      ? `<button class="account-button account-certificate-action" type="button" disabled title="完成 ${score(requiredRounds)} 局已确认结算的真实选手比赛后解锁裁判教程">选手比赛 ${score(completedRounds)} / ${score(requiredRounds)} 局</button>`
      : localAction(item.actionHref) ? `<a class="account-button account-certificate-action" href="${escape(item.actionHref)}">${actionLabel} ${escape(versionLabel)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg></a>` : '';
    if (!earned) {
      const description = publicProfile ? '尚未获得此项认证。' : item.caption || achievementDescription(item);
      return `<article class="account-tutorial-card account-tutorial-entry" data-achievement-id="${escape(item.id)}"${rarityAttributes(item, context)}><div class="account-tutorial-entry-copy"><div class="account-tutorial-entry-heading"><span class="account-tutorial-icon" aria-hidden="true">${achievementIcon(item.id)}</span><span>待解锁 · ${item.mode === 'judge' ? '裁判' : '选手'}教程</span></div><h3>${escape(title)}</h3><p class="account-muted">${escape(description)}</p></div><div class="account-tutorial-bottom">${achievementMetadata(item, context)}${action}</div></article>`;
    }
    const description = `${publicProfile ? '已' : '你已'}掌握${item.mode === 'judge' ? '裁判' : '选手'}的版本 V${completedVersion} 比赛流程。`;
    const recipient = account?.name ? `<div class="account-certificate-recipient"><span>兹授予</span><strong>${escape(account.name)}</strong></div>` : '';
    const seal = expired ? '<span class="account-cert-pending"><span>已过期 · 待重新认证</span></span>'
      : '<span class="account-cert-stamp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12 4 4 8-8"/></svg><span>已通过</span></span>';
    return `<article class="account-tutorial-card is-earned${hidden ? ' is-visibility-hidden' : ''}" data-achievement-id="${escape(item.id)}" data-achievement-hidden="${hidden ? 'true' : 'false'}"${rarityAttributes(item, context)}><div class="account-certificate-sheet"><div class="account-certificate-heading"><span class="account-tutorial-icon" aria-hidden="true">${achievementIcon(item.id)}</span><span class="account-certificate-kicker">动物园 · 参赛认证</span></div><div class="account-certificate-body"><div class="account-certificate-copy"><h3>${escape(title)}${repeatMarkup(earned)}</h3>${recipient}<p class="account-muted">${escape(description)}</p></div></div><div class="account-tutorial-footer"><div class="account-certificate-record"><span>认证时间</span><span class="account-muted">${escape(date(completion?.completedAt || earned.earnedAt))}</span></div>${seal}</div></div><div class="account-tutorial-bottom">${achievementMetadata(item, context)}${action}</div></article>`;
  }
  function renderGameplay(item, context) {
    const earned = item.earned;
    const icon = item.icon?.type === 'emoji' ? item.icon.value : '✦';
    const hidden = item.visibilityHidden === true;
    return `<article class="account-gameplay-card${earned ? ' is-earned' : ''}${hidden ? ' is-visibility-hidden' : ''}${item.id === 'divine_five_virtues_rooster' ? ' is-divine' : ''}${earned ? achievementStyle(item.id) : ''}" data-achievement-id="${escape(item.id)}" data-achievement-hidden="${hidden ? 'true' : 'false'}"${rarityAttributes(item, context)}><span class="account-gameplay-icon" aria-hidden="true">${escape(icon)}</span><span class="account-cert-status">${earned ? '已达成' : '待解锁'}</span><h3>${escape(item.title)}${repeatMarkup(earned)}</h3><p class="account-muted">${escape(achievementDescription(item)).replace(/\n/g, '<br>')}</p><span class="account-gameplay-date account-muted">${earned ? `<span class="account-achievement-earned-date">${escape(date(earned.earnedAt))}</span>` : ''}${achievementMetadata(item, context)}<span class="account-achievement-actions">${visibilityControl(item, context)}</span></span></article>`;
  }
  const lockmark = '<svg class="account-identity-lockmark" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>';
  function renderGodService(item, context) {
    const definition = godServiceById.get(item.id), service = definition.godService;
    const completed = Number(item.completedTournaments ?? item.earned?.completedTournaments);
    const count = Number.isSafeInteger(completed) && completed >= 0 ? completed : service.requiredTournaments;
    const next = godServiceIds.map(id => godServiceById.get(id)?.godService).find(tier => tier?.requiredTournaments > service.requiredTournaments);
    const progress = next ? `累积执裁 ${count} / ${next.requiredTournaments} 场升下一等级` : `累积执裁 ${count} 场`;
    const prefix = context.tooltipPrefix || (context.mode === 'catalog' ? 'catalog' : 'account');
    const detail = inspection(item, prefix + '-god-service-' + item.id, context.account);
    const hidden = item.visibilityHidden === true;
    return `<article class="account-identity-achievement${achievementStyle(item.id)} account-achievement-inspect${hidden ? ' is-visibility-hidden' : ''}" data-achievement-id="${item.id}" data-achievement-hidden="${hidden ? 'true' : 'false'}" data-identity="${item.id}"${rarityAttributes(item, context)}${detail.attributes}>${achievementDecoration(item.id)}<span class="account-identity-icon account-god-service-emblem" aria-hidden="true">${achievementIcon(item.id)}</span><div class="account-god-service-copy"><span class="account-identity-rarity">永久荣誉</span><h3>${escape(definition.title)}</h3><p class="account-muted">${escape(definition.caption)}</p></div><div class="account-god-service-record"><span class="account-god-service-progress">${progress}</span><a class="account-god-service-link" href="${escape(definition.actionHref)}">神明调度局 <span aria-hidden="true">↗</span></a></div>${achievementMetadata(item, context)}${visibilityControl(item, context)}${detail.tooltip}</article>`;
  }
  function renderCommemorative(item, context) {
    const definition = definitionById.get(item.id), memorial = definition.commemorative;
    const itemId = escape(item.id), hidden = item.visibilityHidden === true;
    const tooltipId = (context.tooltipPrefix || (context.mode === 'catalog' ? 'catalog' : 'account')) + '-commemorative-' + item.id;
    const detail = inspection(item, tooltipId, context.account);
    return `<article class="account-identity-achievement${achievementStyle(item.id)} account-achievement-inspect${hidden ? ' is-visibility-hidden' : ''}" data-achievement-id="${itemId}" data-achievement-hidden="${hidden ? 'true' : 'false'}" data-identity="${itemId}"${rarityAttributes(item, context)}${detail.attributes}>${achievementDecoration(item.id)}<span class="account-identity-icon account-commemorative-medal" aria-hidden="true">${achievementIcon(item.id)}</span><div class="account-commemorative-copy"><span class="account-identity-rarity">${escape(memorial.eventTitle)}</span><h3>${escape(definition.displayTitle || achievementTitle(item))}</h3><p class="account-muted">${escape(definition.caption)}</p></div><div class="account-commemorative-record"><span class="account-commemorative-role">${escape(memorial.role)}纪念</span><time datetime="${escape(memorial.date.replaceAll('.', '-'))}">${escape(memorial.date)}</time></div>${achievementMetadata(item, context)}${visibilityControl(item, context)}${detail.tooltip}</article>`;
  }
  function renderIdentity(item, context) {
    if (godServiceById.has(item.id) && item.earned) return renderGodService(item, context);
    if (definitionById.get(item.id)?.commemorative && item.earned) return renderCommemorative(item, context);
    const { mode, account, publicProfile } = context;
    const hidden = item.visibilityHidden === true;
    const itemId = escape(item.id), prefix = mode === 'catalog' ? 'catalog' : 'account';
    const creator = ['co_creator','zoo_chair'].includes(item.id) && localAction(item.actionHref);
    const creatorClass = creator ? ' account-identity-with-link' : '';
    const creatorLink = creator ? `<a class="account-identity-link" href="${escape(item.actionHref)}" aria-label="${escape(achievementTitle(item))}，${escape(item.actionLabel)}">动物议事厅 <span aria-hidden="true">↗</span></a>` : '';
    if (item.locked) {
      const tooltipId = prefix + '-unlock-' + itemId;
      if (mode === 'profile') {
        const application = item.id === 'sponsor' ? 'sponsor' : item.id === 'management' ? 'management' : null;
        const action = application ? ` data-${application}-open role="button" aria-haspopup="dialog" aria-controls="account-${application}-dialog" aria-label="${escape(achievementTitle(item))}，点击填写申请表单"` : '';
        const preview = `<span class="account-identity-achievement${achievementStyle(item.id)} account-unlock-preview-card"${rarityAttributes(item, context)}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><span class="account-unlock-preview-content"><span class="account-identity-rarity">身份成就</span><strong class="account-achievement-name">${escape(achievementTitle(item))}</strong></span>${achievementMetadata(item, context)}</span>`;
        return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-achievement-inspect${creatorClass}${application ? ' account-sponsor-entry' : ''}" data-achievement-id="${itemId}" data-identity="${itemId}"${rarityAttributes(item, context)} data-achievement-preview tabindex="0" aria-describedby="${tooltipId}"${action}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">悬浮预览解锁样式${application ? ' · 点击申请' : ''}</p></div>${creatorLink}${achievementMetadata(item, context)}<span class="account-quota-tooltip account-unlock-preview" id="${tooltipId}" role="tooltip" hidden><span class="account-unlock-preview-label">解锁样式预览</span><span class="account-unlock-preview-visual"><template>${preview}</template></span><span class="account-unlock-preview-hint">${escape(item.hint)}</span></span></article>`;
      }
      if (item.id === 'sponsor') {
        const catalog = mode === 'catalog';
        const action = '点击查看赞助方式 <span aria-hidden="true">↗</span>';
        const attributes = catalog ? '' : ' data-sponsor-open role="button" tabindex="0" aria-haspopup="dialog" aria-controls="account-sponsor-dialog" aria-label="赞助伙伴，点击查看赞助方式"';
        return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-sponsor-entry" data-achievement-id="sponsor" data-identity="sponsor"${rarityAttributes(item, context)}${attributes}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3>${catalog ? `<a class="account-muted" href="/profile#achievements">${action}</a>` : `<p class="account-muted">${action}</p>`}</div>${achievementMetadata(item, context)}</article>`;
      }
      return `<article class="account-identity-achievement${achievementStyle(item.id)} account-identity-locked account-achievement-inspect${creatorClass}" data-achievement-id="${itemId}" data-identity="${itemId}"${rarityAttributes(item, context)} tabindex="0" aria-describedby="${tooltipId}" title="${escape(item.hint)}">${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">${lockmark}未解锁</span><h3>${escape(achievementTitle(item))}</h3><p class="account-muted">悬浮查看获取方式</p></div>${creatorLink}${achievementMetadata(item, context)}<span class="account-quota-tooltip" id="${tooltipId}" role="tooltip">${escape(item.hint)}</span></article>`;
    }
    const detail = inspection(item, prefix + '-co-creator-detail-tooltip', account);
    const application = mode === 'profile' && !publicProfile && ['sponsor','management'].includes(item.id) ? item.id : null;
    const action = application ? ` data-${application}-open role="button" tabindex="0" aria-haspopup="dialog" aria-controls="account-${application}-dialog" title="查看申请与回复"` : '';
    return `<article class="account-identity-achievement${achievementStyle(item.id)}${creatorClass}${hidden ? ' is-visibility-hidden' : ''}${detail.attributes ? ' account-achievement-inspect' : ''}${application ? ' account-sponsor-entry' : ''}" data-achievement-id="${itemId}" data-achievement-hidden="${hidden ? 'true' : 'false'}" data-identity="${itemId}"${rarityAttributes(item, context)}${detail.attributes}${action}>${achievementDecoration(item.id)}<span class="account-identity-icon" aria-hidden="true">${achievementIcon(item.id)}</span><div><span class="account-identity-rarity">身份成就</span><h3>${escape(achievementTitle(item))}${repeatMarkup(item.earned)}</h3><p class="account-muted">${escape(date(item.earned.earnedAt))} 获得</p></div>${creatorLink}${achievementMetadata(item, context)}${visibilityControl(item, context)}${detail.tooltip}</article>`;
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
  function renderCollection(account, options = {}) {
    const context = { mode:'catalog', publicProfile:false, ...options, account };
    const selected = select(account, context);
    const collection = Object.entries(selected).flatMap(([category, items]) => items.map(item => ({ ...item, category })));
    const rarityRank = item => {
      const rank = rarityTiers.findIndex(tier => tier.id === achievementRarity(item)?.id);
      return rank < 0 ? rarityTiers.length : rank;
    };
    const filtered = collection.filter(item => (!options.category || options.category === 'all' || item.category === options.category)
      && (!options.rarity || options.rarity === 'all' || achievementRarity(item)?.id === options.rarity))
      .sort((a, b) => rarityRank(a) - rarityRank(b));
    const pageSize = Number.isSafeInteger(options.pageSize) && options.pageSize > 0 ? options.pageSize : 9;
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const requestedPage = Number.isSafeInteger(options.page) ? options.page : 1;
    const page = Math.min(Math.max(1, requestedPage), pageCount);
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    const renderers = { tutorial:renderTutorial, gameplay:renderGameplay, identity:renderIdentity };
    return { items, total:filtered.length, collectionTotal:collection.length,
      unlocked:filtered.filter(item => item.earned).length, page, pageSize, pageCount,
      html:items.map(item => renderers[item.category](item, context)).join('') };
  }
  globalThis.ZooAchievementRenderer = Object.freeze({
    render, renderCollection, rarityTiers:Object.freeze(rarityTiers.map(tier => Object.freeze({...tier}))), select, visibleAchievements, hiddenAchievementIds, inspection, tutorialIcons, achievementStyle,
    isGameplayAchievement, achievementTitle, medalTitle, medalRank, achievementDecoration,
    achievementIcon, godServiceIcon, achievementCount, repeatMarkup, achievementRarity, rarityAttributes, achievementMetadata, loadStats, mount:schedulePrestigeMotion,
  });
  prestigeMotionPreference?.addEventListener?.('change', schedulePrestigeMotion);
  globalThis.document?.addEventListener?.('visibilitychange', schedulePrestigeMotion);
  globalThis.window?.addEventListener?.('pagehide', stopPrestigeMatrixMotion);
})();
