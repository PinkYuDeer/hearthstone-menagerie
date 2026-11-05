import test from 'node:test';
import assert from 'node:assert/strict';
import { pufferfish, whole, from } from '#server/engine/rules/index.mjs';

const applyPufferPlacement = pufferfish.placement.apply;
const frozen = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
};

// Pure batch-slot inputs: qualified physical facts and independently compiled layers.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const known = value => ({ state: 'known', value, source: 'physical', refs: [] });
const missing = { state: 'unknown', value: null, source: 'physical', reason: 'missing' };
const activation = (subject = 'A', origin = 'native', animalKey = 'pufferfish', window = whole()) => ({
  instance: { instanceId: `${origin}:${subject}:${animalKey}`, animalKey, owner: origin === 'symbiosis' ? 'GOD' : subject,
    subject, origin, grantWindow: window, state: 'active' }, source: {}, use: null, window });
const event = (victimId = 'A', gameRound = 10, alive = ids.filter(id => id !== victimId)) => ({
  id: `death:${victimId}`, killerId: 'B', victimId, gameRound, alivePlayerIds: alive, rankings: [...ids] });
function input(death = event(), patch = {}) {
  return { events: death ? [{ id: death.id, killerId: death.killerId, victimId: death.victimId, gameRound: death.gameRound,
    qualification: known(null), boundary: known({ alivePlayerIds: death.alivePlayerIds, rankings: death.rankings }),
    refs: [{ identity: { eventId: death.id } }] }] : [],
  initialRankings: Array(8).fill(null), finalRankings: Array(8).fill(null), physicalEvents: [],
  eliminations: ids.map(playerId => ({ playerId, outcome: missing })), terminal: missing, ...patch };
}
function layers(target, origins = ['native'], subjects = ['C', 'E', 'F']) {
  return origins.map((origin, index) => {
    const actor = subjects[index], own = actor === target;
    return { activation: activation(actor, origin, 'skunk'), origin, subjectId: actor, targetId: target,
      instanceId: `${origin}:${actor}:skunk`, useId: `${origin}:reflection`, refs: [], selfReflection: own,
      nonScoreReward: own ? 0 : ((origins.length - index - 1) % 2 ? -0.5 : 0.5) };
  });
}
function run(inputs = { A: input() }, { reflections = {}, bears = [], activations = Object.keys(inputs).map(id => activation(id)) } = {}) {
  return applyPufferPlacement({ activations, placements: ids.map((playerId, index) => ({ playerId, outcome: known(index + 1) })),
    terminal: known(3), contextFor: item => ({ facts: { get: () => {
      const saved = inputs[item.instance.subject]; return saved?.state ? saved : { ...known(saved), refs: saved.events.flatMap(row => row.refs) };
    } } }), interactions: { targetProtection: id => known(bears.includes(id)),
      reflectionLayers: (id, round) => typeof reflections[id] === 'function' ? reflections[id](round) : known(reflections[id] ?? []) } });
}
const ranks = result => [...result.placements].sort((a, b) => a.outcome.value - b.outcome.value).map(row => row.playerId);
const deathRound = (result, id) => result.eliminations.find(row => row.playerId === id).outcome;
const rewards = result => result.effects.filter(row => row.kind === 'score');

test('puffer projection: unprotected blast ranks casualties then its actual subject; no animal points, eliminated winner and terminal agree', () => {
  const result = run();
  assert.deepEqual(ranks(result), ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(result.terminal.value, 10); assert.equal(result.terminal.eliminatedWinnerId, 'B');
  for (const id of ids) assert.equal(deathRound(result, id).value, 10);
  assert.deepEqual(rewards(result), []);
});

test('puffer projection: source reversal and recipient protection affect separate partitions with separate attributed rewards', () => {
  const result = run({ A: input() }, { reflections: { A: layers('A'), D: layers('D', ['copy'], ['E']) } });
  assert.deepEqual(ranks(result), ['D', 'H', 'G', 'F', 'E', 'C', 'B', 'A']);
  assert.deepEqual(rewards(result).map(row => [row.recipient, row.delta, row.reflectedPlayerId]), [['C', 0.5, 'A'], ['E', 0.5, 'D']]);
  assert.ok(rewards(result).every(row => row.tags.includes('derived') && row.combatEventId === 'death:A'));
  assert.equal(deathRound(result, 'D').state, 'unknown');
});

for (const count of [1, 2, 3]) test(`puffer projection: ${count} fixed source layers preserve parity and each non-score backlash`, () => {
  const result = run({ A: input() }, { reflections: { D: layers('D', ['native', 'copy', 'symbiosis'].slice(0, count)) } });
  assert.deepEqual(result.blasts[0].protectedPlayerIds, count % 2 ? ['D'] : []);
  assert.deepEqual(rewards(result).map(row => row.delta), count === 1 ? [0.5] : count === 2 ? [-0.5, 0.5] : [0.5, -0.5, 0.5]);
});

test('puffer projection: self reflection saves that living player with no separate reward; a prior dead recipient never revives', () => {
  const self = run({ A: input() }, { reflections: { D: layers('D', ['native'], ['D']) } });
  assert.deepEqual(self.blasts[0].protectedPlayerIds, ['D']); assert.deepEqual(rewards(self), []);
  const prior = input(event('A', 10, ids.filter(id => !['A', 'D'].includes(id))), {
    initialRankings: [null, null, null, null, null, null, null, 'D'] });
  const result = run({ A: prior }, { reflections: { D: layers('D') } });
  assert.deepEqual(result.blasts[0].protectedPlayerIds, []); assert.equal(ranks(result).at(-1), 'D');
  assert.deepEqual(rewards(result), []);
});

test('puffer projection: multiple protected survivors require their real relative finish; physical later endpoint is retained', () => {
  const reflections = { D: layers('D') }, bears = ['B'];
  const open = run({ A: input() }, { reflections, bears });
  assert.equal(open.placements.find(row => row.playerId === 'B').outcome.state, 'unknown');
  assert.equal(open.placements.find(row => row.playerId === 'D').outcome.state, 'unknown');
  assert.equal(open.terminal.state, 'unknown');
  const final = input(event(), { finalRankings: ['D', 'B', null, null, null, null, null, null],
    eliminations: ids.map(playerId => ({ playerId, outcome: playerId === 'B' ? known(12) : missing })) });
  const result = run({ A: final }, { reflections, bears });
  assert.deepEqual(ranks(result).slice(0, 2), ['D', 'B']); assert.equal(result.terminal.value, 12);
  assert.equal(deathRound(result, 'B').value, 12);
  const reversed = run({ A: final }, { reflections: { ...reflections, A: layers('A', ['copy'], ['E']) }, bears });
  assert.deepEqual(ranks(reversed).slice(0, 2), ['D', 'B'], 'source-only reversal preserves the real survivors finish');
  assert.deepEqual(ranks(reversed).slice(2), ['H', 'G', 'F', 'E', 'C', 'A']);
});

test('puffer projection: copied survivor triggers a second blast with no copied order when no ordering choice exists', () => {
  const first = input(event('A', 8)), secondDeath = { ...event('D', 10, ['B']), rankings: null };
  const second = input(secondDeath), result = run({ A: first, D: second }, {
    reflections: { D: layers('D') }, bears: ['B'], activations: [activation('D', 'copy'), activation('A')] });
  assert.deepEqual(result.blasts.map(row => row.event.id), ['death:A', 'death:D']);
  assert.deepEqual(ranks(result), ['B', 'D', 'C', 'E', 'F', 'G', 'H', 'A']);
  assert.equal(result.terminal.value, 10); assert.equal(deathRound(result, 'D').value, 10);
  assert.deepEqual(rewards(result).map(row => row.round), [8, 10]);
});

test('puffer projection: later blast only changes the surviving prefix and uses its own reversed instantaneous casualty order', () => {
  const first = input(event('A', 8)), second = input(event('D', 10, ['B', 'E', 'F']));
  second.events[0].boundary.value.rankings = ['B', 'F', 'E', 'D', 'C', 'G', 'H', 'A'];
  const activeUntilFirst = target => round => known(round === 8 ? layers(target) : []);
  const result = run({ A: first, D: second }, { bears: ['B'], reflections: {
    D: layers('D'), E: activeUntilFirst('E'), F: activeUntilFirst('F') } });
  assert.deepEqual(ranks(result), ['B', 'E', 'F', 'D', 'C', 'G', 'H', 'A']);
  assert.equal(result.blasts[1].reversed, true); assert.equal(result.terminal.value, 10);
  second.events[0].boundary.value.rankings = null;
  assert.ok(run({ A: first, D: second }, { bears: ['B'], reflections: {
    D: layers('D'), E: activeUntilFirst('E'), F: activeUntilFirst('F') } }).needs.some(row => row.reason === 'puffer_pre_explosion_order_missing'));
});

test('puffer projection: two qualified same-round boundaries establish chronology; unproven order retains both needs', () => {
  const first = input(event('A', 10)), second = input(event('D', 10, ['B']));
  const config = { bears: ['B'], reflections: { D: layers('D') } };
  assert.deepEqual(run({ D: second, A: first }, config).blasts.map(row => row.event.victimId), ['A', 'D']);
  second.events[0].boundary.value.alivePlayerIds.push('A');
  const conflict = run({ A: first, D: second }, config);
  assert.equal(conflict.terminal.state, 'conflict'); assert.equal(conflict.needs.length, 2);
  assert.ok(conflict.needs.every(row => row.reason === 'puffer_same_round_order_unproven'));
});

test('puffer projection: shared subject death explodes once; fixed grant window uses the actual subject at rounds eight/nine', () => {
  const reflect = { D: layers('D') }, native = activation(), copy = activation('A', 'symbiosis');
  const duplicate = run({ A: input() }, { reflections: reflect, activations: [copy, native] });
  assert.equal(duplicate.blasts.length, 1); assert.equal(rewards(duplicate).length, 1);
  const borrowed = activation('A', 'symbiosis', 'pufferfish', from(9));
  const inactive = run({ A: input(event('A', 8), { initialRankings: [...ids],
    eliminations: ids.map(playerId => ({ playerId, outcome: playerId === 'B' ? known(20) : missing })) }) }, { activations: [borrowed] });
  assert.equal(inactive.blasts.length, 0); assert.equal(inactive.terminal.value, 20);
  assert.equal(run({ A: input(event('A', 9)) }, { activations: [borrowed] }).terminal.value, 9);
});

test('puffer projection: withdrawal restores physical ranks and terminal instead of trusting a prior rule endpoint; unknown input cannot become zero', () => {
  const restored = run({ A: input(null, { initialRankings: [...ids],
    eliminations: ids.map(playerId => ({ playerId, outcome: playerId === 'B' ? known(20) : missing })) }) });
  assert.deepEqual(ranks(restored), ids); assert.equal(restored.terminal.value, 20); assert.equal(restored.effects.length, 1);
  const blocked = run({ A: missing }); assert.equal(blocked.needs.length, 1);
  assert.equal(blocked.terminal.state, 'unknown'); assert.deepEqual(blocked.effects, []);
});

test('puffer projection: missing first order and conflicting reflection layers block settlement without partial rewards', () => {
  const first = input(); first.events[0].boundary.value.rankings = null;
  assert.equal(run({ A: first }).needs[0].reason, 'puffer_pre_explosion_order_missing');
  const result = run({ A: input() }, { reflections: { D: () => ({ state: 'conflict', value: null, source: 'layers', reason: 'duplicate_origin', refs: [] }) } });
  assert.equal(result.needs[0].state, 'conflict'); assert.deepEqual(rewards(result), []);
});

test('puffer projection: complete board order conflicts with an earlier placement → candidate still requires ranking review', () => {
  const first = input(event('A', 10, ids.filter(id => !['A', 'D'].includes(id))), {
    initialRankings: [null, null, null, null, null, null, 'D', null] });
  const result = run({ A: first });
  assert.equal(result.terminal.state, 'conflict');
  assert.ok(result.needs.some(row => row.reason === 'puffer_prior_placement_conflict'));
  assert.deepEqual(result.blasts, []); assert.deepEqual(result.effects, []);
  assert.equal(result.blastCandidates[0].awaitingRankings, true);
  assert.equal(result.blastCandidates[0].rankingsConflict, true);
});

test('puffer projection: frozen qualified inputs replay identically regardless of activation enumeration', () => {
  const first = input(event('A', 8)), second = input({ ...event('D', 10, ['B']), rankings: null });
  const inputs = frozen({ A: first, D: second }), before = structuredClone(inputs);
  const config = { bears: ['B'], reflections: { D: layers('D') } };
  const one = run(inputs, config), two = run(inputs, { ...config, activations: [activation('D'), activation('A')] });
  assert.deepEqual(one, two); assert.deepEqual(inputs, before); assert.throws(() => one.blasts.push({}), TypeError);
});

test('puffer projection: a first-blast casualty cannot later kill a protected copied puffer to trigger another explosion', () => {
  for (const secondRound of [8, 10]) {
    const first = input(event('A', 8)), second = input({ ...event('D', secondRound, ['B']), killerId: 'C', rankings: null });
    const before = structuredClone({ first, second });
    const result = run({ A: first, D: second }, { bears: ['B'], reflections: { D: layers('D') } });
    assert.deepEqual(result.blasts.map(row => row.event.id), ['death:A']);
    assert.equal(result.terminal.state, 'unknown', 'B and D must still be unresolved survivors of the first blast');
    assert.equal(result.eliminations.find(row => row.playerId === 'C').outcome.value, 8);
    assert.equal(result.eliminations.find(row => row.playerId === 'D').outcome.state, 'unknown');
    assert.deepEqual(rewards(result).map(row => row.round), [8]);
    assert.deepEqual({ first, second }, before, 'the rejected later physical record remains available for correction');
  }
});

test('puffer projection: irrelevant later unknown boundaries do not block the already completed blast', () => {
  const first = input(event('A', 8)), later = input(null, { events: [{ id: 'unproven:D', victimId: 'D', killerId: 'C',
    gameRound: 10, qualification: known(null), boundary: missing, refs: [{ identity: { eventId: 'unproven:D' } }] }] });
  const result = run({ A: first, D: later }, { bears: ['B'] });
  assert.deepEqual(result.blasts.map(row => row.event.id), ['death:A']);
  assert.deepEqual(result.needs, []); assert.equal(result.terminal.value, 8);
  assert.equal(deathRound(result, 'D').value, 8);
});

test('puffer projection: rejecting every candidate restores the cleaned physical terminal without dereferencing a missing blast', () => {
  const death = { ...event('A', 10), killerId: 'C', rankings: null };
  const physical = input(death, { initialRankings: [...ids], eliminations: ids.map(playerId => ({ playerId,
    outcome: playerId === 'C' ? known(7) : playerId === 'B' ? known(20) : missing })) });
  const result = run({ A: physical });
  assert.deepEqual(result.blasts, []); assert.deepEqual(result.needs, []);
  assert.deepEqual(ranks(result), ids); assert.equal(result.terminal.value, 20);
  assert.equal(deathRound(result, 'C').value, 7);
});
