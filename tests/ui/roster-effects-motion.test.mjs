import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/roster-effects-motion.js', import.meta.url), 'utf8');
function fixture() {
  let reduced = false;
  const animations = [], nodes = [];
  class Content {
    constructor(markup) { this.innerHTML = markup; this.attributes = {}; }
    cloneNode() { const copy = new Content(this.innerHTML); nodes.push(copy); return copy; }
    setAttribute(key, value) { this.attributes[key] = value; }
    remove() { this.removed = true; }
    animate(frames, options) {
      let finish, cancel;
      const finished = new Promise((resolve, reject) => { finish = resolve; cancel = reject; });
      const animation = { node: this, frames, options, finished, finish, cancel };
      animations.push(animation); return animation;
    }
  }
  const host = (id, markup) => ({ dataset: { rosterEffects: id }, current: new Content(markup), outgoing: [],
    querySelector() { return this.current; }, append(node) { this.outgoing.push(node); } });
  const list = { top: 100, getBoundingClientRect() { return { top: this.top }; } };
  const row = (id, top) => ({ dataset: { player: id }, parentElement: list, top, getBoundingClientRect() { return { top: this.top }; },
    querySelector: () => null, animate: Content.prototype.animate });
  const root = { hosts: [host('p1', 'old power'), host('p2', 'same power')], rows: [],
    querySelectorAll(query) { return query === '[data-roster-effects]' ? this.hosts : this.rows; } };
  const context = { matchMedia: () => ({ matches: reduced }) };
  runInNewContext(source, context);
  const motion = context.ZooRosterEffectsMotion;
  const refresh = (markup, scope = 'room:1:playing') => {
    const old = motion.capture(root);
    root.hosts = [host('p1', markup), host('p2', 'same power')];
    motion.restore(root, old, scope);
  };
  // First mount registers the scope without replaying old content.
  motion.restore(root, motion.capture(root), 'room:1:playing');
  return { motion, root, row, list, refresh, animations, nodes, reduce: value => { reduced = value; } };
}

test('only a changed player effects section crossfades; ordinary refreshes do not flash', async () => {
  const f = fixture();
  f.refresh('old power'); assert.equal(f.animations.length, 0);
  f.refresh('new power'); assert.equal(f.animations.length, 2);
  const [outgoing, incoming] = f.animations;
  assert.equal(outgoing.node.innerHTML, 'old power');
  assert.equal(incoming.node.innerHTML, 'new power');
  assert.deepEqual(Array.from(outgoing.frames, frame => frame.opacity), [1, 0]);
  assert.deepEqual(Array.from(incoming.frames, frame => frame.opacity), [0, 1]);
  assert.equal(outgoing.node.attributes['aria-hidden'], 'true');
  assert.equal(outgoing.node.attributes.inert, '');
  assert.equal(f.root.hosts[1].outgoing.length, 0, 'another player cannot receive the outgoing content');
  outgoing.finish(); await Promise.resolve();
  assert.equal(outgoing.node.removed, true);
  f.refresh('new power'); assert.equal(f.animations.length, 2);
});

test('new rooms, new games, changed perspectives and reduced motion never replay prior effects', () => {
  for (const scope of ['another-room:1:playing', 'room:2:playing', 'room:1:playing:player2']) {
    const f = fixture(); f.refresh('new power', scope); assert.equal(f.animations.length, 0);
  }
  const f = fixture(); f.reduce(true); f.refresh('new power'); assert.equal(f.animations.length, 0);
  f.reduce(false); f.refresh('new power'); assert.equal(f.animations.length, 0);
});

test('cancelled outgoing animations release their decorative copy', async () => {
  const f = fixture(); f.refresh('new power');
  f.animations[0].cancel(new Error('element replaced')); await Promise.resolve();
  assert.equal(f.animations[0].node.removed, true);
});

test('rank changes slide each row from its previous place instead of jumping', () => {
  const f = fixture();
  f.root.rows = [f.row('p1', 100), f.row('p2', 228)];
  f.refresh('old power');
  const old = f.motion.capture(f.root);
  // p2 overtakes p1; content above the roster moved everything down by 40px.
  f.list.top = 140;
  f.root.rows = [Object.assign(f.root.rows[1], { top: 140 }), Object.assign(f.root.rows[0], { top: 268 })];
  f.motion.restore(f.root, old, 'room:1:playing');
  const slides = f.animations.filter(animation => animation.node.dataset?.player);
  assert.deepEqual(slides.map(animation => [animation.node.dataset.player, animation.frames[0].transform, animation.frames[0].zIndex]),
    [['p2', 'translateY(128px)', 2], ['p1', 'translateY(-128px)', 1]]);
});

test('a tier up, a triple and a growing win streak pop speech bubbles one after another beside the hero', () => {
  const timers = [], appended = [];
  const document = { createElement: tag => ({ tag, className: '', attributes: {}, children: [],
    setAttribute(key, value) { this.attributes[key] = value; }, append(...nodes) { this.children.push(...nodes); },
    remove() { this.removed = true; } }) };
  const slot = { isConnected: true, ownerDocument: document, append(node) { appended.push(node); } };
  const row = { dataset: { player: 'p1', rosterTier: '2', rosterTriples: '', rosterStreak: '1' }, parentElement: null,
    getBoundingClientRect: () => ({ top: 0, left: 0 }), querySelector: query => query === '.formal-roster-hero-slot' ? slot : null };
  const root = { rows: [row], querySelectorAll(query) { return query === '[data-roster-effects]' ? [] : this.rows; } };
  const context = { matchMedia: () => ({ matches: false }), setTimeout: (callback, delay) => timers.push({ callback, delay }) };
  runInNewContext(source, context);
  const motion = context.ZooRosterEffectsMotion;
  motion.restore(root, motion.capture(root), 'room:1:playing');
  const refresh = values => { const old = motion.capture(root); Object.assign(row.dataset, values); motion.restore(root, old, 'room:1:playing'); };
  refresh({});
  assert.equal(appended.length, 0, 'an unchanged seat stays quiet');
  refresh({ rosterTier: '3', rosterTriples: '1', rosterStreak: '2' });
  assert.equal(appended.length, 1, 'bubbles queue instead of overlapping');
  assert.equal(appended[0].className, 'formal-roster-bubble is-tier');
  assert.equal(appended[0].children[0].src, '/assets/battlegrounds/native-tier-3.png');
  timers.shift().callback();
  assert.equal(appended[0].removed, true);
  assert.equal(appended[1].className, 'formal-roster-bubble is-triple');
  timers.shift().callback();
  assert.equal(appended[2].className, 'formal-roster-bubble is-streak');
  assert.equal(appended[2].children[1].textContent, '2');
  timers.shift().callback();
  refresh({ rosterStreak: '0' }); refresh({ rosterStreak: '1' });
  assert.equal(appended.length, 3, 'a reset or a single win is not a streak bubble');
  refresh({ rosterTier: '3' });
  motion.restore(root, motion.capture(root), 'room:2:playing');
  assert.equal(appended.length, 3, 'a new game never replays the previous counters');
});
