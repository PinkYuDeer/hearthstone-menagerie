// Shared by formal play, tutorials and isolated previews: loadout cross-fades,
// rows that slide to their new rank, and a chosen hero that flies into the
// seat's default portrait before its skills appear. Runs around each render
// (capture before, restore after); the morph renderer keeps rows mounted, so
// classes and decorative nodes added here survive later refreshes.
(() => {
  'use strict';
  const selector = '[data-roster-effects]';
  const rowSelector = 'li.formal-roster-player[data-player]';
  const contexts = new WeakMap(), slides = new WeakMap(), arrivals = new WeakMap();
  const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const offsetOf = row => row.getBoundingClientRect().top - (row.parentElement?.getBoundingClientRect().top ?? 0);

  function capture(root) {
    const players = new Map(), rows = new Map();
    for (const host of root.querySelectorAll(selector)) {
      const current = host.querySelector('.formal-roster-loadout-current');
      if (current) players.set(host.dataset.rosterEffects, { markup: current.innerHTML, node: current.cloneNode(true) });
    }
    for (const row of root.querySelectorAll(rowSelector)) rows.set(row.dataset.player, {
      offset: row.getBoundingClientRect ? offsetOf(row) : null,
      hero: row.querySelector('.formal-roster-avatar')?.dataset?.rosterHero || '' });
    return { context: contexts.get(root), players, rows };
  }

  function restore(root, previous, context) {
    contexts.set(root, context);
    if (!previous || previous.context !== context || reduced()) return;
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
    const rows = [...root.querySelectorAll(rowSelector)].filter(row => row.getBoundingClientRect && row.animate);
    slideRows(rows, previous.rows);
    for (const row of rows) {
      const avatar = row.querySelector('.formal-roster-avatar'), hero = avatar?.dataset?.rosterHero || '';
      const before = previous.rows.get(row.dataset.player);
      if (before && !before.hero && hero && !arrivals.has(row)) arrive(row, avatar, hero);
    }
  }

  // Rank changes: every row starts where it was drawn and slides to its new
  // place, so seats visibly swap. Offsets are list-relative (content above
  // the roster may grow); a row still sliding continues from where it is.
  function slideRows(rows, before) {
    for (const row of rows) slides.get(row)?.cancel();
    const moves = rows.map(row => {
      const old = before.get(row.dataset.player)?.offset;
      return [row, Number.isFinite(old) ? old - offsetOf(row) : 0];
    });
    for (const [row, delta] of moves) {
      if (Math.abs(delta) < 1) continue;
      // A climbing row passes over the rows it overtakes.
      const zIndex = delta > 0 ? 2 : 1;
      slides.set(row, row.animate([{ transform: `translateY(${delta}px)`, zIndex }, { transform: 'none', zIndex }],
        { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)' }));
    }
  }

  // Hero arrival. The seat keeps its default portrait (is-arriving) and hides
  // its skills while the chosen hero is presented: the open hero choice's
  // selected card once the game confirms it, otherwise (another player, or no
  // choice preview) a matching "已选择" card shown in the seat's stage. That
  // hero then flies into the portrait, embeds, and the skills fade in.
  const figureSelector = '.hero-selection-hero-render';
  function arrive(row, avatar, heroId) {
    const stage = row.querySelector('.formal-roster-stage');
    if (!stage || !avatar) return;
    const state = { row, avatar, stage, heroId, started: Date.now(), timers: new Set() };
    arrivals.set(row, state);
    avatar.classList.add('is-arriving'); stage.classList.add('is-hero-arriving');
    awaitChoice(state);
  }
  function later(state, ms, next) {
    const timer = setTimeout(() => {
      state.timers.delete(timer);
      if (!state.row.isConnected || !state.avatar.isConnected) finish(state); else next();
    }, ms);
    state.timers.add(timer);
  }
  const heroChoice = state => [...state.stage.querySelectorAll('.formal-roster-selection [data-selection-category="hero_selection"]')]
    .find(section => !section.closest('.is-leaving'));
  function awaitChoice(state) {
    const choice = heroChoice(state), card = choice?.querySelector('.hero-selection-card.is-selected');
    if (card) { state.fromChoice = true; return later(state, 900, () => fly(state, card.querySelector(figureSelector))); }
    if (!choice || Date.now() - state.started > 20_000) return present(state);
    later(state, 200, () => awaitChoice(state));
  }
  function present(state) {
    const document = state.row.ownerDocument;
    const face = globalThis.ZooCardVisuals?.cardFace?.(state.heroId);
    const figure = globalThis.ZooHeroSelectionPreview?.heroFigure?.(document, state.heroId, face?.imageId);
    if (!figure) return later(state, 300, () => embed(state));
    const element = (tag, className, text) => { const node = document.createElement(tag); node.className = className; if (text) node.textContent = text; return node; };
    const wrapper = element('div', 'hero-selection-preview is-roster formal-roster-arrival');
    const card = element('div', 'hero-selection-card is-selected'), summary = element('div', 'hero-selection-summary');
    wrapper.setAttribute('aria-hidden', 'true');
    summary.append(figure, element('strong', 'hero-selection-name', state.row.querySelector('.formal-roster-hero')?.textContent || face?.name || ''),
      element('span', 'hero-selection-selected', '已选择'));
    card.append(summary); wrapper.append(card); state.stage.append(wrapper);
    state.card = wrapper; state.stage.classList.add('has-arrival');
    later(state, 1400, () => fly(state, figure));
  }
  function fly(state, figure) {
    const from = figure?.getBoundingClientRect?.(), to = state.avatar.getBoundingClientRect();
    if (!from?.width || !to.width || !figure.animate) return embed(state);
    // The copy keeps the roster choice's styling outside the row.
    const ghost = state.row.ownerDocument.createElement('div');
    ghost.className = 'hero-selection-preview is-roster formal-roster-flight';
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
    ghost.append(figure.cloneNode(true));
    state.row.ownerDocument.body.append(ghost); state.ghost = ghost;
    figure.style.visibility = 'hidden';
    const dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const scale = to.height / from.height;
    const flight = ghost.animate([
      { transform: 'none' },
      { transform: `translate(${dx * .45}px, ${dy * .45 - 28}px) scale(${(1 + scale) / 2 * 1.08})`, offset: .5 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})` }
    ], { duration: 720, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'forwards' });
    flight.finished.then(() => embed(state, `translate(${dx}px, ${dy}px) scale(${scale})`), () => finish(state));
  }
  function embed(state, landed) {
    const { avatar, stage } = state;
    avatar.classList.replace('is-arriving', 'is-embedding');
    avatar.animate?.([{ transform: 'scale(1.1)', filter: 'brightness(1.7)' }, { transform: 'none', filter: 'none' }], { duration: 460, easing: 'cubic-bezier(.2,.8,.3,1)' });
    if (state.ghost) {
      const ghost = state.ghost; state.ghost = null;
      const fade = ghost.animate([{ opacity: 1, transform: landed }, { opacity: 0, transform: `${landed} scale(1.12)` }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
      fade.finished.then(() => ghost.remove(), () => ghost.remove());
    }
    later(state, 280, () => {
      avatar.classList.remove('is-embedding');
      stage.classList.remove('is-hero-arriving', 'has-arrival');
      if (state.card) {
        const card = state.card; state.card = null;
        const fade = card.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 280, easing: 'ease', fill: 'forwards' });
        fade.finished.then(() => card.remove(), () => card.remove());
      }
      if (!state.fromChoice) return finish(state);
      // The choice already showed its result: close it now and keep it closed
      // until the preview itself expires.
      stage.classList.add('has-arrived');
      settle(state, 0);
    });
  }
  function settle(state, attempt) {
    if (!heroChoice(state) || attempt > 30) { state.stage.classList.remove('has-arrived'); return finish(state); }
    later(state, 1000, () => settle(state, attempt + 1));
  }
  function finish(state) {
    for (const timer of state.timers) clearTimeout(timer);
    state.timers.clear();
    state.ghost?.remove(); state.card?.remove();
    state.avatar.classList.remove('is-arriving', 'is-embedding');
    state.stage.classList.remove('is-hero-arriving', 'has-arrival', 'has-arrived');
    if (arrivals.get(state.row) === state) arrivals.delete(state.row);
  }
  globalThis.ZooRosterEffectsMotion = Object.freeze({ capture, restore });
})();
