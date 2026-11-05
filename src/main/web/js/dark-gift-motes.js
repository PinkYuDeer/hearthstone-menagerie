// Dark Gift Discover motes over hand cards. The game's
// EDRFX_DarkGift_Discover_Motes particle system is drawn by the shared
// native renderer (the old collector's) and copied onto each card's overlay.
// The renderer and its assets load only when a Dark Gift offer first appears.
(() => {
  'use strict';
  const width = 300, height = 330, interval = 1000 / 24;
  const entries = new Map();
  let enginePromise = null, shared = null, raf = 0, last = -Infinity, observer = null, failed = false;
  const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  function loadRenderer() {
    if (globalThis.NativeKeywordRenderer) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/native-keyword-renderer.js'; script.async = true;
      script.onload = resolve; script.onerror = () => reject(new Error('native renderer unavailable'));
      document.head.append(script);
    });
  }
  function engine() {
    enginePromise ??= loadRenderer().then(() => {
      shared = document.createElement('canvas'); shared.width = width; shared.height = height;
      return globalThis.NativeKeywordRenderer.create(shared, { assetBase: '/assets/battlegrounds/native-fx/' });
    });
    return enginePromise;
  }
  function paint(renderer, entry, seconds) {
    renderer.render(seconds, { effects: { darkGift: true }, seed: entry.seed });
    entry.context.clearRect(0, 0, width, height); entry.context.drawImage(shared, 0, 0);
    entry.canvas.hidden = false;
  }
  function tick(timestamp) {
    raf = 0;
    enginePromise?.then(renderer => {
      if (timestamp - last >= interval) {
        last = timestamp;
        for (const [target, entry] of entries) {
          if (!target.isConnected && entry.attached) { entries.delete(target); observer?.unobserve(target); continue; }
          if (target.isConnected) entry.attached = true;
          // A closed hover zoom stays laid out but hidden; skip drawing it.
          if (entry.visible && (target.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true)) paint(renderer, entry, timestamp / 1000);
        }
      }
      schedule();
    }).catch(() => {});
  }
  function schedule() {
    if (raf || failed || document.hidden || reducedMotion() || ![...entries.values()].some(entry => entry.visible)) return;
    raf = requestAnimationFrame(tick);
  }
  function visibility(records) {
    for (const record of records) {
      const entry = entries.get(record.target); if (!entry) continue;
      entry.visible = record.isIntersecting;
      // Reduced motion keeps one still frame instead of a running loop.
      if (entry.visible && reducedMotion()) enginePromise?.then(renderer => paint(renderer, entry, 2)).catch(() => {});
    }
    schedule();
  }
  globalThis.ZooDarkGiftMotes = Object.freeze({
    attach(target) {
      if (failed || !target || entries.has(target) || typeof requestAnimationFrame !== 'function') return;
      const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
      if (!context) return;
      canvas.className = 'dark-gift-motes'; canvas.width = width; canvas.height = height;
      canvas.setAttribute('aria-hidden', 'true'); canvas.hidden = true; target.append(canvas);
      entries.set(target, { canvas, context, seed: Math.floor(Math.random() * 1e6), visible: false, attached: false });
      observer ??= typeof IntersectionObserver === 'function' ? new IntersectionObserver(visibility) : null;
      if (observer) observer.observe(target); else entries.get(target).visible = true;
      engine().then(schedule).catch(() => {
        // WebGL2 or the native assets are unavailable: the cards stay static.
        failed = true; for (const entry of entries.values()) entry.canvas.remove(); entries.clear();
      });
    },
  });
  document.addEventListener('visibilitychange', schedule);
})();
