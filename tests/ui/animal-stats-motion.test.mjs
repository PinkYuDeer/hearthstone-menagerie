import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/animal-stats-motion.js', import.meta.url), 'utf8');
function fixture({ reduced = false, framesAvailable = true } = {}) {
  let time = 0, nextFrame = 0, html = '';
  const frames = new Map(), attributes = new Map();
  const templates = {
    first: [
      { value: 12, format: 'integer', text: '12' },
      { value: -3.5, format: 'signed', text: '−3.5' },
      { value: 1.25, format: 'positive', text: '+1.25' },
      { value: -1.25, format: 'negative', text: '−1.25' },
      { width: 25 }, { height: 50 },
    ],
    second: [
      { value: 100, format: 'integer', text: '100' },
      { value: -2.5, format: 'number', text: '-2.5' },
      { value: 0.57, format: 'number', text: '0.57' },
      { value: 3.25, format: 'signed', text: '+3.25' },
      { width: 66.67 }, { height: 100 },
    ],
    empty: [{ text: '—' }, { width: 0 }, { height: 0 }],
  };
  const makeNodes = name => templates[name].map(item => ({
    dataset: {
      ...(item.value === undefined ? {} : { statValue: String(item.value), statFormat: item.format }),
      ...(item.width === undefined ? {} : { statWidth: String(item.width) }),
      ...(item.height === undefined ? {} : { statHeight: String(item.height) }),
    },
    style: { ...(item.width === undefined ? {} : { width: item.width + '%' }), ...(item.height === undefined ? {} : { height: item.height + '%' }) },
    textContent: item.text ?? '',
  }));
  const container = {
    nodes: [],
    set innerHTML(value) { html = value; this.nodes = makeNodes(value); },
    get innerHTML() { return html; },
    setAttribute(name, value) { attributes.set(name, value); },
    querySelectorAll(selector) {
      return this.nodes.filter(node => selector === '[data-stat-value]' ? node.dataset.statValue !== undefined
        : node.dataset.statWidth !== undefined || node.dataset.statHeight !== undefined);
    },
  };
  const preference = { matches: reduced };
  const window = {};
  const context = { window, performance: { now: () => time }, matchMedia: () => preference };
  if (framesAvailable) Object.assign(context, {
    requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  runInNewContext(source, context);
  const motion = window.ZooAnimalStatsMotion.create(container);
  const advance = timestamp => {
    time = timestamp;
    const queued = [...frames.values()];
    frames.clear();
    queued.forEach(callback => callback(timestamp));
  };
  const numbers = () => container.querySelectorAll('[data-stat-value]').map(node => node.textContent);
  const bars = () => container.querySelectorAll('[data-stat-width],[data-stat-height]').map(node => parseFloat(node.style.width ?? node.style.height));
  return { motion, container, frames, advance, numbers, bars, attributes, preference };
}

test('initial statistics render immediately with their exact values', () => {
  const f = fixture();
  f.motion.render('first');
  assert.deepEqual(f.numbers(), ['12', '−3.5', '+1.25', '−1.25']);
  assert.deepEqual(f.bars(), [25, 50]);
  assert.equal(f.frames.size, 0);
  assert.equal(f.attributes.get('aria-busy'), 'false');
});

test('switching returns every numeric value and bar to zero before reaching the new values within one second', () => {
  const f = fixture();
  f.motion.render('first');
  f.motion.render('second', { animate: true });
  assert.equal(f.attributes.get('aria-busy'), 'true');
  f.advance(60);
  assert.ok(Number(f.numbers()[0]) > 0 && Number(f.numbers()[0]) < 12);
  assert.ok(f.bars()[0] > 0 && f.bars()[0] < 25);
  f.advance(119);
  assert.deepEqual(f.numbers(), ['0', '0', '+0', '−0']);
  f.advance(120);
  assert.equal(f.container.innerHTML, 'second');
  assert.deepEqual(f.numbers(), ['0', '0', '0', '0']);
  assert.deepEqual(f.bars(), [0, 0]);
  f.advance(170);
  assert.deepEqual(f.numbers(), ['0', '0', '0', '0']);
  f.advance(500);
  assert.ok(Number(f.numbers()[0]) > 0 && Number(f.numbers()[0]) < 100);
  assert.ok(f.bars()[1] > 0 && f.bars()[1] < 100);
  f.advance(900);
  assert.deepEqual(f.numbers(), ['100', '-2.5', '0.57', '+3.25']);
  assert.deepEqual(f.bars(), [66.67, 100]);
  assert.equal(f.attributes.get('aria-busy'), 'false');
  assert.equal(f.frames.size, 0);
});

test('rapid switches shrink from the current display and stale frames cannot overwrite the latest version', () => {
  const f = fixture();
  f.motion.render('first');
  f.motion.render('second', { animate: true });
  f.advance(500);
  const displayed = f.numbers()[0], bar = f.bars()[1];
  const stale = [...f.frames.values()][0];
  f.motion.render('empty', { animate: true });
  f.motion.render('first', { animate: true });
  assert.equal(f.frames.size, 1);
  stale(2000);
  assert.equal(f.container.innerHTML, 'second');
  assert.equal(f.numbers()[0], displayed);
  assert.equal(f.bars()[1], bar);
  f.advance(560);
  assert.ok(Number(f.numbers()[0]) < Number(displayed));
  f.advance(620);
  assert.equal(f.container.innerHTML, 'first');
  assert.deepEqual(f.numbers(), ['0', '0', '+0', '−0']);
  assert.deepEqual(f.bars(), [0, 0]);
  f.advance(1400);
  assert.deepEqual(f.numbers(), ['12', '−3.5', '+1.25', '−1.25']);
  assert.deepEqual(f.bars(), [25, 50]);
});

test('missing data stays a dash and populated data can animate again after an empty version', () => {
  const f = fixture();
  f.motion.render('first');
  f.motion.render('empty', { animate: true });
  f.advance(120);
  assert.equal(f.container.nodes[0].textContent, '—');
  assert.deepEqual(f.numbers(), []);
  f.advance(900);
  assert.deepEqual(f.bars(), [0, 0]);
  f.motion.render('second', { animate: true });
  f.advance(1020);
  assert.deepEqual(f.numbers(), ['0', '0', '0', '0']);
  f.advance(1800);
  assert.deepEqual(f.numbers(), ['100', '-2.5', '0.57', '+3.25']);
});

test('reduced motion and browsers without animation frames show the complete result immediately', () => {
  for (const options of [{ reduced: true }, { framesAvailable: false }]) {
    const f = fixture(options);
    f.motion.render('first');
    f.motion.render('second', { animate: true });
    assert.deepEqual(f.numbers(), ['100', '-2.5', '0.57', '+3.25']);
    assert.deepEqual(f.bars(), [66.67, 100]);
    assert.equal(f.frames.size, 0);
    assert.equal(f.attributes.get('aria-busy'), 'false');
  }
});

test('changing motion preferences during playback settles on the selected version', () => {
  const f = fixture();
  f.motion.render('first');
  f.motion.render('second', { animate: true });
  f.advance(90);
  f.preference.matches = true;
  f.advance(100);
  assert.deepEqual(f.numbers(), ['100', '-2.5', '0.57', '+3.25']);
  assert.equal(f.frames.size, 0);
  assert.equal(f.attributes.get('aria-busy'), 'false');
});

test('late frames settle the whole animation without starting another phase or extending its duration', () => {
  const f = fixture();
  f.motion.render('first');
  f.motion.render('second', { animate: true });
  f.advance(2000);
  assert.deepEqual(f.numbers(), ['100', '-2.5', '0.57', '+3.25']);
  assert.deepEqual(f.bars(), [66.67, 100]);
  assert.equal(f.frames.size, 0);
});
