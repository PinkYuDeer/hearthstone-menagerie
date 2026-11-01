import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/roster-effects-motion.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const dataKey = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

function clock() {
  let now = 0, sequence = 0;
  const jobs = new Map(), animations = [];
  const schedule = (callback, delay, interval = 0) => {
    const id = ++sequence; jobs.set(id, { callback, at: now + delay, interval }); return id;
  };
  return {
    animations, now: () => now,
    setTimeout: (callback, delay) => schedule(callback, delay),
    setInterval: (callback, delay) => schedule(callback, delay, delay),
    clearInterval: id => jobs.delete(id),
    animate(node, frames, options) {
      let resolve, reject;
      const finished = new Promise((yes, no) => { resolve = yes; reject = no; });
      const animation = { node, frames, options, finished, playState: 'running', cancelled: false,
        finish() { if (this.playState !== 'running') return; jobs.delete(timer); this.playState = 'finished'; resolve(); },
        cancel() { if (this.playState !== 'running') return; jobs.delete(timer); this.playState = 'idle'; this.cancelled = true; reject(new Error('cancelled')); } };
      const timer = schedule(() => animation.finish(), (options.delay || 0) + options.duration);
      animations.push(animation); return animation;
    },
    async advance(milliseconds) {
      const until = now + milliseconds;
      while (true) {
        const entry = [...jobs].filter(([, job]) => job.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!entry) break;
        const [id, job] = entry; now = job.at;
        if (job.interval) job.at += job.interval; else jobs.delete(id);
        job.callback(); await flush();
      }
      now = until; await flush();
    },
  };
}

// Model only DOM/animation semantics used by the production controller. Layout
// geometry is fixed; the browser replay separately verifies the CSS masking.
function harness({ reduced = false } = {}) {
  const time = clock();
  function simple(node, selector) {
    const tag = selector.match(/^[a-z]+/i)?.[0];
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    if ([...selector.matchAll(/\.([\w-]+)/g)].some(([, name]) => !node.classList.contains(name))) return false;
    return [...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) => {
      const actual = node.getAttribute(name); return actual !== null && (value === undefined || actual === value);
    });
  }
  function matches(node, selector) {
    return selector.split(',').some(part => {
      const parts = part.trim().split(/\s+/); let current = node;
      if (!simple(current, parts.pop())) return false;
      while (parts.length) {
        const wanted = parts.pop(); current = current.parentElement;
        while (current && !simple(current, wanted)) current = current.parentElement;
        if (!current) return false;
      }
      return true;
    });
  }
  class Node {
    constructor(tag, className = '') {
      this.tagName = tag.toUpperCase(); this.className = className;
      this.dataset = {}; this.style = {}; this.attributes = {}; this.children = [];
      this.parentElement = null; this.ownerDocument = document;
      this.rect = { left: 220, top: 100, width: 120, height: 180 };
    }
    get classList() {
      const values = () => new Set(this.className.split(/\s+/).filter(Boolean));
      return { contains: name => values().has(name),
        add: (...names) => { this.className = [...new Set([...values(), ...names])].join(' '); },
        remove: (...names) => { this.className = [...values()].filter(name => !names.includes(name)).join(' '); },
        replace: (before, after) => { if (!values().has(before)) return false; this.classList.remove(before); this.classList.add(after); return true; } };
    }
    get isConnected() { return this === document.body || !!this.parentElement?.isConnected; }
    get textContent() { return (this.text || '') + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this.text = value; }
    get outerHTML() { return JSON.stringify([this.tagName, this.className, this.textContent, this.dataset, this.attributes, this.children.map(child => child.outerHTML)]); }
    getAttribute(name) { return name.startsWith('data-') ? this.dataset[dataKey(name.slice(5))] ?? null : this.attributes[name] ?? null; }
    setAttribute(name, value) { if (name.startsWith('data-')) this.dataset[dataKey(name.slice(5))] = String(value); else this.attributes[name] = String(value); }
    append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
    replaceChildren(...nodes) { this.children.forEach(child => { child.parentElement = null; }); this.children = []; this.append(...nodes); }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    closest(selector) { for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node; return null; }
    cloneNode(deep) {
      const copy = new Node(this.tagName, this.className);
      Object.assign(copy.dataset, this.dataset); Object.assign(copy.style, this.style); Object.assign(copy.attributes, this.attributes);
      copy.rect = { ...this.rect }; copy.text = this.text;
      if (deep) copy.append(...this.children.map(child => child.cloneNode(true)));
      return copy;
    }
    getBoundingClientRect() { return { ...this.rect, right: this.rect.left + this.rect.width, bottom: this.rect.top + this.rect.height }; }
    animate(frames, options) { return time.animate(this, frames, options); }
    getAnimations() { return time.animations.filter(animation => animation.node === this && animation.playState === 'running'); }
  }
  const document = { createElement: tag => new Node(tag) };
  document.body = new Node('body');
  const root = new Node('main'); document.body.append(root);
  const avatar = hero => {
    const node = new Node('div', 'formal-roster-avatar');
    node.rect = { left: 30, top: 100, width: 68, height: 78 };
    if (hero) node.dataset.rosterHero = hero;
    return node;
  };
  let roster, rows;
  function mount(heroes = ['', '']) {
    roster = new Node('section', 'formal-roster'); roster.dataset.rosterRound = '1';
    const list = new Node('ol'); list.rect.top = 0;
    rows = heroes.map((hero, index) => {
      const row = new Node('li', 'formal-roster-player'); row.dataset.player = `p${index + 1}`; row.rect.top = 100 + index * 128;
      const stage = new Node('div', 'formal-roster-stage'); stage.append(new Node('div', 'formal-roster-selection'));
      row.append(avatar(hero), stage); return row;
    });
    list.append(...rows); roster.append(list); root.replaceChildren(roster);
  }
  mount();
  const context = { Date: { now: time.now }, document, matchMedia: () => ({ matches: reduced }),
    setTimeout: time.setTimeout, setInterval: time.setInterval, clearInterval: time.clearInterval,
    ZooCardVisuals: { cardFace: id => ({ name: id, imageId: id }) },
    ZooHeroSelectionPreview: { heroFigure: () => new Node('figure', 'hero-selection-hero-render') } };
  runInNewContext(source, context);
  const motion = context.ZooRosterEffectsMotion;
  const refresh = (mutate = () => {}, scope = 'room:1:playing') => {
    const previous = motion.capture(root); mutate(); motion.restore(root, previous, scope);
  };
  refresh();
  function hero(index, id, chosen = false) {
    const row = rows[index]; row.querySelector('.formal-roster-avatar').dataset.rosterHero = id;
    if (chosen) {
      const choice = new Node('section'); choice.dataset.selectionCategory = 'hero_selection';
      const card = new Node('div', 'hero-selection-card is-selected'), name = new Node('strong', 'hero-selection-name');
      name.textContent = id; card.append(new Node('figure', 'hero-selection-hero-render'), name); choice.append(card);
      row.querySelector('.formal-roster-selection').append(choice);
    }
  }
  function rebuild(index) {
    const row = rows[index], before = row.querySelector('.formal-roster-avatar'), after = avatar(before.dataset.rosterHero);
    row.children[row.children.indexOf(before)] = after; after.parentElement = row; before.parentElement = null;
    return { before, after };
  }
  function powers(index, names) {
    const row = rows[index];
    let current = row.querySelector('.formal-roster-loadout-current');
    if (!current) { current = new Node('div', 'formal-roster-loadout-current'); row.querySelector('.formal-roster-stage').append(current); }
    current.replaceChildren(...names.map(name => {
      const power = new Node('article', 'formal-roster-equipment is-power'), tip = new Node('p', 'formal-roster-tip');
      power.setAttribute('tabindex', '0'); power.textContent = name; tip.textContent = `${name}详情`; power.append(tip); return power;
    }));
  }
  return { root, time, refresh, hero, powers, rebuild, mount, flush,
    get roster() { return roster; }, get rows() { return rows; },
    reduce: value => { reduced = value; },
    ghosts: () => document.body.querySelectorAll('.formal-roster-flight'),
    flights: () => time.animations.filter(animation => animation.node.classList.contains('formal-roster-flight') && animation.options.duration === 720),
    landed: index => rows[index].querySelector('.formal-roster-avatar').classList.contains('is-landed'),
  };
}

async function startFlight(f) {
  f.refresh(() => { f.hero(0, 'HERO_A', true); f.hero(1, 'HERO_B'); });
  await f.time.advance(1200);
  assert.equal(f.ghosts().length, 2, 'each known hero has one flight');
}

test('hero arrivals wait through health and armor updates and reveal only after the flight lands', async () => {
  const f = harness();
  assert.equal(f.roster.classList.contains('is-hero-phase'), true, 'unknown heroes start the waiting phase');
  f.refresh(() => f.hero(0, 'HERO_A', true));
  assert.match(f.rows[0].querySelector('.formal-roster-arrival').textContent, /已选择/);
  for (const values of [{ health: 30, armor: 5 }, { health: 28, armor: 4 }]) {
    f.refresh(() => Object.assign(f.rows[0].querySelector('.formal-roster-avatar').dataset, values));
    await f.time.advance(1000);
    assert.equal(f.landed(0), false, 'health and armor do not reveal a waiting hero');
    assert.equal(f.roster.classList.contains('is-hero-phase'), true);
    assert.equal(f.ghosts().length, 0, 'other seats must finish before any flight');
  }
  f.refresh(() => f.hero(1, 'HERO_B'));
  await f.time.advance(1199); assert.equal(f.ghosts().length, 0, 'the last card retains its reading interval');
  await f.time.advance(1); assert.equal(f.ghosts().length, 2);
  await f.time.advance(719); assert.equal(f.landed(0), false); assert.equal(f.landed(1), false);
  await f.time.advance(1); assert.equal(f.landed(0), true); assert.equal(f.landed(1), true);
  await f.time.advance(760);
  assert.equal(f.roster.classList.contains('is-hero-phase'), false);
  assert.ok(f.rows.every(row => row.style.order === ''), 'the held seat order is released after landing');
  assert.equal(f.ghosts().length, 0);
});

test('companion and filled-in heroes both retain interactive observed skill details while waiting for other seats', () => {
  const f = harness();
  f.refresh(() => { f.hero(0, 'HERO_A', true); f.hero(1, 'HERO_B'); f.powers(0, ['技能A']); f.powers(1, ['技能B']); });
  for (const [index, name] of [[0, '技能A'], [1, '技能B']]) {
    const arrival = f.rows[index].querySelector('.formal-roster-arrival');
    assert.equal(arrival.getAttribute('inert'), null);
    assert.equal(arrival.getAttribute('aria-hidden'), null);
    const power = arrival.querySelector('.formal-roster-arrival-skills .is-power');
    assert.equal(power.getAttribute('tabindex'), '0');
    assert.equal(power.querySelector('.formal-roster-tip').textContent, `${name}详情`);
  }
  f.refresh(() => f.powers(1, ['新技能B', '额外技能']));
  const skills = f.rows[1].querySelector('.formal-roster-arrival-skills');
  assert.equal(skills.querySelectorAll('.is-power').length, 2);
  assert.match(skills.textContent, /新技能B.*额外技能/);
  f.refresh(() => f.powers(1, []));
  assert.equal(f.rows[1].querySelector('.formal-roster-arrival-skills'), null, 'an explicit removal does not keep a stale skill');
});

test('an avatar rebuilt in flight receives the landing, and a later rebuild retains it', async () => {
  const f = harness(); await startFlight(f); await f.time.advance(300);
  let inFlight;
  f.refresh(() => { inFlight = f.rebuild(0); });
  assert.equal(f.landed(0), false);
  await f.time.advance(420);
  assert.equal(inFlight.before.classList.contains('is-landed'), false, 'the detached avatar is never revealed');
  assert.equal(inFlight.after.classList.contains('is-landed'), true, 'landing resolves the current avatar');
  assert.equal(f.roster.classList.contains('is-hero-phase'), true, 'other post-flight presentation is still active');
  f.refresh(() => f.rebuild(0));
  assert.equal(f.landed(0), true, 'persistent seat state restores the rebuilt avatar before the phase ends');
  assert.equal(f.flights().length, 2, 'a stats refresh never replays the flights');
  await f.time.advance(760); assert.equal(f.ghosts().length, 0);
});

test('switching to reduced motion cancels active ghosts and prevents delayed landing callbacks', async () => {
  const f = harness(); await startFlight(f); await f.time.advance(100);
  const flights = f.flights();
  f.reduce(true); f.refresh(); await f.flush();
  assert.ok(flights.every(flight => flight.cancelled));
  assert.equal(f.ghosts().length, 0);
  assert.equal(f.roster.classList.contains('is-hero-phase'), false, 'reduced motion displays the authoritative heroes directly');
  await f.time.advance(2000);
  assert.equal(f.landed(0), false); assert.equal(f.landed(1), false, 'cancelled promises cannot reveal stale avatars');
  f.reduce(false); f.refresh();
  assert.equal(f.ghosts().length, 0); assert.equal(f.flights().length, 2, 'returning to normal motion does not replay completed selection');
});

test('a scope switch discards old flights even when their completion callback is already queued', async () => {
  const f = harness(); await startFlight(f);
  const flights = f.flights(); flights[0].finish();
  f.refresh(() => f.mount(['NEW_HERO', '']), 'another-room:1:playing');
  await f.flush();
  assert.equal(f.ghosts().length, 0, 'the previous scope loses every decorative ghost');
  assert.equal(flights[1].cancelled, true);
  assert.equal(f.roster.classList.contains('is-hero-phase'), true, 'the new partially known roster owns a fresh phase');
  assert.equal(f.landed(0), false, 'old completion cannot land onto a same-ID seat in another scope');
  f.refresh(() => f.hero(1, 'NEW_OPPONENT'), 'another-room:1:playing');
  await f.time.advance(1200); assert.equal(f.ghosts().length, 2, 'old completed state cannot suppress the next scope');
  await f.time.advance(720); assert.equal(f.landed(0), true); assert.equal(f.landed(1), true);
});

test('initial reduced motion never starts a hero waiting phase or allocates flights', async () => {
  const f = harness({ reduced: true });
  f.refresh(() => f.hero(0, 'HERO_A', true));
  await f.time.advance(3000);
  assert.equal(f.roster.classList.contains('is-hero-phase'), false);
  assert.equal(f.ghosts().length, 0); assert.equal(f.time.animations.length, 0);
});
