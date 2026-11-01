// One production control for formal games, all demo perspectives and UI tests.
(() => {
  'use strict';
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : null;
  const array = value => Array.isArray(value) ? value : [];
  const labels = { hero_selection: '英雄', trinket: '饰品', dark_gift_discover: '黑暗之赐', hero_power: '英雄技能', quest_reward: '任务奖励', quest: '任务' };
  const storageKey = 'zoo-selection-presentation-v1';
  const defaultStorage = () => { try { return globalThis.sessionStorage; } catch { return null; } };
  // Stable equality markers only; their inputs never leave memory. These are
  // not authentication keys and do not grant access to a choice or its cards.
  const opaqueKey = value => {
    const input = JSON.stringify(value);
    let a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      a = b ^ Math.imul(a ^ code, 597399067); b = c ^ Math.imul(b ^ code, 2869860233);
      c = d ^ Math.imul(c ^ code, 951274213); d = a ^ Math.imul(d ^ code, 2716044179);
    }
    a = Math.imul(c ^ a >>> 18, 597399067); b = Math.imul(d ^ b >>> 22, 2869860233);
    c = Math.imul(a ^ c >>> 17, 951274213); d = Math.imul(b ^ d >>> 19, 2716044179);
    return [a ^ b ^ c ^ d, b ^ a, c ^ a, d ^ a].map(part => (part >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const isOpaqueKey = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
  const offerKeyFor = player => opaqueKey([player.category || 'hero_selection', array(player.candidates).map(card => JSON.stringify([
    safeId(card?.cardId), Number.isSafeInteger(card?.entityId) && card.entityId > 0 ? card.entityId : null,
    array(card?.effects).map(effect => safeId(effect?.cardId)).filter(Boolean).sort()
  ])).sort()]);

  // Only opaque keys and presentation times persist through a browser refresh.
  // No candidate, name, card text, session token or account asset is stored.
  function createPresentationClock({ now = () => Date.now(), storage = defaultStorage(), resultDurationMs = 5000 } = {}) {
    let scope = null, entries = new Map(), lastPlayers = new Map(), saved = null;
    try { saved = JSON.parse(storage?.getItem(storageKey) || 'null'); } catch { /* Disabled/private browser storage is optional. */ }
    const persist = () => { try { storage?.setItem(storageKey, JSON.stringify({ scope, entries: [...entries].slice(-64) })); } catch { /* Memory still preserves polling. */ } };
    const clear = () => { scope = null; entries.clear(); lastPlayers.clear(); saved = null; try { storage?.removeItem(storageKey); } catch { /* Optional storage. */ } };
    function view(model, { viewer = {}, categories = Object.keys(labels), ownerPlayerId = null } = {}) {
      const empty = { model: { ...model, players: [] }, nextChangeAt: null };
      if (!model?.roomId || !Number.isSafeInteger(model.roundNumber) || model.connected === false
          || !viewer.isJudge && !viewer.playerId) { clear(); return empty; }
      const currentScope = opaqueKey([model.roomId, model.roundNumber, viewer.isJudge === true ? 'judge' : viewer.playerId]);
      const timestamp = now();
      if (scope !== currentScope) {
        scope = currentScope; entries.clear(); lastPlayers.clear();
        if (saved?.scope === scope && Array.isArray(saved.entries)) for (const pair of saved.entries.slice(-64)) {
          if (!Array.isArray(pair) || pair.length !== 2) continue;
          const [key, entry] = pair;
          if (isOpaqueKey(key) && entry && isOpaqueKey(entry.offerKey) && Number.isFinite(entry.shownAt) && entry.shownAt >= 0 && entry.shownAt <= timestamp
              && (entry.selectedAt === null || Number.isFinite(entry.selectedAt) && entry.selectedAt >= entry.shownAt && entry.selectedAt <= timestamp)
              && (entry.revealedAt == null || entry.selectedAt !== null && Number.isFinite(entry.revealedAt) && entry.revealedAt >= entry.selectedAt && entry.revealedAt <= timestamp)) {
            entries.set(key, { offerKey: entry.offerKey, shownAt: entry.shownAt, selectedAt: entry.selectedAt, revealedAt: entry.revealedAt ?? null });
          }
        }
        saved = null;
      }
      const keyFor = player => opaqueKey(player.selectionKey || [model.roomId, model.roundNumber, player.playerId, player.category || 'hero_selection', player.gameRound, player.choiceId]);
      const visible = array(model.players).filter(player => player && Object.hasOwn(labels, player.category || 'hero_selection')
        && (viewer.isJudge === true || player.playerId === viewer.playerId)).map(player => lastPlayers.get(keyFor(player)) || player);
      const incoming = new Set(visible.map(keyFor));
      // A confirmed result already being presented finishes its display even
      // when the server's freshness window closes during the next poll. This
      // cache stays in memory and is destroyed on scope change/disconnection.
      for (const [key, player] of lastPlayers) if (!incoming.has(key)) visible.push(player);
      const result = [], deadlines = [];
      for (const player of visible) {
        if (ownerPlayerId && player.playerId !== ownerPlayerId) continue;
        const category = player.category || 'hero_selection';
        if (!categories.includes(category)) continue;
        const key = keyFor(player);
        const offerKey = offerKeyFor(player), confirmed = player.status === 'selected' && array(player.selected).length > 0;
        let entry = entries.get(key);
        // A refresh retains the confirmation time, but never its private model.
        // Until that result arrives again, suppress stale offers rather than
        // undoing confirmation or persisting cards to reconstruct the result.
        if (entry?.selectedAt != null && (!confirmed || entry.offerKey !== offerKey)) continue;
        if (!entry || entry.offerKey !== offerKey) entry = { offerKey, shownAt: timestamp, selectedAt: null, revealedAt: null };
        if (confirmed) {
          if (entry.selectedAt === null) entry.selectedAt = timestamp;
          lastPlayers.set(key, player);
        }
        entries.set(key, entry);
        const offerMs = array(player.candidates).length ? category === 'hero_selection' ? 10000 : 5000 : 0;
        const resultAt = entry.selectedAt === null ? null : Math.max(entry.shownAt + offerMs, entry.selectedAt);
        if (resultAt !== null && timestamp >= resultAt && entry.revealedAt == null) entry.revealedAt = timestamp;
        const expiresAt = entry.revealedAt == null ? null : entry.revealedAt + (Number.isFinite(resultDurationMs) && resultDurationMs > 0 ? resultDurationMs : 5000);
        if (expiresAt !== null && timestamp >= expiresAt) continue;
        if (resultAt !== null && timestamp < resultAt) {
          result.push({ ...player, category, status: 'offered', selected: [] }); deadlines.push(resultAt);
        } else {
          result.push({ ...player, category });
          if (expiresAt !== null) deadlines.push(expiresAt);
        }
      }
      persist();
      return { model: { ...model, players: result }, nextChangeAt: deadlines.length ? Math.min(...deadlines) : null };
    }
    return Object.freeze({ view, clear, now });
  }
  const presentationClock = createPresentationClock();

  // Battlegrounds renders cover trinkets, Dark Gift offers, quests, rewards
  // and hero powers, which the collectible render set lacks; the collectible
  // set is the second try.
  const handCardUrls = cardId => {
    const face = globalThis.ZooCardVisuals?.cardFace?.(cardId);
    return [`https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/${safeId(face?.imageId) || cardId}.png`,
      `https://art.hearthstonejson.com/v1/render/latest/zhCN/512x/${cardId}.png`];
  };
  // Hero-selection renders (arched frame with default armor) pinned per CardID
  // by tools/battle-collector/update-web-bg-hero-renders.mjs; loaded once.
  const heroRenderUrl = /^https:\/\/d15f34w2p8l1cc\.cloudfront\.net\/hearthstone\/[0-9a-f]{64}\.png$/;
  const heroRenderListeners = new Set();
  let heroRenders = null, skinTiers = new Map(), heroRendersRequested = false;
  function heroRenderFor(cardId) {
    if (heroRenders) return heroRenders.get(cardId) || null;
    if (!heroRendersRequested && typeof globalThis.fetch === 'function') {
      heroRendersRequested = true;
      globalThis.fetch('/data/battlegrounds-hero-renders.json').then(response => response.ok ? response.json() : null).catch(() => null).then(data => {
        heroRenders = new Map(Object.entries(data?.heroes || {}).filter(([key, value]) => safeId(key) && heroRenderUrl.test(value?.image)));
        skinTiers = new Map(['epic', 'legendary'].flatMap(tier => array(data?.skinTiers?.[tier]).filter(safeId).map(id => [id, tier])));
        if (heroRenders.size) for (const listener of [...heroRenderListeners]) listener();
      });
    }
    return null;
  }
  // The library has no renders for skins (CardID_SKIN_X). A skin's own art is
  // placed exactly as the renders crop it, inside its tier's selection frame
  // (rare, epic or legendary), with its base hero's armor where the render
  // shows it. A hero without armor (Patchwerk) shows its health there.
  const heroBaseId = cardId => /^(.+?)_SKIN_[A-Za-z0-9]+$/.exec(cardId)?.[1] || null;
  /** A hero's starting health (skins use their base hero); null until the
   * renders are loaded or for an unknown hero. */
  function heroMaxHealth(cardId) {
    const id = safeId(cardId);
    if (!id) return null;
    const render = heroRenderFor(id) || (heroBaseId(id) ? heroRenderFor(heroBaseId(id)) : null);
    return render ? Number.isSafeInteger(render.health) && render.health > 0 ? render.health : 30 : null;
  }
  /** The hero as the game offers it. Null without a render or art. */
  function heroFigure(document, cardId, imageId) {
    const node = cls => { const element = document.createElement('span'); element.className = cls; element.setAttribute('aria-hidden', 'true'); return element; };
    const id = safeId(cardId), render = id ? heroRenderFor(id) : null;
    const base = !render && id ? heroBaseId(id) : null, stats = render || (base ? heroRenderFor(base) : null);
    const art = safeId(imageId);
    if (!render && !art) return null;
    const hero = node(`hero-selection-hero-render${render ? '' : ` is-composed is-${skinTiers.get(id) || 'rare'}`}`);
    if (render) { if (hero.style) hero.style.backgroundImage = `url("${render.image}")`; }
    else {
      const canvas = node('hero-selection-hero-canvas'), opening = node('hero-selection-hero-window'), portrait = node('hero-selection-hero-art');
      if (portrait.style) {
        portrait.style.backgroundImage = `url("https://art.hearthstonejson.com/v1/512x/${art}.jpg")`;
        // Each tile's own white margin is trimmed before the art fills the window.
        const trim = globalThis.ZooArtCrops?.fit?.(art);
        if (trim) Object.assign(portrait.style, trim);
      }
      opening.append(portrait); canvas.append(opening, node('hero-selection-hero-border')); hero.append(canvas);
    }
    const armor = !render && Number.isSafeInteger(stats?.armor) && stats.armor > 0 ? stats.armor : null;
    const health = !armor && Number.isSafeInteger(stats?.health) && stats.health > 0 ? stats.health : null;
    if (armor || health) { const stat = node(`hero-selection-hero-stat ${armor ? 'is-armor' : 'is-health'}`); stat.textContent = String(armor || health); hero.append(stat); }
    return hero;
  }

  function render(model, { document = globalThis.document, viewer = {}, categories = Object.keys(labels), placement = 'main', ownerPlayerId = null } = {}) {
    const node = (tag, cls, value) => {
      const element = document.createElement(tag); element.className = cls;
      if (value !== undefined) element.textContent = String(value ?? '');
      return element;
    };
    const root = node('section', `panel hero-selection-preview${placement === 'right' ? ' is-right-rail' : placement === 'roster' ? ' is-roster' : ''}`);
    root.setAttribute('aria-label', '英雄选择实时预览');
    root.setAttribute('data-hero-selection-preview', '');
    const players = array(model?.players).filter(player => player
      && (!ownerPlayerId || player.playerId === ownerPlayerId)
      && categories.includes(player.category || 'hero_selection')
      && (viewer.isJudge === true || player.playerId === viewer.playerId));
    if (!players.length) { root.hidden = true; return root; }
    if (placement !== 'roster') root.append(node('h2', 'hero-selection-title', categories.length === 1 && categories[0] === 'hero_selection' ? '选择英雄' : '选择预览'),
      node('p', 'hero-selection-help', '查看游戏中的候选与详情，选择结果由游戏确认。'));
    for (const player of players) {
      const category = player.category || 'hero_selection', label = labels[category] || '卡牌';
      const section = node('section', 'hero-selection-owner');
      section.setAttribute('data-player', player.playerId);
      section.setAttribute('data-selection-category', category);
      const selected = array(player.selected).slice(0, 1), selectedId = safeId(selected[0]?.cardId);
      const candidates = array(player.candidates).filter(card => safeId(card?.cardId)).slice(0, 8);
      const confirmed = player.status === 'selected' && selectedId;
      const offers = confirmed ? selected : candidates;
      const lockedCount = category === 'hero_selection' ? candidates.filter(card => card.locked === true).length : 0;
      const availableCount = category === 'hero_selection' ? candidates.filter(card => card.locked === false).length : 0;
      const accessKnown = candidates.length > 0 && lockedCount + availableCount === candidates.length;
      const availability = category === 'hero_selection' && !confirmed && (accessKnown || lockedCount > 0)
        ? accessKnown ? `${availableCount} 个可选、${lockedCount} 个锁定` : `${lockedCount} 个锁定，其余解锁状态待确认` : '';
      section.append(node('h3', '', placement === 'roster' ? `${label}选择${availability ? ` · ${availability}` : ''} · 回游戏确认`
        : `${player.displayName || (player.playerId === viewer.playerId ? '你' : '选手')} · ${label}选择`));
      const list = node('div', 'hero-selection-grid');
      list.setAttribute('data-candidate-count', offers.length);
      list.setAttribute('role', 'list');
      section.append(node('p', 'hero-selection-status', confirmed
        ? `已选${label}：${selected[0].name || selectedId}`
        : availability
          ? `已观测 ${candidates.length} 个英雄，${availability}，等待展示选择结果`
          : `已观测 ${candidates.length} 个候选，等待展示选择结果`));
      for (const card of offers) {
        const id = safeId(card?.cardId); if (!id) continue;
        const chosen = confirmed && id === selectedId;
        const locked = !confirmed && category === 'hero_selection' && card.locked === true;
        const detail = node('details', `hero-selection-card${chosen ? ' is-selected' : ''}${locked ? ' is-locked' : ''}`);
        detail.setAttribute('role', 'listitem');
        detail.setAttribute('data-hero-selection-key', JSON.stringify([model.roomId, model.roundNumber, player.selectionKey, player.playerId, category, player.choiceId, id]));
        const summary = node('summary', 'hero-selection-summary');
        summary.setAttribute('aria-label', `${card.name || id}${chosen ? `，已选${label}` : locked ? '，游戏中已锁定' : ''}，展开${category === 'hero_selection' ? '英雄技能' : label}详情`);
        const imageId = safeId(card.imageId);
        if (placement === 'roster' && category !== 'hero_selection') {
          // In the live roster non-hero offers look like the game's hand cards.
          // A Dark Gift offer shows its gift's own card beside it and carries
          // the Discover motes. Hover opens the card with the game's blue
          // gift panel underneath: icon, name and text.
          const gifts = array(card.effects).filter(effect => safeId(effect?.cardId)).slice(0, 4);
          // Popover images load eagerly so they are ready on the first hover.
          const image = (className, cardId, alt, loading = 'lazy', missing = art => { art.hidden = true; }) => {
            const art = node('img', className), [first, second] = handCardUrls(cardId); art.alt = alt;
            art.setAttribute('loading', loading); art.setAttribute('decoding', 'async'); art.setAttribute('referrerpolicy', 'no-referrer');
            art.onerror = () => { if (art.getAttribute('src') === first) art.setAttribute('src', second); else { art.onerror = null; missing(art); } };
            art.setAttribute('src', first); return art;
          };
          const hand = node('span', `hero-selection-hand${gifts.length ? ' has-gift' : ''}`);
          const art = image('hero-selection-hand-card', id, card.name || id, 'lazy', art => {
            art.hidden = true; if (imageId && globalThis.ZooCardRenderer?.cardPortrait) hand.append(globalThis.ZooCardRenderer.cardPortrait(imageId));
          });
          hand.append(art); summary.append(hand);
          const zoom = node('span', 'hero-selection-zoom'), zoomCard = node('span', `hero-selection-zoom-card${gifts.length ? ' has-gift' : ''}`);
          zoom.setAttribute('aria-hidden', 'true'); zoomCard.append(image('hero-selection-zoom-art', id, '', 'eager')); zoom.append(zoomCard);
          if (gifts.length) {
            const side = node('span', 'hero-selection-gift-side'), panel = node('span', 'hero-selection-gift-panel');
            for (const gift of gifts) {
              const item = node('span', 'hero-selection-gift-item'), giftCard = node('span', 'hero-selection-gift-card');
              giftCard.append(image('hero-selection-gift-art', gift.cardId, gift.name || '黑暗之赐'));
              item.append(giftCard, node('span', 'hero-selection-gift-caption', gift.name || '黑暗之赐')); side.append(item);
              const row = node('span', 'hero-selection-gift-row'), icon = node('img', 'hero-selection-gift-icon'), words = node('span', 'hero-selection-gift-words');
              icon.alt = ''; icon.setAttribute('decoding', 'async'); icon.setAttribute('referrerpolicy', 'no-referrer');
              icon.setAttribute('src', `https://art.hearthstonejson.com/v1/256x/${safeId(gift.cardId)}.jpg`);
              // Each tile's own white margin is trimmed before it covers the icon.
              const trim = globalThis.ZooArtCrops?.viewBox?.(gift.cardId);
              if (trim && icon.style) icon.style.objectViewBox = trim;
              words.append(node('strong', 'hero-selection-gift-name', gift.name || '黑暗之赐'), node('span', 'hero-selection-gift-text', gift.text || '赐福效果说明尚未识别'));
              row.append(icon, words); panel.append(row);
            }
            summary.append(side); zoom.append(panel);
            for (const target of [hand, zoomCard]) globalThis.ZooDarkGiftMotes?.attach?.(target);
          }
          hand.append(zoom);
          detail.className += gifts.length ? ' is-hand-card has-effects' : ' is-hand-card';
        } else if (placement === 'roster') {
          // The game's own selection look: arched frame with default armor.
          const hero = heroFigure(document, id, imageId); if (hero) summary.append(hero);
        } else if (imageId && globalThis.ZooCardRenderer?.cardPortrait) summary.append(globalThis.ZooCardRenderer.cardPortrait(imageId));
        summary.append(node('strong', 'hero-selection-name', card.name || id),
          node('span', 'hero-selection-expand', category === 'hero_selection' ? '查看英雄技能' : '查看详情'));
        if (chosen) summary.append(node('span', 'hero-selection-selected', '已选择'));
        if (locked) summary.append(node('span', 'hero-selection-lock', '🔒 已锁定'));
        const body = node('div', 'hero-selection-description');
        if (card.text) body.append(node('p', '', card.text));
        const powers = array(card.powers).slice(0, 9);
        for (const power of powers) body.append(node('h4', '', power.name || '英雄技能'), node('p', '', power.text || '技能说明尚未收录。'));
        for (const effect of array(card.effects).slice(0, 32)) body.append(node('h4', '', effect.name || '黑暗之赐'), node('p', '', effect.text || '说明尚未收录。'));
        // A quest shows its observed target and the reward it grants.
        const reward = card.quest?.reward;
        if (reward) body.append(node('h4', '', `奖励：${reward.name || '任务奖励'}`), node('p', '', reward.text || '奖励说明尚未收录。'));
        if (!powers.length && !card.text && !array(card.effects).length) body.append(node('p', '', `${label}详情尚未收录。`));
        detail.append(summary, body); list.append(detail);
      }
      section.append(list); root.append(section);
    }
    return root;
  }

  const cardIdOf = node => { try { return JSON.parse(node.getAttribute('data-hero-selection-key')).at(-1); } catch { return null; } };
  function cardRects(root) {
    const cards = new Map();
    for (const node of root.querySelectorAll?.('[data-hero-selection-key]') || [])
      if (typeof node.getBoundingClientRect === 'function') cards.set(cardIdOf(node), { node, rect: node.getBoundingClientRect() });
    return cards;
  }
  function settleChoice(host, root, offers) {
    if (typeof host.getBoundingClientRect !== 'function') return;
    const base = host.getBoundingClientRect(), kept = new Set();
    for (const node of root.querySelectorAll('[data-hero-selection-key]')) {
      const old = offers.get(cardIdOf(node)); if (!old || !node.animate) continue;
      kept.add(cardIdOf(node));
      const rect = node.getBoundingClientRect(), dx = old.rect.left - rect.left, dy = old.rect.top - rect.top;
      if (Math.abs(dx) + Math.abs(dy) >= 1) node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 460, delay: 120, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' });
    }
    // The old cards fade where they stood, inside a decorative copy of the
    // roster styling (outside it their figures would lose their layout).
    let ghosts = null;
    for (const [id, { node, rect }] of offers) {
      if (kept.has(id) || !node.animate) continue;
      if (!ghosts) {
        ghosts = host.ownerDocument.createElement('div');
        ghosts.className = 'hero-selection-preview is-roster hero-selection-ghosts';
        ghosts.setAttribute('aria-hidden', 'true'); ghosts.setAttribute('inert', '');
        host.append(ghosts);
      }
      Object.assign(node.style, { position: 'absolute', left: `${rect.left - base.left}px`, top: `${rect.top - base.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`, margin: '0' });
      ghosts.append(node);
      node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.9)' }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
    }
    if (ghosts) setTimeout(() => ghosts.remove(), 300);
  }

  function mount(host, model, options = {}) {
    if (!host) return null;
    let currentModel = model, currentOptions = options;
    const clock = options.clock || presentationClock;
    const schedule = options.schedule || globalThis.setTimeout, cancel = options.cancel || globalThis.clearTimeout;
    let timer = null, leaveTimer = null, root = null, destroyed = false, renderedKey = null;
    const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const cancelLeave = () => { if (leaveTimer !== null) cancel?.(leaveTimer); leaveTimer = null; };
    function paint() {
      if (destroyed) return;
      if (timer !== null) cancel?.(timer);
      const presentation = clock.view(currentModel, currentOptions);
      // Compare only the visible control. Heartbeats and another player's
      // choices must not recreate portraits, reset disclosures or steal focus.
      const shown = array(presentation.model?.players).filter(player => (!currentOptions.ownerPlayerId || player.playerId === currentOptions.ownerPlayerId)
        && (currentOptions.viewer?.isJudge === true || player.playerId === currentOptions.viewer?.playerId)
        && (currentOptions.categories || Object.keys(labels)).includes(player.category || 'hero_selection'));
      const key = JSON.stringify([presentation.model?.roomId, presentation.model?.roundNumber,
        currentOptions.placement, currentOptions.categories, currentOptions.ownerPlayerId,
        currentOptions.viewer?.isJudge === true, currentOptions.viewer?.playerId, shown]);
      if (renderedKey !== key) {
        const disclosures = new Map(Array.from(host.querySelectorAll?.('[data-hero-selection-key]') || [])
          .map(node => [node.getAttribute('data-hero-selection-key'), { open: node.open,
            focused: node.contains?.(host.ownerDocument?.activeElement) }]));
        const next = render(presentation.model, { document: host.ownerDocument || globalThis.document, ...currentOptions });
        cancelLeave();
        // In a roster row a closing choice fades out while the seat's info
        // fades back in; the hidden replacement lands after the fade.
        if (root && !root.hidden && next.hidden && currentOptions.placement === 'roster' && schedule && !reducedMotion()) {
          const outgoing = root; outgoing.classList?.add('is-leaving');
          leaveTimer = schedule(() => { leaveTimer = null; if (!destroyed && outgoing.parentNode === host) host.replaceChildren(next); }, 300);
          root = next; renderedKey = key;
          currentOptions.onActiveChange?.(false);
          timer = presentation.nextChangeAt !== null && schedule
            ? schedule(paint, Math.max(1, presentation.nextChangeAt - clock.now())) : null;
          return;
        }
        // A roster choice that confirms its result keeps the chosen card in
        // view: it slides to the first slot while the other offers fade.
        const confirming = currentOptions.placement === 'roster' && root && !root.hidden && !next.hidden && !reducedMotion()
          && next.querySelector?.('.hero-selection-card.is-selected') && !root.querySelector?.('.hero-selection-card.is-selected');
        const offers = confirming ? cardRects(root) : null;
        if (offers) next.classList?.add('is-settling');
        root = next;
        host.replaceChildren(root);
        renderedKey = key;
        if (offers) settleChoice(host, root, offers);
        for (const node of root.querySelectorAll?.('[data-hero-selection-key]') || []) {
          const previous = disclosures.get(node.getAttribute('data-hero-selection-key'));
          if (!previous) continue;
          node.open = previous.open;
          if (previous.focused) node.querySelector('summary')?.focus({ preventScroll: true });
        }
        currentOptions.onActiveChange?.(!root.hidden);
      }
      timer = presentation.nextChangeAt !== null && schedule
        ? schedule(paint, Math.max(1, presentation.nextChangeAt - clock.now())) : null;
    }
    // Hero renders arrive once per page; redraw an open choice with them.
    const refreshHeroes = () => { renderedKey = null; paint(); };
    heroRenderListeners.add(refreshHeroes);
    paint();
    return Object.freeze({ host, get root() { return root; }, get active() { return !root?.hidden; },
      update(nextModel, nextOptions = currentOptions) { currentModel = nextModel; currentOptions = nextOptions; paint(); },
      destroy() { destroyed = true; heroRenderListeners.delete(refreshHeroes); if (timer !== null) cancel?.(timer); timer = null; cancelLeave(); } });
  }
  globalThis.ZooHeroSelectionPreview = Object.freeze({ render, mount, heroFigure, heroMaxHealth, createPresentationClock, presentationClock });
})();
