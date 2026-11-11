import test from 'node:test';
import assert from 'node:assert/strict';
import mandarinDuck from '#server/engine/rules/animals/mandarin-duck.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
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

// Mid-game a reflected share can reward a player whose total is not known yet. That player is in
// no share group (every member needs a known total), so the reward is kept and the share unchanged.
test('sharing with a derived reward for a player without a known total → reward kept, no crash, share unchanged', () => {
  const activations = [activation('A', 'B')];
  const totals = [{ playerId: 'A', total: 9 }, { playerId: 'B', total: 5 }];
  const reward = effect => ({ ...effect, recipient: 'E', delta: -0.5, exactDelta: undefined, tags: ['derived'] });
  const interactions = { protectionFor: () => ({ protected: false, needs: [] }),
    applyFinal: effect => ({ effect, needs: [], triggered: [], derived: effect.recipient === 'A' ? [reward(effect)] : [] }),
    apply: effect => ({ effect, needs: [], triggered: [], derived: [] }) };
  const result = applySharing({ activations, totals, contextFor, interactions });
  assert.deepEqual(result.finalShares.map(({ playerId, total }) => [playerId, total]), [['A', 7], ['B', 7]]);
  assert.equal(result.effects.filter(row => row.recipient === 'E').length, 1);
});
