// Shared by formal play, tutorials and isolated previews. No polling or timers.
(() => {
  'use strict';
  const selector = '[data-roster-effects]';
  const contexts = new WeakMap();
  function capture(root) {
    const players = new Map();
    for (const host of root.querySelectorAll(selector)) {
      const current = host.querySelector('.formal-roster-loadout-current');
      if (current) players.set(host.dataset.rosterEffects, { markup: current.innerHTML, node: current.cloneNode(true) });
    }
    return { context: contexts.get(root), players };
  }
  function restore(root, previous, context) {
    contexts.set(root, context);
    if (!previous || previous.context !== context || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const host of root.querySelectorAll(selector)) {
      const current = host.querySelector('.formal-roster-loadout-current');
      const old = previous.players.get(host.dataset.rosterEffects);
      if (!current?.animate || !old || old.markup === current.innerHTML) continue;
      // Outgoing content is decorative; it must never duplicate accessible text
      // or cover the elimination controls while the authoritative copy changes.
      const outgoing = old.node;
      outgoing.className = 'formal-roster-loadout-previous';
      outgoing.setAttribute('aria-hidden', 'true');
      outgoing.setAttribute('inert', '');
      host.append(outgoing);
      const fade = outgoing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' });
      fade.finished.then(() => outgoing.remove(), () => outgoing.remove());
      current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 60, easing: 'ease-in-out', fill: 'backwards' });
    }
  }
  globalThis.ZooRosterEffectsMotion = Object.freeze({ capture, restore });
})();
