import test from 'node:test';
import assert from 'node:assert/strict';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import monkey from '#server/engine/rules/animals/monkey.mjs';
import viper from '#server/engine/rules/animals/viper.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score } from '#server/engine/rules/kernel/effects.mjs';
import { whole, from, until, at } from '#server/engine/rules/kernel/windows.mjs';
import { createInteractions } from '#server/engine/rules/interactions/registry.mjs';

// Pure kernel contracts: explicit runtime activations prove algebra and identity,
// while animal matrices and public-command tests prove reachable combinations.
const players = ['SOURCE', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(id => ({ id }));
const emitter = defineAnimal({ key: 'test-emitter', archetype: 'passiveTrigger', status: 'testing',
  uses: ['eliminationRound', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore', armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  present: { catalogKey: 'test-emitter', formKey: null, texts: {} }, emit: () => ({ effects: [], needs: [] }) });
const activation = (definition, subject, origin = 'native', target = null, window = whole(), suffix = '') => ({
  instance: { instanceId: `${origin}:${subject}:${definition.key}${suffix}`, animalKey: definition.key, owner: origin === 'symbiosis' ? 'GOD' : subject,
    subject, origin, definition, grantWindow: window, sourceUseId: origin === 'copy' ? `grant:${subject}` : null },
  use: target == null ? null : { useId: `use:${origin}:${subject}${suffix}`, payload: { targetId: target } }, source: {}, window });
const source = activation(emitter, 'SOURCE');
const fact = (value, state = 'known') => ({ state, value, source: 'test-observation', refs: [{ kind: 'event.time', identity: { recordId: 'time-record' } }] });
function service(interceptors, { terminal = fact(null, 'unknown'), time = fact(null, 'unknown') } = {}) {
  return createInteractions({ activations: [source, ...interceptors], terminal,
    contextFor: () => ({ players, facts: { get: () => time } }) });
}
const effect = (delta = 2, options = {}) => score(source, 'change', 'A', delta, { round: 10, refs: [{ kind: 'battle', identity: { recordId: 'battle' } }], ...options });
const reflectors = (target = 'A') => [activation(skunk, 'B', 'native', target), activation(skunk, 'C', 'copy', target), activation(skunk, 'D', 'symbiosis', target)];

test('interception D2: three score layers → fixed signed shares and original effect identity independent of approval order', () => {
  const layers = reflectors(), original = effect(), result = service(layers.toReversed()).apply(original);
  assert.equal(result.effect.delta, -2);
  assert.equal(result.effect.key, original.key); assert.deepEqual(result.effect.source, original.source);
  assert.deepEqual(result.derived.map(row => row.delta), [-1, 1, -1]);
  assert.deepEqual(result.derived.map(row => row.recipient), ['B', 'C', 'D']);
  assert.deepEqual(result.derived.map(row => row.source.origin), ['native', 'copy', 'symbiosis']);
  assert.equal(result.derived.at(-1).source.ownerId, 'GOD');
  assert.equal(result.derived.at(-1).source.subjectId, 'D');
  assert.ok(result.derived.every(row => row.tags.includes('derived') && row.parentEffectKey === original.key));
  assert.deepEqual(result, service(layers).apply(original));
  assert.deepEqual(original, effect());
});

test('interception D2 self layer: own reflection flips but shares zero, and later ordinary shares never backlash', () => {
  const layers = [activation(skunk, 'A', 'native', 'A'), ...reflectors().slice(1)];
  const result = service(layers).apply(effect());
  assert.equal(result.effect.delta, -2);
  assert.deepEqual(result.derived.map(row => [row.recipient, row.delta]), [['C', 1], ['D', -1]]);
});

test('interception non-score ledger: same three layers → +0.5,-0.5,+0.5 by source, with self share zero', () => {
  const interaction = service(reflectors()), result = interaction.reflectionLayers('A', 10);
  assert.equal(result.state, 'known'); assert.deepEqual(result.value.map(row => row.nonScoreReward), [0.5, -0.5, 0.5]);
  const own = service([activation(skunk, 'A', 'native', 'A'), ...reflectors().slice(1)]).reflectionLayers('A', 10);
  assert.equal(own.value[0].nonScoreReward, 0);
});

test('interception order: immunity wins before reflection and armor, keeping attempted score and actual facts refs', () => {
  const original = effect(), result = service([activation(bear, 'A'), activation(turtle, 'A'), ...reflectors()]).apply(original);
  assert.equal(result.effect.delta, 0); assert.equal(result.effect.immune, true); assert.equal(result.effect.attemptedDelta, 2);
  assert.deepEqual(result.effect.refs, original.refs); assert.deepEqual(result.derived, []);
  assert.equal(result.effect.reflected, undefined); assert.equal(result.effect.turtleAdjusted, undefined);
});

for (const [input, output, reward] of [[2, 0, -1], [-2, 1, 1], [0.5, 0, -0.25], [-0.5, 0.25, 0.25]])
  test(`interception order: score ${input} → reflection then one armor aura, share still ${reward}`, () => {
    const result = service([activation(turtle, 'A'), reflectors()[0]]).apply(effect(input));
    assert.equal(result.effect.delta, output); assert.equal(result.derived[0].delta, reward);
    assert.equal(result.effect.turtleAdjusted, true);
  });

test('interception aura union: legal native plus symbiosis armor → once only, while duplicate same-origin identity is idempotent', () => {
  const native = activation(turtle, 'A'), late = activation(turtle, 'A', 'symbiosis', null, from(9));
  const result = service([native, late, native]).apply(effect());
  assert.equal(result.effect.delta, 1); assert.equal(result.effect.armorSources.length, 2);
  assert.deepEqual(result.needs, []);
});

test('interception conflict: independent same-origin layers on overlapping target → conflict with both sources, never arbitrary order', () => {
  const left = activation(skunk, 'B', 'copy', 'A'), right = activation(skunk, 'C', 'copy', 'A');
  const interaction = service([right, left]), result = interaction.reflectionLayers('A', 10);
  assert.equal(result.state, 'conflict'); assert.equal(result.refs.length, 2); assert.equal(interaction.needs.length, 1);
  assert.equal(service([left, right]).reflectionLayers('A', 10).state, 'conflict');
  assert.equal(service([left, activation(skunk, 'C', 'copy', 'D')]).reflectionLayers('A', 10).state, 'known');
  assert.equal(service([activation(skunk, 'B', 'copy', 'A', until(8)), activation(skunk, 'C', 'copy', 'A', from(9))]).needs.length, 0);
  assert.equal(service([activation(skunk, 'B', 'copy', 'A', from(9)), activation(skunk, 'C', 'copy', 'A', from(9))],
    { terminal: fact(8) }).needs.length, 0);
});

test('interception derived rewards: immunity and armor apply at actual event time, while another reflection cannot recurse', () => {
  const interaction = service([reflectors()[0], activation(turtle, 'B'), activation(skunk, 'C', 'copy', 'B')]);
  const reward = interaction.apply(effect(-2)).derived[0], processed = interaction.apply(reward);
  assert.equal(processed.effect.delta, 0.5); assert.deepEqual(processed.derived, []);
  const immune = service([reflectors()[0], activation(bear, 'B')]).apply(reward);
  assert.equal(immune.effect.delta, 0); assert.equal(immune.effect.immune, true);
});

test('interception timing: unknown event against late protection → causal need, never default trace round 100', () => {
  const original = effect(2, { round: null, eventTime: { possibleWindow: whole(), query: { kind: 'eliminationRound', key: { playerId: 'A' } } } });
  const late = activation(turtle, 'A', 'symbiosis', null, from(9));
  const missing = service([late]).apply(original);
  assert.equal(missing.needs.length, 1); assert.equal(missing.needs[0].query.kind, 'eliminationRound');
  assert.equal(missing.needs[0].state, 'unknown'); assert.equal(missing.effect.round, null);
  assert.equal(service([late], { time: fact(8) }).apply(original).effect.delta, 2);
  assert.equal(service([late], { time: fact(9) }).apply(original).effect.delta, 1);
  const earlyEnd = service([late], { terminal: fact(8) }).apply(original);
  assert.equal(earlyEnd.effect.delta, 2); assert.deepEqual(earlyEnd.needs, []);
  const disputed = service([late], { time: fact(null, 'conflict') }).apply(original);
  assert.equal(disputed.needs[0].state, 'conflict');
  assert.equal(disputed.needs[0].refs.some(ref => ref.identity?.recordId === 'time-record'), true);
});

test('interception timing: protection covering all proven request window → applies without inventing a round', () => {
  const late = activation(bear, 'A', 'symbiosis', null, from(9));
  const original = effect(2, { round: null, timing: 'request_window', eventTime: { possibleWindow: from(9) } });
  const result = service([late]).apply(original);
  assert.equal(result.effect.delta, 0); assert.equal(result.effect.round, null); assert.deepEqual(result.needs, []);
  const nativeAndLate = service([activation(turtle, 'A'), activation(turtle, 'A', 'symbiosis', null, from(9))]).apply(effect(2, { round: null }));
  assert.equal(nativeAndLate.effect.delta, 1); assert.deepEqual(nativeAndLate.needs, []);
});

test('interception derived timing: inherited query remains owned by the original ability → late reward armor reads its causal evidence', () => {
  const interaction = service([reflectors()[0], activation(turtle, 'B', 'symbiosis', null, from(9))], { time: fact(10) });
  const original = effect(-2, { round: null,
    eventTime: { possibleWindow: whole(), query: { kind: 'eliminationRound', key: { playerId: 'A' } } } });
  const reward = interaction.apply(original).derived[0];
  assert.deepEqual(reward.eventTime.query, original.eventTime.query);
  assert.equal(reward.eventTime.sourceInstanceId, source.instance.instanceId);
  const result = interaction.apply(reward);
  assert.equal(result.effect.delta, 0.5); assert.deepEqual(result.needs, []);
});

test('interception final K1: first-pass reflection precedes armor; second pass has no reflection or reward', () => {
  const interaction = service([activation(turtle, 'A'), ...reflectors()]);
  const result = interaction.applyFinal(effect(4, { tags: ['final'] }));
  assert.equal(result.effect.delta, 0);
  assert.deepEqual(result.derived.map(row => row.delta), [-2, 2, -2]);
  assert.equal(result.effect.reflected, true);
  const own = service([activation(skunk, 'A', 'native', 'A'), ...reflectors().slice(1)]).applyFinal(effect(2, { tags: ['final'] }));
  assert.equal(own.effect.delta, -2); assert.deepEqual(own.derived.map(row => row.delta), [1, -1]);
  const second = interaction.applyFinal(effect(4, { tags: ['final'] }), { reflection: false });
  assert.equal(second.effect.delta, 2);
  assert.deepEqual(second.derived, []);
});

test('interception classification: zero and notes do not trigger; selfSource cannot exempt another scoring animal', () => {
  const interaction = service([activation(turtle, 'A'), ...reflectors()]);
  assert.deepEqual(interaction.apply(effect(0)).triggered, []);
  assert.throws(() => interaction.apply(effect(2, { tags: ['directed', 'selfSource'] })), /selfSource/);
  assert.throws(() => interaction.targetProtection('A', null), RangeError);
  assert.throws(() => interaction.reflectionLayers('A', 0), RangeError);
  assert.throws(() => interaction.apply(effect(2, { round: null, eventTime: { possibleWindow: at(9), query: { kind: 'kill', key: {} } } })), /declared fact/);
});

test('bear target selection: directed declarations blocked by shared protection; predictions and factual locators remain recordable', () => {
  const interaction = service([activation(bear, 'A', 'symbiosis', null, from(9))]);
  assert.equal(interaction.targetAvailability(skunk, 'A', 8).value, true);
  assert.equal(interaction.targetAvailability(skunk, 'A', 9).value, false);
  assert.equal(interaction.targetAvailability(monkey, 'A', 9).value, true);
  assert.equal(interaction.targetAvailability(viper, 'A', 9).value, true);
  const recordOnly = defineAnimal({ ...skunk, key: 'test-record-only',
    interactions: { ...skunk.interactions, targeting: 'notDirected' } });
  assert.equal(recordOnly.declare.targets.directed, true);
  assert.deepEqual(interaction.targetAvailability(recordOnly, 'A', 9),
    { state: 'known', value: true, source: 'rule_interactions', refs: [] });
  assert.equal(interaction.targetProtection('A', 9).value, true);
  const selected = interaction.reflectionLayers('A', 9);
  assert.equal(Object.isFrozen(selected), true); assert.equal(Object.isFrozen(selected.value), true);
});

test('interception slot authority: new immunity definition with a skill window → selection and effects share the same compiled protection', () => {
  const shield = defineAnimal({ ...bear, key: 'test-shield', window: () => at(10) });
  const active = activation(shield, 'A', 'symbiosis', null, at(10));
  const interaction = service([active]);
  assert.equal(interaction.targetProtection('A', 9).value, false);
  assert.equal(interaction.targetProtection('A', 10).value, true);
  assert.equal(interaction.targetProtection('A', 11).value, false);
  assert.equal(interaction.targetProtection('B', 10).value, false);
  assert.equal(interaction.apply(effect(2, { round: 9 })).effect.delta, 2);
  const protectedEffect = interaction.apply(effect(2, { round: 10 })).effect;
  assert.equal(protectedEffect.delta, 0); assert.equal(protectedEffect.immunitySources[0].animalKey, 'test-shield');
  assert.equal(protectedEffect.immunitySources[0].ownerId, 'GOD');
  assert.equal(service([]).targetProtection('A', 10).value, false);
});

test('interception definition parameters: authored divisor and reward → algorithms consume layer params without hidden rule defaults', () => {
  const configuredArmor = defineAnimal({ ...turtle, key: 'test-armor', params: { bonusDivisor: 4 } });
  const configuredReflection = defineAnimal({ ...skunk, key: 'test-reflection', params: { scoreShareDivisor: 4, nonScoreReward: 0.75 } });
  const interaction = service([activation(configuredArmor, 'A'), activation(configuredReflection, 'B', 'native', 'A')]);
  assert.equal(interaction.apply(effect(-4)).effect.delta, 1);
  assert.equal(interaction.apply(effect(-4)).derived[0].delta, 1);
  assert.equal(interaction.reflectionLayers('A', 10).value[0].nonScoreReward, 0.75);
  assert.equal(interaction.layers.find(layer => layer.slot === 'armor').params.bonusDivisor, 4);
});
