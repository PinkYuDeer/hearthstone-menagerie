import { buildRoom, stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, productionRuleSet } from '#server/engine/rules/index.mjs';

// Pure kernel input represents persisted choices; no runtime cache is assembled (§N.1.3).
const input = id => buildRoom({ id, players: ['A'], rulesVersion: '1013', draft: { picks: { A: 'bear' } },
  facts: { eliminationRounds: {} }, live: { rankings: [] } });

test('derive §1.7: persisted choices → immutable instances and empty later-stage outputs', () => {
  const room = input('one'), before = structuredClone(room), result = derive(productionRuleSet(), room);
  assert.equal(result.instances[0].animalKey, 'bear');
  assert.equal(result.instances[0].definition.key, 'bear');
  assert.deepEqual(result.effects, []); assert.deepEqual(result.obligations, []);
  assert.equal(result.timeline.finalRound().state, 'unknown');
  assert.throws(() => result.instances[0].subject = 'other', TypeError);
  assert.throws(() => result.records.declarations.push({}), TypeError);
  assert.deepEqual(room, before);
});

test('derive §1.7: input changed between commands → next command reads the new facts', () => {
  const room = input('one'), before = derive(productionRuleSet(), room);
  stored(room).draft.picks.A = 'mouse';
  const after = derive(productionRuleSet(), room);
  assert.equal(before.instances[0].animalKey, 'bear');
  assert.equal(after.instances[0].animalKey, 'mouse');
});
