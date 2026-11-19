import test from 'node:test';
import assert from 'node:assert/strict';
import { at, from, until, rounds, whole, intersect, contains, isEmpty } from '#server/engine/rules/shared/windows.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

test('windows §4.4: disjoint rounds or named boundaries → empty intersection', () => {
  assert.equal(isEmpty(intersect(from(9), until(8))), true);
  assert.equal(isEmpty(intersect(at(9, 'recruitStart'), at(9, 'combatEnd'))), true);
  assert.equal(isEmpty(rounds([])), true);
  const emptyBoundary = intersect(at(9, 'recruitStart'), at(9, 'combatEnd'));
  assert.equal(contains(emptyBoundary, 9), false);
  assert.equal(contains(emptyBoundary, 9, 'recruitStart'), false);
});

test('windows §4.4: from nine intersects selected rounds → only round ten remains', () => {
  const selected = intersect(from(9), rounds([3, 8, 10]));
  assert.deepEqual(selected.rounds, [10]);
  assert.equal(contains(selected, 8), false);
  assert.equal(contains(selected, 9), false);
  assert.equal(contains(selected, 10), true);
});

test('windows §4.4: whole game and exact boundary → inclusive endpoints', () => {
  assert.equal(contains(whole(), GAME_ROUND_MIN), true);
  assert.equal(contains(whole(), GAME_ROUND_MAX), true);
  assert.equal(contains(until(9), 9), true);
  assert.equal(contains(from(9), 9), true);
  assert.equal(contains(at(9, 'recruitStart'), 9, 'recruitStart'), true);
  assert.equal(contains(at(9, 'recruitStart'), 9, 'combatEnd'), false);
});

test('windows §4.4: reordered or repeated selected rounds → same immutable window', () => {
  const input = [10, 3, 10, 8], before = [...input];
  assert.deepEqual(rounds(input), rounds([3, 8, 10]));
  assert.deepEqual(input, before);
  const left = from(9), right = rounds([3, 8, 10]);
  assert.deepEqual(intersect(left, right), intersect(right, left));
  assert.deepEqual(intersect(left, whole()), left);
  assert.throws(() => rounds(input).rounds.push(12), TypeError);
});

test('windows §4.4: invalid round inputs → rejected at construction', () => {
  for (const value of [null, NaN, 1.5, GAME_ROUND_MIN - 1, GAME_ROUND_MAX + 1])
    for (const create of [at, from, until]) assert.throws(() => create(value), RangeError);
});
