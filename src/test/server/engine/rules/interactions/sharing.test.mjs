import test from 'node:test';
import assert from 'node:assert/strict';
import { mandarinDuck, whole } from '#server/engine/rules/index.mjs';
import { createInteractions } from '#server/engine/rules/interactions/registry.mjs';

const applySharing = mandarinDuck.finalize.apply;

// Pure graph reduction inputs deliberately include a cycle; this does not claim
// that three independent duck grants are reachable through current room selection.
const activation = (subject, target) => ({
  instance: { instanceId: `graph:${subject}`, animalKey: 'mandarin-duck', owner: subject,
    subject, origin: 'native', grantWindow: whole() }, window: whole(),
  use: { useId: `edge:${subject}`, payload: { targetId: target } },
});
const contextFor = () => ({ players: ['A', 'B', 'C', 'D', 'E'].map(id => ({ id })),
  timeline: { finalRound: () => ({ state: 'known', value: 12, source: 'graph', refs: [] }) } });

test('sharing graph contract: cycle with a separate component → each vertex participates in one component average', () => {
  const activations = [activation('A', 'B'), activation('B', 'C'), activation('C', 'A'), activation('D', 'E')];
  const totals = [9, 7, 6, 5, 4].map((total, index) => ({ playerId: ['A', 'B', 'C', 'D', 'E'][index], total }));
  const interactions = createInteractions({ activations, contextFor });
  const result = applySharing({ activations, totals, contextFor, interactions });
  assert.deepEqual(result.needs, []);
  assert.deepEqual(result.finalShares.map(({ playerId, total }) => [playerId, total]),
    [['A', 22 / 3], ['B', 22 / 3], ['C', 22 / 3], ['D', 4.5], ['E', 4.5]]);
  assert.equal(result.effects.find(row => row.recipient === 'A').duckBindings.length, 3);
  assert.deepEqual(applySharing({ activations: activations.toReversed(), totals, contextFor, interactions }), result);
});
