import test from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import duck from '#server/engine/rules/animals/mandarin-duck.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

const ids = ['S', 'X', 'Y', 'B', 'P', 'Q', 'R', 'T'];
const rules = createRuleSet([duck, skunk, parrot, bear, turtle], { facts: FACT_DEFINITIONS });
function setup(scores, target = 'X') {
  return scenario({ baseScores: ids.map(id => scores[id] ?? 0) }).players(ids).rankings(ids)
    .pick('X', 'mandarin-duck').declare('X', { targetId: 'S' }, { id: 'pair', status: 'approved' })
    .pick('S', 'skunk').declare('S', { targetId: target }, { id: 'skunk', status: 'approved' })
    .fact('game.terminal', { kind: 'rules' }, 12);
}
function expect(builder, expected) {
  const result = runPipeline(builder.build(rules));
  assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs));
  for (const [id, value] of Object.entries(expected))
    assert.equal(result.settlement.results.find(row => row.playerId === id).finalScore, value, id);
  return result;
}

test('K1: six approved derivation examples use exactly two sharing passes', () => {
  expect(setup({ S: 10, X: 4 }), { S: 13 / 4, X: 13 / 4 });
  expect(setup({ S: 1, X: 9 }), { S: 10, X: 10 });
  expect(setup({ S: 10, X: 4 }, 'S'), { S: 10, X: 10 });
  expect(setup({ S: 1, X: 9 }, 'S'), { S: 1, X: 1 });
  const outside = setup({ S: 0, X: 9, Y: 1 }).declare('X', { targetId: 'Y' },
    { id: 'outside-pair', status: 'approved' }).withdraw('pair');
  expect(outside, { X: 9, Y: 9, S: 2 });
  const three = setup({ S: 10, X: 4, Y: 1 }).pick('Y', 'parrot')
    .copy('Y', 'X', { id: 'copy', status: 'approved' })
    .declare('Y', { targetId: 'X' }, { id: 'third', status: 'approved' });
  const result = expect(three, { S: 25 / 6, X: 25 / 6, Y: 25 / 6 });
  assert.ok(result.effects.filter(row => row.reflectionReward).every(row => !row.key.includes('share-second')));
});

test('K1: bear is removed from the mean and denominator before either pass', () => {
  const builder = setup({ S: 10, X: 4, B: 1 }).pick('B', 'parrot')
    .copy('B', 'X', { id: 'copy', status: 'approved' })
    .declare('B', { targetId: 'X' }, { id: 'bear-edge', status: 'approved' }).god('bear', { bind: 'B' });
  expect(builder, { S: 13 / 4, X: 13 / 4, B: 1 });
  expect(setup({ S: 10, X: 4 }).god('bear', { bind: 'S' }), { S: 10, X: 4 });
});

test('K1: turtle handles its own difference in each pass and alone never triggers a second pass', () => {
  expect(setup({ S: 10, X: 4 }).god('turtle', { bind: 'X' }), { S: 19 / 4, X: 35 / 8 });
  expect(setup({ S: 1, X: 9 }).god('turtle', { bind: 'X' }), { S: 9, X: 11 });
  const noReflection = setup({ S: 10, X: 4 }).withdraw('skunk').god('turtle', { bind: 'X' });
  expect(noReflection, { S: 7, X: 11 / 2 });
});

test('K1: decimal inputs are added separately as exact fractions before sharing', () => {
  const builder = setup({ S: 10, X: 4, Y: 1 }).pick('Y', 'parrot')
    .copy('Y', 'X', { status: 'approved' }).declare('Y', { targetId: 'X' }, { status: 'approved' })
    .decide('adjustment', 0.1, { playerId: 'S', id: 'decimal-a' })
    .decide('adjustment', 0.2, { playerId: 'S', id: 'decimal-b' });
  // m=51/10; total=153/10-22/10-11/20=251/20.
  expect(builder, { S: 251 / 60, X: 251 / 60, Y: 251 / 60 });
});

test('K1: a subnormal adjustment does not erase a normal score during rational conversion', () => {
  const builder = setup({}).withdraw('skunk')
    .decide('adjustment', 0.1, { playerId: 'S', id: 'normal-input' })
    .decide('adjustment', 1e-309, { playerId: 'S', id: 'tiny-input' });
  expect(builder, { S: 0.05, X: 0.05 });
});
