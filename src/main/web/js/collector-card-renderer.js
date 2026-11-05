// Shared collector card rendering. Preview fixtures live separately.
(() => {
  'use strict';
  const text = (node, value) => { node.textContent = value == null ? '' : String(value); return node; };
  const positive = value => Number.isSafeInteger(value) && value > 0;
  const el = (tag, cls, value) => { const node = document.createElement(tag); if (cls) node.className = cls; if (value != null) text(node, value); return node; };
  const hasField = (value, key) => value != null && Object.prototype.hasOwnProperty.call(value, key);
  let paused = false;
  const CARD_KEYWORDS = [
    ['divine-shield', '圣盾', 1, 'DIVINE_SHIELD', 'divineShield'],
    ['taunt', '嘲讽', 2, 'TAUNT', 'taunt'], ['stealth', '潜行', 4, 'STEALTH', 'stealth'],
    ['windfury', '风怒', 8, 'WINDFURY', 'windfury'], ['rally', '进击', 16, 'BACON_RALLY', 'rally'],
    ['deathrattle', '亡语', 32, 'DEATHRATTLE', 'deathrattle'],
    ['mega-windfury', '超级风怒', 64, 'MEGA_WINDFURY', 'megaWindfury'],
    ['reborn', '复生', 128, 'REBORN', 'reborn'], ['poisonous', '剧毒', 256, 'POISONOUS', 'poisonous'],
    ['venomous', '烈毒', 512, 'VENOMOUS', 'venomous'], ['lifesteal', '吸血', 1024, 'LIFESTEAL', 'lifesteal'],
    ['dark-gift', '黑暗之赐', 16384, 'HAS_DARK_GIFT', 'hasDarkGift'],
    ['timewarp', '时空扭曲', 32768, 'BACON_TIMEWARPED', 'timewarped'],
  ];
  // These are the original board textures, cached with the website. State comes
  // only from the observed tags/bitset; artwork never implies an active effect.
  const KEYWORD_TEXTURES = Object.freeze({
    'divine-shield': 'client-divine-shield', stealth: 'client-stealth', windfury: 'client-windfury',
    'mega-windfury': 'client-mega-windfury', reborn: 'client-reborn', 'dark-gift': 'client-dark-gift', timewarp: 'client-timewarp',
    rally: 'keyword-rally', deathrattle: 'keyword-deathrattle', poisonous: 'keyword-poisonous', venomous: 'keyword-venomous', lifesteal: 'keyword-lifesteal',
  });
  function keywordFlags(card) {
    const encoded = card.keywordFlags;
    return typeof encoded === 'string' && /^[0-9a-f]{1,8}$/i.test(encoded) ? parseInt(encoded, 16)
      : Number.isSafeInteger(encoded) && encoded >= 0 && encoded <= 0xffffffff ? encoded : null;
  }
  function shieldState(card) {
    const flags = keywordFlags(card);
    if (flags !== null) return flags & 2048 ? flags & 8192 ? 'cracks-2' : flags & 4096 ? 'cracks-1' : 'full' : null;
    const capacity = Number(card.tags?.DIVINE_SHIELD ?? card.tags?.['194'] ?? card.tags?.divineShield);
    const damage = Number(card.tags?.DIVINE_SHIELD_DAMAGE ?? card.tags?.['3859'] ?? card.tags?.divineShieldDamage ?? 0);
    return capacity > 1 && damage < capacity ? damage >= 2 ? 'cracks-2' : damage === 1 ? 'cracks-1' : 'full' : null;
  }
  function handLocked(card) {
    const flags = keywordFlags(card);
    if (flags !== null) return (flags & 65536) !== 0;
    const value = card.tags?.UNPLAYABLE_VISUALS ?? card.tags?.['2798'];
    return value === true || typeof value === 'number' && Number.isFinite(value) && value > 0
      || typeof value === 'string' && /^\d+$/.test(value) && Number(value) > 0;
  }
  function keywordTexture(kind, label, card) {
    if (!KEYWORD_TEXTURES[kind]) return [];
    const shield = kind === 'divine-shield' ? shieldState(card) : null;
    const native = KEYWORD_TEXTURES[kind].startsWith('client-');
    const textures = ['windfury', 'mega-windfury'].includes(kind) ? [`${KEYWORD_TEXTURES[kind]}-curl-1`, `${KEYWORD_TEXTURES[kind]}-curl-2`]
      : [shield ? `client-shield-${shield}` : `${KEYWORD_TEXTURES[kind]}${card.golden === true && ['stealth', 'reborn'].includes(kind) ? '-golden' : ''}`];
    return textures.map(texture => {
      const image = el('img', `entity-effect effect-${kind}${native ? ' is-native-effect' : ''}`);
      image.alt = ''; image.setAttribute('aria-hidden', 'true'); image.setAttribute('decoding', 'async');
      const revision = kind === 'deathrattle' ? '?v=0eb9c46f'
        : ['stealth', 'reborn', 'dark-gift', 'windfury', 'mega-windfury', 'timewarp'].includes(kind) ? '?v=20261019-fx5' : '';
      const path = `/assets/battlegrounds/${texture}`;
      if (shield) image.setAttribute('data-shield-state', shield);
      if (native) {
        image.setAttribute('data-native-effect-kind', kind);
        image.setAttribute('data-static-src', `${path}.png${revision}`);
        image.setAttribute('data-animated-src', `${path}.webp${revision}`);
      }
      image.setAttribute('src', `${path}.png${revision}`);
      image.setAttribute('title', label); return image;
    });
  }
  const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const motionControllers = new Set();
  function syncFrameMotion(frame) {
    const moving = frame.getAttribute('data-motion-visible') !== 'false' && !document.hidden && !motionPreference?.matches && !paused;
    globalThis.ZooNativeEffects?.setState(frame, { visible: frame.getAttribute('data-motion-visible') !== 'false' && !document.hidden, animate: moving });
    const visit = node => {
      const kind = node.getAttribute?.('data-native-effect-kind');
      const rendered = kind && frame.getAttribute(`data-native-${kind === 'mega-windfury' ? 'windfury' : kind}`) === 'true';
      const source = node.getAttribute?.(moving && !rendered ? 'data-animated-src' : 'data-static-src');
      if (source && node.getAttribute('src') !== source) node.setAttribute('src', source);
      for (const child of node.children) visit(child);
    };
    visit(frame);
  }
  // No per-frame JavaScript timer. Offscreen/background/reduced-motion cards
  // use their static native image instead of decoding an invisible animation.
  const createMotionObserver = () => {
    const frames = new Set();
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      for (const entry of entries) { entry.target.setAttribute('data-motion-visible', String(entry.isIntersecting)); syncFrameMotion(entry.target); }
    }, { rootMargin: '40px' }) : null;
    const controller = {
      observe(frame) { frames.add(frame); frame.setAttribute('data-motion-visible', String(!observer)); observer?.observe(frame); syncFrameMotion(frame); },
      disconnect() { observer?.disconnect(); for (const frame of frames) globalThis.ZooNativeEffects?.release(frame); frames.clear(); },
      release(root) { for (const frame of frames) if (root.contains(frame)) { observer?.unobserve(frame); globalThis.ZooNativeEffects?.release(frame); frames.delete(frame); } },
      sync() { for (const frame of frames) syncFrameMotion(frame); },
    };
    motionControllers.add(controller); return controller;
  };
  motionPreference?.addEventListener?.('change', () => { for (const controller of motionControllers) controller.sync(); });
  const motionObserver = createMotionObserver();
  function cardKeywords(card) {
    const flags = keywordFlags(card);
    const activeTag = value => value === true || typeof value === 'number' && Number.isFinite(value) && value > 0
      || typeof value === 'string' && /^\d+$/.test(value) && Number(value) > 0;
    const keywords = CARD_KEYWORDS.filter(([kind, , bit, tag, field]) => {
      if (flags !== null) return (flags & bit) !== 0;
      const value = card.tags?.[tag] ?? card.tags?.[field] ?? (kind === 'divine-shield' ? card.tags?.['194'] : kind === 'timewarp' ? card.tags?.['4503'] : undefined);
      if (!activeTag(value)) return false;
      if (kind !== 'divine-shield') return true;
      const damage = Number(card.tags?.DIVINE_SHIELD_DAMAGE ?? card.tags?.['3859'] ?? card.tags?.divineShieldDamage ?? 0);
      return damage < Number(value);
    });
    const giftTag = card.tags?.HAS_DARK_GIFT ?? card.tags?.hasDarkGift;
    const clearedGift = giftTag === false || giftTag === 0 || giftTag === '0';
    if (flags === null && !clearedGift && giftIds(card).length && !keywords.some(([kind]) => kind === 'dark-gift')) keywords.push(CARD_KEYWORDS.find(([kind]) => kind === 'dark-gift'));
    return keywords.filter(([kind]) => kind !== 'windfury' || !keywords.some(([other]) => other === 'mega-windfury'))
      .map(keyword => keyword[0] === 'divine-shield' && shieldState(card) ? [keyword[0], '强化圣盾', ...keyword.slice(2)] : keyword);
  }
  const giftIds = card => Array.isArray(card.darkGifts) ? card.darkGifts.filter(id => typeof id === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(id)).slice(0, 32).sort() : [];
  function giftLabels(card) {
    const counts = new Map();
    for (const id of giftIds(card)) counts.set(id, (counts.get(id) || 0) + 1);
    return [...counts].map(([id, count]) => {
      const catalog = globalThis.ZooDarkGiftCatalog?.definitions;
      const definition = catalog && Object.hasOwn(catalog, id) ? catalog[id] : null;
      return { id, count, name: definition?.name || '黑暗之赐', text: definition?.text || '已确认黑暗之赐，效果详情待识别。' };
    });
  }
  const portraitFailures = new Map();
  function cardPortrait(cardId) {
    const portrait = el('div', 'entity-portrait');
    portrait.setAttribute('aria-hidden', 'true');
    const silhouette = el('span', 'entity-silhouette'); portrait.append(silhouette);
    // Only revealed CardIDs select art; names and arbitrary URLs never do.
    if (typeof cardId !== 'string' || !/^[A-Za-z0-9_]{1,128}$/.test(cardId)) return portrait;
    portrait.setAttribute('data-card-id', cardId);
    if ((portraitFailures.get(cardId) ?? 0) > Date.now()) return portrait;
    const image = el('img', 'entity-art');
    image.alt = '';
    image.setAttribute('loading', 'lazy'); image.setAttribute('decoding', 'async');
    image.setAttribute('referrerpolicy', 'no-referrer');
    image.setAttribute('width', '256'); image.setAttribute('height', '256');
    let directFallback = false;
    image.addEventListener('load', () => {
      image.className = 'entity-art is-loaded'; silhouette.hidden = true; portraitFailures.delete(cardId);
    });
    image.addEventListener('error', () => {
      // The local cache is needed by WebGL, but a transient proxy/network
      // failure must not hide available art. Cross-origin fallback remains a
      // DOM image; the effect renderer safely keeps its PNG/WebP layers.
      if (!directFallback) {
        directFallback = true;
        image.setAttribute('src', `https://art.hearthstonejson.com/v1/256x/${cardId}.jpg`);
        return;
      }
      image.hidden = true; silhouette.hidden = false;
      // A missing image must not retry on every event-driven render.
      portraitFailures.delete(cardId); portraitFailures.set(cardId, Date.now() + 300000);
      if (portraitFailures.size > 256) portraitFailures.delete(portraitFailures.keys().next().value);
    });
    image.setAttribute('src', `/assets/battlegrounds/art/${cardId}.jpg`);
    portrait.append(image); return portrait;
  }
  function cardLabels(card, frame) {
    const metadata = card.metadata;
    if (!metadata) return;
    if (positive(metadata.tavernTier) && metadata.tavernTier <= 7) {
      const flag = el('img', 'entity-tier-flag');
      flag.alt = `星级 ${metadata.tavernTier}`;
      flag.setAttribute('aria-label', `星级 ${metadata.tavernTier}`);
      flag.setAttribute('title', `星级 ${metadata.tavernTier}`);
      flag.setAttribute('src', `/assets/battlegrounds/native-tier-${metadata.tavernTier}.png`);
      frame.append(flag);
    }
  }
  function fullCardFrame(card, name, minion, stats, keywords) {
    const frame = el('div', `entity-frame entity-hand-frame${minion ? ' hand-minion' : ' entity-spell-frame'}`);
    const definition = globalThis.ZooCardVisuals?.cardFace?.(card.cardId);
    const face = el('div', 'entity-full-face'), fallback = el('div', 'entity-face-fallback');
    const missing = el('span', 'muted', '卡图暂不可用');
    fallback.append(el('strong', 'entity-name', name), missing);
    face.append(fallback);
    if (typeof card.cardId === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(card.cardId)) {
      const imageId = card.golden === true && definition?.premiumImageId || definition?.imageId || card.cardId;
      const url = `https://art.hearthstonejson.com/v1/${definition ? 'bgs' : 'render'}/latest/zhCN/512x/${imageId}.png`;
      if ((portraitFailures.get(url) ?? 0) <= Date.now()) {
        const image = el('img', 'entity-full-art'); image.alt = name;
        image.setAttribute('loading', 'lazy'); image.setAttribute('decoding', 'async');
        image.setAttribute('referrerpolicy', 'no-referrer');
        image.addEventListener('load', () => {
          image.className = 'entity-full-art is-loaded'; fallback.className = 'entity-face-fallback sr-only';
          missing.hidden = true;
          portraitFailures.delete(url);
        });
        image.addEventListener('error', () => {
          image.hidden = true; fallback.className = 'entity-face-fallback';
          missing.hidden = false;
          portraitFailures.set(url, Date.now() + 300000);
          if (portraitFailures.size > 256) portraitFailures.delete(portraitFailures.keys().next().value);
        });
        image.setAttribute('src', url); face.append(image);
      }
    }
    if (keywords.some(([kind]) => kind === 'hand-locked')) {
      const chain = el('img', 'entity-hand-lock'); chain.alt = ''; chain.setAttribute('aria-hidden', 'true');
      chain.setAttribute('decoding', 'async'); chain.setAttribute('data-native-effect-kind', 'hand-locked');
      chain.setAttribute('data-static-src', '/assets/battlegrounds/client-hand-lock.png?v=20261020-2');
      chain.setAttribute('data-animated-src', '/assets/battlegrounds/client-hand-lock.webp?v=20261020-2');
      chain.setAttribute('src', chain.getAttribute('data-static-src')); face.append(chain);
    }
    frame.append(face);
    // Printed numbers are base stats. Show observed buffs separately rather
    // than painting a second set over numbers already present in the PNG.
    if (minion) frame.append(stats);
    if (keywords.length) frame.setAttribute('title', keywords.map(([, label]) => label).join('、'));
    return frame;
  }
  function entityCards(cards, emptyMessage, observer = motionObserver, context = 'board') {
    const list = el('ol', `entity-list${context === 'hand' ? ' entity-hand-list' : ''}`);
    if (!Array.isArray(cards)) { list.append(el('li', 'snapshot-empty', '未提供快照，阵容未知。')); return list; }
    if (!cards.length) { list.append(el('li', 'snapshot-empty', emptyMessage || '快照未列出随从；不据此推断空场。')); return list; }
    list.tabIndex = 0; list.setAttribute('aria-label', '卡牌列表，可横向滚动');
    const sorted = cards.slice().sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || (a.entityId ?? 0) - (b.entityId ?? 0));
    for (const card of sorted) {
      const definition = globalThis.ZooCardVisuals?.cardFace?.(card.cardId);
      const type = String(card.cardType ?? card.tags?.CARDTYPE ?? definition?.type ?? '').toUpperCase();
      const spell = ['SPELL', '5', 'BATTLEGROUND_SPELL', '42'].includes(type);
      // Old snapshots did not always include CARDTYPE. An explicit non-minion
      // type takes precedence over stats, art or a previous minion identity.
      const minion = !type || ['MINION', '4'].includes(type);
      const keywords = minion ? cardKeywords(card) : [];
      if (context === 'hand' && handLocked(card)) keywords.push(['hand-locked', '锁定']);
      const legendary = minion && globalThis.ZooCardVisuals?.hasLegendaryFrame(card.cardId) === true;
      const fullCard = context === 'hand' || !minion;
      const item = el('li', `entity-card${fullCard ? ' in-hand' : ''}${card.golden === true ? ' golden' : ''}${legendary ? ' legendary' : ''}${!minion ? spell ? ' is-spell' : ' is-other-card' : ''}${keywords.map(([kind]) => ` has-${kind}`).join('')}`);
      const name = card.name || definition?.name || card.cardId || (card.entityId == null ? '未识别卡牌' : `实体 ${card.entityId}`);
      if (hasField(card, 'position')) item.append(el('span', 'entity-position', card.position == null ? '位置未知' : `位置 ${card.position}`));
      if (!fullCard) item.append(el('strong', 'entity-name', name));
      const stats = el('span', 'entity-stats');
      if (fullCard) stats.append(el('span', 'entity-live-label', '当前'));
      for (const [kind, label, value] of [['attack', '攻击', card.attack], ['health', '生命', card.health]]) {
        if (fullCard && kind === 'health') stats.append(el('span', 'entity-stat-divider', '/'));
        const stat = el('span', kind); stat.append(el('span', 'sr-only', `${label} `), el('strong', '', value ?? '—')); stats.append(stat);
      }
      const frame = fullCard ? fullCardFrame(card, name, minion, stats, keywords) : el('div', 'entity-frame');
      const shell = el('span', 'entity-shell'); shell.setAttribute('aria-hidden', 'true');
      if (!fullCard) frame.append(cardPortrait(card.cardId));
      if (!fullCard && keywords.some(([kind]) => kind === 'taunt')) {
        const taunt = el('span', 'entity-taunt'); taunt.setAttribute('aria-hidden', 'true'); frame.append(taunt);
      }
      if (!fullCard) frame.append(shell);
      if (!fullCard && card.golden === true && keywords.some(([kind]) => kind === 'reborn')) {
        const ornaments = el('span', 'entity-gold-ornaments'); ornaments.setAttribute('aria-hidden', 'true'); frame.append(ornaments);
      }
      if (!fullCard && legendary) {
        const dragon = el('span', 'entity-legendary'); dragon.setAttribute('aria-hidden', 'true');
        dragon.setAttribute('title', '传说随从'); frame.append(dragon);
      }
      for (const [kind, label] of fullCard ? [] : keywords) {
        const textures = keywordTexture(kind, label, card);
        // The original 300x350 canvases share the frame registration. Their
        // skull/flasks overlap the horn at the game positions and original scale.
        frame.append(...textures);
      }
      const backplates = el('span', 'entity-stat-backplates'); backplates.setAttribute('aria-hidden', 'true');
      if (!fullCard) frame.append(backplates, stats);
      if (!fullCard && observer && keywords.some(([kind]) => ['divine-shield', 'stealth', 'windfury', 'mega-windfury', 'reborn', 'dark-gift', 'timewarp'].includes(kind))) {
        const active = kind => keywords.some(([key]) => kind === key);
        globalThis.ZooNativeEffects?.register(frame, { golden: card.golden === true, stealth: active('stealth'), windfury: active('windfury'), megaWindfury: active('mega-windfury'),
          reborn: active('reborn'), divineShield: active('divine-shield'), shieldState: shieldState(card), darkGift: active('dark-gift'), timewarp: active('timewarp'), darkGifts: giftIds(card) });
        frame.setAttribute('data-motion-visible', 'false'); observer.observe(frame);
      }
      if (fullCard && observer && keywords.some(([kind]) => kind === 'hand-locked')) {
        frame.setAttribute('data-motion-visible', 'false'); observer.observe(frame);
      }
      if (keywords.length) frame.setAttribute('title', keywords.map(([, label]) => label).join('、'));
      item.append(frame);
      if (minion && keywords.some(([kind]) => kind === 'dark-gift')) {
        const labels = giftLabels(card), list = el('ul', 'entity-dark-gifts'); list.setAttribute('aria-label', '当前黑暗之赐');
        if (!labels.length) list.append(el('li', 'dark-gift-keyword', '黑暗之赐 · 详情待识别'));
        for (const gift of labels) {
          const label = el('li', 'dark-gift-keyword', `${gift.name}${gift.count > 1 ? ` ×${gift.count}` : ''}`);
          label.setAttribute('data-gift-id', gift.id); label.setAttribute('title', gift.text); label.tabIndex = 0;
          label.append(el('span', 'dark-gift-description', gift.text)); list.append(label);
        }
        item.append(list);
      }
      if (keywords.length) {
        const badges = el('ul', 'entity-keywords sr-only'); badges.setAttribute('aria-label', '日志确认的当前关键词');
        for (const [kind, label] of keywords) badges.append(el('li', `entity-keyword keyword-${kind}`, label));
        item.append(badges);
      }
      if (!fullCard) cardLabels(card, frame);
      list.append(item);
    }
    const visuals = globalThis.ZooCardVisuals;
    if (cards.some(card => typeof card.cardId === 'string' && card.cardId) && visuals?.load && !visuals.loaded) {
      const refresh = () => {
        if (list.isConnected === false) return;
        observer?.release?.(list);
        const ready = entityCards(cards, emptyMessage, observer, context);
        list.replaceChildren(...Array.from(ready.children));
      };
      visuals.onReady(refresh);
      let retryItem;
      const showRetry = () => {
        if (retryItem) return;
        const item = el('li', 'snapshot-empty'), retry = el('button', '', '重新载入卡牌资料'); retry.type = 'button';
        retryItem = item;
        retry.addEventListener('click', () => { retry.disabled = true; void request().finally(() => { retry.disabled = false; }); });
        item.append(retry); list.append(item);
      };
      const request = () => visuals.load().catch(showRetry);
      if (visuals.error) showRetry(); else void request();
    }
    return list;
  }

  const syncMotion = () => { for (const controller of motionControllers) controller.sync(); };
  document.addEventListener('visibilitychange', syncMotion);
  globalThis.ZooCardRenderer = Object.freeze({
    entityCards, cardPortrait, cardKeywords, handLocked, shieldState, giftIds, createMotionObserver,
    motionObserver, motionControllers, portraitFailures,
    setPaused(value) { paused = value === true; syncMotion(); },
  });
})();
