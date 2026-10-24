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
  const root = { hosts: [host('p1', 'old power'), host('p2', 'same power')], querySelectorAll() { return this.hosts; } };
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
  return { motion, root, refresh, animations, nodes, reduce: value => { reduced = value; } };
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
