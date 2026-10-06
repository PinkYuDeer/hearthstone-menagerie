import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/random-player-selection.js', import.meta.url), 'utf8');
function fixture() {
  const window = {};
  runInNewContext(source, { window });
  return window.ZooPlayerRandom;
}
const random = fixture();
const array = result => result === null ? null : Array.from(result);
function sequence(values) {
  let index = 0;
  return () => {
    assert.ok(index < values.length, 'draw uses only the supplied random values');
    return values[index++];
  };
}

test('classic browser script exposes pick and distinct with predictable draw boundaries', () => {
  assert.deepEqual(Object.keys(random).sort(), ['distinct', 'pick']);
  assert.equal(random.pick(['a', 'b', 'c'], () => 0), 'a');
  assert.equal(random.pick(['a', 'b', 'c'], () => 0.34), 'b');
  assert.equal(random.pick(['a', 'b', 'c'], () => 0.999), 'c');
  assert.equal(random.pick(['only']), 'only');
});

test('pick filters empty and non-string entries and gives repeated candidates no extra weight', () => {
  const values = Object.freeze(['', ' ', null, undefined, 1, 'a', 'a', 'b']);
  assert.equal(random.pick(values, () => 0.49), 'a');
  assert.equal(random.pick(values, () => 0.5), 'b');
  assert.equal(random.pick([], () => 0), null);
  assert.equal(random.pick(['', ' ', 123], () => 0), null);
  assert.equal(random.pick(null), null);
});

test('wolf draws three distinct targets from a shared pool without mutating candidates', () => {
  const pool = Object.freeze(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
  const pools = Object.freeze([pool, pool, pool]);
  assert.deepEqual(array(random.distinct(pools, sequence([0, 0.5, 0.999]))), ['p1', 'p5', 'p7']);
  assert.deepEqual(pool, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
});

test('seven shared slots return a complete permutation and never repeat or invent players', () => {
  const pool = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const result = array(random.distinct(Array(7).fill(pool), () => 0.999));
  assert.deepEqual(result, ['g', 'a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(new Set(result).size, 7);
  assert.ok(result.every(value => pool.includes(value)));
});

test('shared pools sample every ordered pair equally, including reordered and duplicated pools', () => {
  const counts = new Map();
  for (let first = 0; first < 3; first++) {
    for (let second = 0; second < 2; second++) {
      const result = array(random.distinct([['a', 'b', 'c', 'a'], ['c', 'b', 'a']], sequence([(first + 0.5) / 3, (second + 0.5) / 2])));
      counts.set(result.join(','), (counts.get(result.join(',')) || 0) + 1);
    }
  }
  assert.deepEqual([...counts.keys()].sort(), ['a,b', 'a,c', 'b,a', 'b,c', 'c,a', 'c,b']);
  assert.ok([...counts.values()].every(count => count === 1));
});

test('sparse pools backtrack past a greedy dead end and preserve the original slot order', () => {
  const pools = Object.freeze([
    Object.freeze(['a', 'b']),
    Object.freeze(['a', 'c']),
    Object.freeze(['a', 'c'])
  ]);
  const result = array(random.distinct(pools, () => 0));
  assert.deepEqual(result, ['b', 'a', 'c']);
  assert.ok(result.every((value, index) => pools[index].includes(value)));
  assert.deepEqual(array(random.distinct([['a', 'b', 'c'], ['b'], ['a']], () => 0)), ['c', 'b', 'a']);
});

test('impossible matching fails even when the overall union is large enough', () => {
  assert.equal(random.distinct([['a', 'b'], ['a', 'b'], ['a', 'b'], ['c', 'd', 'e']], () => 0), null);
  assert.equal(random.distinct([['a'], ['a']]), null);
  assert.equal(random.distinct([['a', 'b'], []]), null);
  assert.equal(random.distinct([['a'], ['', ' ', undefined]]), null);
  assert.equal(random.distinct([['a'], null]), null);
  assert.equal(random.distinct(null), null);
  assert.deepEqual(array(random.distinct([])), []);
});

test('invalid random values cannot produce undefined or fabricated selections', () => {
  for (const value of [-1, 1, Infinity, NaN, '0.5']) {
    assert.equal(random.pick(['a', 'b'], () => value), null);
    assert.equal(random.distinct([['a', 'b'], ['a', 'b']], () => value), null);
  }
});
