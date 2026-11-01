// Shared by formal play, tutorials and isolated previews: loadout cross-fades,
// rows that slide to their new place, and the hero-selection phase (chosen
// heroes wait as "已选择" cards, fly into every seat together, then the rows
// re-sort). Runs around each render (capture before, restore after); the morph
// renderer keeps rows mounted, so classes and decorative nodes added here
// survive later refreshes.
(() => {
  'use strict';
  const selector = '[data-roster-effects]';
  const rowSelector = 'li.formal-roster-player[data-player]';
  const contexts = new WeakMap(), slides = new WeakMap(), phases = new WeakMap();
  const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const top = element => element.getBoundingClientRect().top;
  const offsetOf = row => top(row) - (row.parentElement ? top(row.parentElement) : 0);
  const avatarX = row => {
    const avatar = row.querySelector('.formal-roster-avatar');
    return avatar?.getBoundingClientRect ? avatar.getBoundingClientRect().left - row.getBoundingClientRect().left : null;
  };

  function capture(root) {
    const players = new Map(), rows = new Map();
    for (const host of root.querySelectorAll(selector)) {
      const current = host.querySelector('.formal-roster-loadout-current');
      if (current) players.set(host.dataset.rosterEffects, { markup: current.innerHTML, node: current.cloneNode(true) });
    }
    for (const row of root.querySelectorAll(rowSelector)) if (row.getBoundingClientRect)
      rows.set(row.dataset.player, { offset: offsetOf(row), x: avatarX(row), counters: countersOf(row) });
    return { context: contexts.get(root), players, rows };
  }

  function restore(root, previous, context) {
    contexts.set(root, context);
    const same = !!previous && previous.context === context;
    if (!same) { endPhase(root, false); phases.delete(root); }
    if (reduced()) { endPhase(root, false); return; }
    // The phase keeps rows in their order until the heroes are in place.
    const phase = syncPhase(root);
    if (!same) return;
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
    slideRows([...root.querySelectorAll(rowSelector)], previous.rows);
    if (!phase?.active) for (const row of root.querySelectorAll(rowSelector)) announce(row, previous.rows.get(row.dataset.player)?.counters);
    phase?.tick();
  }

  // Tier up, triple and a growing win streak (two or more) pop the client's
  // speech bubble beside the hero, one after another.
  const count = value => value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const countersOf = row => row.dataset ? { tier: count(row.dataset.rosterTier), triples: count(row.dataset.rosterTriples),
    streak: count(row.dataset.rosterStreak) } : null;
  const bubbleQueues = new WeakMap();
  function announce(row, before) {
    const now = countersOf(row), slot = row.querySelector('.formal-roster-hero-slot');
    if (!before || !now || !slot?.append || !slot.ownerDocument) return;
    const items = [];
    if (before.tier !== null && now.tier > before.tier) items.push(['tier', `/assets/battlegrounds/native-tier-${now.tier}.png`, '', `升至酒馆 ${now.tier} 级`]);
    if (now.triples > (before.triples ?? 0)) items.push(['triple', '/assets/battlegrounds/roster-record-triple.webp', '', `第 ${now.triples} 次三连`]);
    if (now.streak >= 2 && now.streak > (before.streak ?? 0)) items.push(['streak', '/assets/battlegrounds/roster-record-flame.webp', String(now.streak), `${now.streak} 连胜`]);
    if (!items.length) return;
    const queue = bubbleQueues.get(slot) ?? { items: [], showing: false };
    bubbleQueues.set(slot, queue);
    queue.items.push(...items);
    if (!queue.showing) showNext(slot, queue);
  }
  function showNext(slot, queue) {
    const item = queue.items.shift();
    if (!item || !slot.isConnected) { queue.showing = false; queue.items.length = 0; return; }
    queue.showing = true;
    const [kind, image, value, label] = item, document = slot.ownerDocument;
    const bubble = document.createElement('span');
    bubble.className = `formal-roster-bubble is-${kind}`;
    bubble.setAttribute('role', 'status'); bubble.setAttribute('aria-label', label);
    const icon = document.createElement('img');
    icon.src = image; icon.alt = ''; icon.decoding = 'async';
    bubble.append(icon);
    if (value) { const number = document.createElement('b'); number.textContent = value; bubble.append(number); }
    slot.append(bubble);
    setTimeout(() => { bubble.remove(); showNext(slot, queue); }, 2450);
  }

  // Rank changes: every row starts where it was drawn and slides to its new
  // place, so seats visibly swap. Offsets are list-relative (content above
  // the roster may grow); a row still sliding continues from where it is.
  // When the rank column appears, portraits and stages slide sideways too.
  function slideRows(rows, before) {
    rows = rows.filter(row => row.getBoundingClientRect && row.animate);
    for (const row of rows) for (const animation of slides.get(row) || []) animation.cancel();
    const moves = rows.map(row => {
      const old = before.get(row.dataset.player);
      return [row, Number.isFinite(old?.offset) ? old.offset - offsetOf(row) : 0,
        Number.isFinite(old?.x) && Number.isFinite(avatarX(row)) ? old.x - avatarX(row) : 0];
    });
    for (const [row, dy, dx] of moves) {
      const running = [];
      if (Math.abs(dy) >= 1) {
        // A climbing row passes over the rows it overtakes.
        const zIndex = dy > 0 ? 2 : 1;
        running.push(row.animate([{ transform: `translateY(${dy}px)`, zIndex }, { transform: 'none', zIndex }],
          { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)' }));
      }
      if (Math.abs(dx) >= 1) for (const part of row.querySelectorAll('.formal-roster-avatar,.formal-roster-stage'))
        running.push(part.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.2,1)' }));
      slides.set(row, running);
    }
  }

  // Hero-selection phase. From entering the game until every seat's hero is
  // known: seats keep the default portrait and hide their skills; the rows
  // keep their order. A seat whose choice the companion shows hands its
  // confirmed card ("已选择", skills to its right) over to the roster; any
  // other seat shows the same card and its observed skills once its hero is known.
  // When all seats have one, every hero flies into its portrait together,
  // the skills appear, and only then do the rows re-sort.
  const figureSelector = '.hero-selection-hero-render';
  const HOLD_MS = 1200, PICK_WAIT_MS = 20_000, PHASE_MS = 150_000;
  const rosterOf = root => root.querySelector?.('section.formal-roster') || null;
  const heroOf = row => row.querySelector('.formal-roster-avatar')?.dataset?.rosterHero || '';
  const heroChoice = row => [...row.querySelectorAll('.formal-roster-selection [data-selection-category="hero_selection"]')]
    .find(section => !section.closest('.is-leaving'));
  const roundOf = roster => Number(roster?.dataset?.rosterRound) || 0;

  function syncPhase(root) {
    const roster = rosterOf(root);
    let phase = phases.get(root);
    if (!roster || roster.classList.contains('is-members')) { endPhase(root, false); if (phase) phase.completed = false; return null; }
    const rows = [...roster.querySelectorAll(rowSelector)];
    if (phase?.active) { if (phase.roster !== roster) phase.roster.classList.remove('is-hero-phase'); phase.roster = roster; roster.classList.add('is-hero-phase'); phase.hold(rows); return phase; }
    const missing = rows.some(row => !heroOf(row));
    // A finished phase stays finished until the seats lose their heroes again (a new game).
    if (phase?.completed) { if (rows.every(row => !heroOf(row))) phase.completed = false; else return null; }
    if (!missing || roundOf(roster) >= 2 || !rows.length) return null;
    phase = startPhase(root, roster, rows);
    phases.set(root, phase);
    return phase;
  }

  function startPhase(root, roster, rows) {
    const phase = { root, roster, active: true, completed: false, started: Date.now(), order: rows.map(row => row.dataset.player),
      seats: new Map(), flights: new Set(), timer: null, flying: false };
    roster.classList.add('is-hero-phase');
    // The held order is visual (flex order); the DOM keeps the renderer's order.
    phase.hold = current => {
      for (const row of current) if (!phase.order.includes(row.dataset.player)) phase.order.push(row.dataset.player);
      for (const row of current) {
        row.style.order = String(phase.order.indexOf(row.dataset.player));
        const avatar = row.querySelector('.formal-roster-avatar');
        if (phase.seats.get(row.dataset.player)?.landed) avatar?.classList.add('is-landed');
        else avatar?.classList.remove('is-landed');
      }
    };
    phase.tick = () => tickPhase(phase);
    phase.hold(rows);
    phase.timer = setInterval(phase.tick, 200);
    phase.tick();
    return phase;
  }

  function tickPhase(phase) {
    const { roster } = phase;
    if (!phase.active) return;
    if (!roster.isConnected) { endPhase(phase.root, false); return; }
    if (phase.flying) return;
    const rows = [...roster.querySelectorAll(rowSelector)];
    const now = Date.now();
    for (const row of rows) {
      const id = row.dataset.player, hero = heroOf(row);
      const seat = phase.seats.get(id) || {};
      phase.seats.set(id, seat);
      if (hero) seat.heroAt ??= now;
      if (seat.card && !seat.card.isConnected) seat.card = null;
      const choice = heroChoice(row), picked = choice?.querySelector('.hero-selection-card.is-selected');
      if (!seat.card) {
        if (picked) {
          // Let the choice finish sliding its card to the first slot.
          if (picked.getAnimations?.().some(animation => animation.playState === 'running')) continue;
          seat.card = arrivalCard(row, picked.querySelector(figureSelector)?.cloneNode(true), picked.querySelector('.hero-selection-name')?.textContent, true);
          seat.fromChoice = true; seat.shownAt = now;
        } else if (hero && (!choice || now - seat.heroAt > PICK_WAIT_MS)) {
          const face = globalThis.ZooCardVisuals?.cardFace?.(hero);
          seat.card = arrivalCard(row, globalThis.ZooHeroSelectionPreview?.heroFigure?.(row.ownerDocument, hero, face?.imageId),
            row.querySelector('.formal-roster-hero')?.textContent || face?.name, false);
          seat.shownAt = now;
        }
      }
      if (seat.card) syncSkills(row, seat.card);
    }
    const ready = rows.length && rows.every(row => heroOf(row) && phase.seats.get(row.dataset.player)?.card);
    const lastShown = Math.max(0, ...[...phase.seats.values()].map(seat => seat.shownAt || 0));
    const expired = roundOf(roster) >= 2 || now - phase.started > PHASE_MS;
    if (ready && now - lastShown >= HOLD_MS || expired) flyAll(phase, rows);
  }

  function arrivalCard(row, figure, name, handover) {
    const stage = row.querySelector('.formal-roster-stage');
    if (!stage) return null;
    const document = row.ownerDocument;
    const element = (tag, className, text) => { const node = document.createElement(tag); node.className = className; if (text) node.textContent = text; return node; };
    // The same structure as the roster choice, so a handed-over card stays put.
    const wrapper = element('div', `hero-selection-preview is-roster formal-roster-arrival${handover ? ' is-handover' : ''}`);
    const owner = element('section', 'hero-selection-owner'), grid = element('div', 'hero-selection-grid');
    const card = element('div', 'hero-selection-card is-selected'), summary = element('div', 'hero-selection-summary');
    // The hero is decorative, but the observed skill chips remain focusable
    // and expose their normal hover/focus details during hero selection.
    if (figure) { figure.style.visibility = ''; summary.append(figure); }
    summary.append(element('strong', 'hero-selection-name', name || ''), element('span', 'hero-selection-selected', '已选择'));
    card.append(summary); grid.append(card);
    owner.append(element('h3', '', '英雄已选择 · 等待其他选手'), grid); wrapper.append(owner);
    stage.append(wrapper); stage.classList.add('has-arrival');
    return wrapper;
  }

  // Both handed-over and filled-in heroes use the seat's observed power chips.
  function syncSkills(row, card) {
    const powers = [...row.querySelectorAll('.formal-roster-loadout-current .formal-roster-equipment.is-power')];
    const markup = powers.map(power => power.outerHTML).join('');
    if (card.dataset.skills === markup) return;
    card.dataset.skills = markup;
    let skills = card.querySelector('.formal-roster-arrival-skills');
    if (!markup) { skills?.remove(); return; }
    if (!skills) {
      skills = row.ownerDocument.createElement('div'); skills.className = 'formal-roster-arrival-skills';
      card.querySelector('.hero-selection-grid')?.append(skills);
      skills.animate?.([{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
    }
    skills.replaceChildren(...powers.map(power => power.cloneNode(true)));
  }

  function flyAll(phase, rows) {
    phase.flying = true;
    const landings = rows.map(row => {
      const seat = phase.seats.get(row.dataset.player), avatar = row.querySelector('.formal-roster-avatar');
      const figure = seat?.card?.querySelector(figureSelector);
      if (!seat?.card || !avatar || !heroOf(row)) return Promise.resolve();
      return fly(figure, avatar, phase).then(() => {
        if (!phase.active) return;
        // Resolve the live seat after landing: a refresh may replace its avatar
        // while the decorative card is in flight.
        const current = [...phase.roster.querySelectorAll(rowSelector)].find(current => current.dataset.player === row.dataset.player);
        const target = current?.querySelector('.formal-roster-avatar');
        if (target && heroOf(current)) { seat.landed = true; embed(target); }
      });
    });
    Promise.all(landings).then(() => setTimeout(() => {
      if (!phase.active) return;
      for (const row of phase.roster.querySelectorAll(rowSelector)) {
        const seat = phase.seats.get(row.dataset.player), stage = row.querySelector('.formal-roster-stage');
        if (seat?.card) {
          const card = seat.card; seat.card = null;
          const fade = card.animate?.([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 280, easing: 'ease', fill: 'forwards' });
          if (fade) fade.finished.then(() => card.remove(), () => card.remove()); else card.remove();
        }
        stage?.classList.remove('has-arrival');
        // A choice still presenting its result stays closed.
        if (heroChoice(row)) stage?.classList.add('has-arrived');
      }
      phase.roster.classList.remove('is-hero-phase');
      // Skills fade in with the seat info; then the rows take their sorted places.
      setTimeout(() => { if (phase.active) endPhase(phase.root, true); }, 480);
    }, 280));
  }

  function fly(figure, avatar, phase) {
    const from = figure?.getBoundingClientRect?.(), to = avatar.getBoundingClientRect();
    if (!from?.width || !to.width || !figure.animate) return Promise.resolve();
    // The copy keeps the roster choice's styling outside the row.
    const document = avatar.ownerDocument, ghost = document.createElement('div');
    ghost.className = 'hero-selection-preview is-roster formal-roster-flight';
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
    ghost.append(figure.cloneNode(true));
    document.body.append(ghost);
    figure.style.visibility = 'hidden';
    const dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const scale = to.height / from.height, landed = `translate(${dx}px, ${dy}px) scale(${scale})`;
    const flight = ghost.animate([
      { transform: 'none' },
      { transform: `translate(${dx * .45}px, ${dy * .45 - 28}px) scale(${(1 + scale) / 2 * 1.08})`, offset: .5 },
      { transform: landed }
    ], { duration: 720, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'forwards' });
    const running = { ghost, animation: flight };
    phase.flights.add(running);
    const remove = () => { ghost.remove(); phase.flights.delete(running); };
    const settle = () => {
      if (!phase.active) { remove(); return; }
      const fade = ghost.animate([{ opacity: 1, transform: landed }, { opacity: 0, transform: `${landed} scale(1.12)` }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
      running.animation = fade;
      fade.finished.then(remove, remove);
    };
    return flight.finished.then(settle, remove);
  }

  function embed(avatar) {
    avatar.classList.add('is-landed', 'is-embedding');
    avatar.animate?.([{ transform: 'scale(1.1)', filter: 'brightness(1.7)' }, { transform: 'none', filter: 'none' }], { duration: 460, easing: 'cubic-bezier(.2,.8,.3,1)' });
    setTimeout(() => avatar.classList.remove('is-embedding'), 300);
  }

  function endPhase(root, animate) {
    const phase = phases.get(root);
    if (!phase?.active) return;
    phase.active = false; phase.completed = true;
    clearInterval(phase.timer);
    for (const { ghost, animation } of phase.flights) { animation.cancel(); ghost.remove(); }
    phase.flights.clear();
    const roster = phase.roster;
    roster.classList.remove('is-hero-phase');
    const rows = [...roster.querySelectorAll(rowSelector)];
    for (const row of rows) {
      row.querySelector('.formal-roster-avatar')?.classList.remove('is-landed', 'is-embedding');
      const seat = phase.seats.get(row.dataset.player);
      seat?.card?.remove();
      row.querySelector('.formal-roster-stage')?.classList.remove('has-arrival');
    }
    // Rows move from their held order to the current sorted order.
    const before = new Map(rows.filter(row => row.getBoundingClientRect).map(row => [row.dataset.player, { offset: offsetOf(row) }]));
    for (const row of rows) row.style.order = '';
    if (animate && roster.isConnected) slideRows(rows, before);
    watchArrived(roster);
  }

  // Closed hero choices reopen the seat info until the choice expires.
  function watchArrived(roster, attempt = 0) {
    const open = [...roster.querySelectorAll('.formal-roster-stage.has-arrived')];
    for (const stage of open) if (!heroChoice(stage.closest(rowSelector) || stage)) stage.classList.remove('has-arrived');
    if (open.length && attempt < 30 && roster.isConnected) setTimeout(() => watchArrived(roster, attempt + 1), 1000);
  }

  globalThis.ZooRosterEffectsMotion = Object.freeze({ capture, restore });
})();
