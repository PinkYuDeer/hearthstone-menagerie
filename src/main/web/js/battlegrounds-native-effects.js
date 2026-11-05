(() => {
  'use strict';
  const frames = new Map(), images = new Map();
  const width = 300, height = 330, interval = 1000 / 24;
  const attributes = { stealth: 'stealth', windfury: 'windfury', megaWindfury: 'mega-windfury', reborn: 'reborn',
    divineShield: 'divine-shield', empoweredShield: 'divine-shield', darkGift: 'dark-gift', timewarp: 'timewarp' };
  let shared, rendererPromise, raf = 0, last = -Infinity;
  const imageUrls = node => [...getComputedStyle(node).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(match => match[1]);
  function loadImage(url) {
    const target = new URL(url || '', location.href);
    if (!url || target.origin !== location.origin || !target.pathname.startsWith('/assets/battlegrounds/')) return Promise.reject(new Error('untrusted native artwork'));
    url = target.pathname + target.search;
    if (images.has(url)) return images.get(url);
    const promise = new Promise((resolve, reject) => {
      const image = new Image(); image.decoding = 'async';
      image.onload = () => resolve(image); image.onerror = () => reject(new Error('native artwork unavailable')); image.src = url;
    });
    images.set(url, promise);
    if (images.size > 64) images.delete(images.keys().next().value);
    promise.catch(() => images.delete(url)); return promise;
  }
  function renderer() {
    if (!rendererPromise) {
      shared = document.createElement('canvas'); shared.width = width; shared.height = height;
      shared.addEventListener('webglcontextlost', () => {
        if (raf) cancelAnimationFrame(raf); raf = 0;
        for (const entry of frames.values()) restoreFallback(entry);
      });
      rendererPromise = globalThis.NativeKeywordRenderer.create(shared, { assetBase: '/assets/battlegrounds/native-fx/' });
    }
    return rendererPromise;
  }
  const eligible = entry => !entry.released && entry.visible && !document.hidden;
  const animate = entry => eligible(entry) && entry.animate && entry.ready;
  const supports = (entry, key) => (entry.renderer.supportedEffects ?? []).includes(key)
    && (key !== 'divineShield' || !entry.effects.shieldState) && (key !== 'empoweredShield' || !!entry.effects.shieldState);
  function canvasLayer(frame, className) {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    if (!context) return null;
    canvas.className = className; canvas.width = width; canvas.height = height;
    canvas.setAttribute('aria-hidden', 'true'); canvas.hidden = true; frame.append(canvas);
    return { canvas, context };
  }
  function swapFallbacks(entry) {
    for (const image of entry.frame.querySelectorAll('.entity-effect[data-native-effect-kind]')) {
      const kind = image.getAttribute('data-native-effect-kind');
      const rendered = entry.frame.getAttribute(`data-native-${kind === 'mega-windfury' ? 'windfury' : kind}`) === 'true';
      const src = image.getAttribute(entry.animate && !rendered ? 'data-animated-src' : 'data-static-src');
      if (src && image.getAttribute('src') !== src) image.setAttribute('src', src);
    }
  }
  function schedule() {
    if (!raf && [...frames.values()].some(animate)) raf = requestAnimationFrame(tick);
  }
  function tick(timestamp) {
    raf = 0;
    if (timestamp - last >= interval) {
      last = timestamp;
      for (const entry of frames.values()) {
        if (!animate(entry)) { entry.lastTick = null; continue; }
        // One RAF, but each newly mounted effect starts at its own birth pose.
        // Paused/offscreen time must not skip the Reborn formation animation.
        const elapsed = entry.lastTick == null ? 0 : (timestamp - entry.lastTick) / 1000;
        entry.lastTick = timestamp;
        draw(entry, (entry.seconds ?? 0) + elapsed);
      }
    }
    schedule();
  }
  function draw(entry, seconds) {
    if (!eligible(entry) || !entry.ready) return;
    try {
      const windTimeSeconds = !entry.animate && seconds === 0 ? 1.1 : undefined;
      // Shields enclose the DOM stat gems/numbers in a separate transparent
      // layer. Both passes still reuse the same WebGL context and clock.
      if (!entry.rendered || !entry.shield || entry.baseAnimated) {
        entry.renderer.render(seconds, { effects: entry.baseEffects, background: entry.background,
          frameOverlay: entry.frameOverlay, rebornOverlay: entry.rebornOverlay, windTimeSeconds, timewarpTimeSeconds: !entry.animate && seconds === 0 ? 1.1 : undefined });
        entry.context.clearRect(0, 0, width, height); entry.context.drawImage(shared, 0, 0, width, height);
      }
      if (entry.shield) {
        entry.renderer.render(seconds, { effects: entry.shield.effects });
        entry.shield.context.clearRect(0, 0, width, height); entry.shield.context.drawImage(shared, 0, 0, width, height);
      }
      entry.seconds = seconds;
      if (!entry.rendered) {
        entry.rendered = true; entry.canvas.hidden = false;
        if (entry.shield) entry.shield.canvas.hidden = false;
        entry.frame.setAttribute('data-native-base', 'true');
        for (const key of entry.renderer.supportedEffects ?? []) if (attributes[key] && supports(entry, key)
          && (attributes[key] !== 'divine-shield' || entry.shield)) entry.frame.setAttribute(`data-native-${attributes[key]}`, 'true');
        swapFallbacks(entry);
      }
    } catch { restoreFallback(entry); }
  }
  function restoreFallback(entry) {
    // A driver/context loss leaves readable portraits and static/animated
    // fallbacks in place. It cannot break event polling or the card list.
    entry.ready = false; entry.rendered = false; entry.canvas.hidden = true; entry.frame.setAttribute('data-native-base', 'false');
    if (entry.shield) entry.shield.canvas.hidden = true;
    for (const key of entry.renderer?.supportedEffects ?? []) if (attributes[key]) entry.frame.setAttribute(`data-native-${attributes[key]}`, 'false');
    swapFallbacks(entry);
  }
  async function prepare(entry) {
    if (entry.preparing || entry.ready || !eligible(entry)) return;
    entry.preparing = true;
    try {
      const portrait = entry.frame.querySelector('.entity-portrait'), art = portrait?.querySelector('.entity-art');
      if (!art) return;
      // Stat gems/numbers stay in DOM between the base and shield canvases.
      const layers = [['entity-taunt', 'background'], ['entity-shell', 'frameOverlay'],
        ['entity-legendary', 'frameOverlay'], ['entity-gold-ornaments', 'rebornOverlay']].flatMap(([name, surface]) => {
        const node = entry.frame.querySelector(`.${name}`); return node ? imageUrls(node).reverse().map(url => ({ node, url, surface })) : [];
      });
      const [engine, photo, mask, ...textures] = await Promise.all([renderer(), loadImage(art.getAttribute('src')),
        loadImage(/url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(portrait).maskImage)?.[1]), ...layers.map(layer => loadImage(layer.url))]);
      if (entry.released || !eligible(entry)) return;
      const box = entry.frame.getBoundingClientRect(); if (!box.width) return;
      // The client meshes use one logical 1000×1100 canvas; the frame is
      // (153,136)-(700,858). Read DOM registration once, never in the draw loop.
      const scale = 547 / box.width;
      const rectangle = node => {
        const rect = node.getBoundingClientRect();
        return [(rect.left - box.left) * scale + 153, (rect.top - box.top) * scale + 136, rect.width * scale, rect.height * scale];
      };
      const surfaces = {}, contexts = {};
      for (const name of new Set(['background', ...layers.map(layer => layer.surface)])) {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        surfaces[name] = canvas; contexts[name] = canvas.getContext('2d'); contexts[name].scale(width / 1000, height / 1100);
      }
      const context = contexts.background;
      const [x, y, w, h] = rectangle(art), cover = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
      context.save(); context.beginPath(); context.rect(x, y, w, h); context.clip();
      context.drawImage(photo, x + (w - photo.naturalWidth * cover) / 2, y + (h - photo.naturalHeight * cover) / 2,
        photo.naturalWidth * cover, photo.naturalHeight * cover); context.restore();
      context.globalCompositeOperation = 'destination-in'; context.drawImage(mask, 100, 0, 800, 900);
      context.globalCompositeOperation = 'source-over';
      layers.forEach((layer, index) => contexts[layer.surface].drawImage(textures[index], ...rectangle(layer.node)));
      entry.renderer = engine; Object.assign(entry, surfaces);
      entry.baseEffects = { ...entry.effects, divineShield: false, shieldState: null };
      entry.baseAnimated = !!(entry.effects.stealth || entry.effects.windfury || entry.effects.megaWindfury
        || entry.effects.reborn || entry.effects.timewarp || entry.effects.darkGift || entry.effects.darkGifts?.length);
      if ((entry.effects.divineShield || entry.effects.shieldState)
        && supports(entry, entry.effects.shieldState ? 'empoweredShield' : 'divineShield')) {
        entry.shield ??= canvasLayer(entry.frame, 'entity-native-canvas entity-native-shield-canvas');
        if (entry.shield) entry.shield.effects = { golden: entry.effects.golden, divineShield: entry.effects.divineShield, shieldState: entry.effects.shieldState };
      }
      entry.ready = true;
      draw(entry, 0); schedule();
    } catch { /* Native assets unavailable: keep the complete DOM fallback. */ }
    finally { entry.preparing = false; }
  }
  globalThis.ZooNativeEffects = Object.freeze({
    register(frame, effects) {
      if (!globalThis.NativeKeywordRenderer || typeof requestAnimationFrame !== 'function' || frames.has(frame)) return;
      const layer = canvasLayer(frame, 'entity-native-canvas'); if (!layer) return;
      frames.set(frame, { frame, effects, ...layer, visible: false, animate: false, ready: false, preparing: false, released: false });
    },
    setState(frame, state) {
      const entry = frames.get(frame); if (!entry) return;
      if (!state.visible || !state.animate || !entry.visible || !entry.animate) entry.lastTick = null;
      entry.visible = state.visible; entry.animate = state.animate;
      if (eligible(entry)) { if (entry.ready) draw(entry, entry.seconds ?? 0); else prepare(entry); }
      if (!state.animate && ![...frames.values()].some(animate) && raf) { cancelAnimationFrame(raf); raf = 0; }
      schedule();
    },
    release(frame) {
      const entry = frames.get(frame); if (!entry) return;
      entry.released = true; restoreFallback(entry);
      entry.background = entry.frameOverlay = entry.rebornOverlay = null; entry.canvas.remove(); entry.shield?.canvas.remove(); frames.delete(frame);
      if (![...frames.values()].some(animate) && raf) { cancelAnimationFrame(raf); raf = 0; }
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf); raf = 0;
      for (const frame of [...frames.keys()]) this.release(frame);
      rendererPromise?.then(engine => engine.destroy()).catch(() => {}); images.clear();
    },
  });
  globalThis.addEventListener?.('pagehide', event => { if (!event.persisted) globalThis.ZooNativeEffects.destroy(); });
})();
