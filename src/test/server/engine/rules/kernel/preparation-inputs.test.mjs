import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, derive, createRoomFacts } from '#server/engine/rules/index.mjs';
import { preparationWork } from '#server/engine/rules/kernel/preparation-work.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Pure preparation contract: scenarios author choices/declarations/facts; this
// boundary consumes a derivation without requiring a finished score pipeline.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function setup({ animal = 'mouse', hostAnimal = 'elephant', matchRound = 1, bind = 'D' } = {}) {
  const s = scenario({ matchRound, ruleSet: productionRuleSet() }).players(ids);
  for (const id of ids) s.pick(id, id === 'D' ? hostAnimal : 'cat');
  s.god(animal, { bind }).rankings(ids);
  return s;
}
function preparationDerivation(room) {
  const derived = derive(productionRuleSet(), room);
  const runtime = prepareAnimalRuntime({ ...derived, constraints: productionRuleSet().constraints });
  return { ...derived, activations: runtime.activations };
}
function preparation(s, extra = {}) {
  const room = resolvedObservationRoom(s.productRoom(), s.observationRepository), derived = preparationDerivation(room);
  return preparationWork(room, { ...derived, obligations: [], ...extra });
}
const timings = value => value.requiredTimings.map(row => row.playerId);

test('first-game timing consumes the supplied activations and never rebuilds missing canonical runtime inputs', () => {
  const s = setup({ animal: 'mouse' }); s.request('god', { targetId: 'C' }, { stage: 'pre' });
  const room = s.productRoom(), derived = preparationDerivation(room);
  assert.deepEqual(timings(preparationWork(room, { ...derived, obligations: [] })), ['B']);
  const supplied = { ...derived, obligations: [], activations: [] };
  const before = structuredClone(room);
  assert.deepEqual(timings(preparationWork(room, supplied)), []);
  for (const key of ['activations', 'links']) {
    const missing = { ...supplied }; delete missing[key];
    assert.throws(() => preparationWork(room, missing), TypeError);
  }
  assert.deepEqual(room, before);
});

test('current declarations: animal definitions alone provide pre/post stages and charges; passive choices add none', () => {
  const s = scenario().players(ids);
  const choices = ['mouse', 'weasel', 'parrot', 'elephant', 'turtle', 'pangolin', 'rooster', 'koi'];
  ids.forEach((id, index) => s.pick(id, choices[index]));
  const value = preparation(s);
  assert.deepEqual(value.declarations.map(row => [row.ownerId, row.animalKey, row.stage, row.kind, row.charges]), [
    ['A', 'mouse', 'pre', 'use', 1], ['B', 'weasel', 'post', 'use', 1],
    ['C', 'parrot', 'pre', 'copy', 1], ['H', 'koi', 'post', 'use', 1],
  ]);
  assert.throws(() => value.declarations.push({}), TypeError);
});

test('current declarations: approved copy uses copied metadata; pending binding omits only postgame declaration', () => {
  const s = setup({ animal: 'weasel', hostAnimal: 'weasel', bind: null });
  s.pick('B', 'parrot', { operationId: 'parrot-choice' }).request('B', { mode: 'copy', targetId: 'D' }, { stage: 'pre' });
  let value = preparation(s);
  assert.equal(value.declarations.some(row => row.origin === 'symbiosis'), false);
  const copied = value.declarations.find(row => row.origin === 'copy');
  assert.deepEqual([copied.animalKey, copied.stage, copied.kind, copied.charges], ['weasel', 'post', 'use', 1]);
  const other = setup({ animal: 'mouse', bind: null });
  value = preparation(other);
  assert.equal(value.declarations.find(row => row.origin === 'symbiosis').stage, 'pre');
});

test('first-game passive symbiosis: panda needs entry recipients even without synthetic skill requests', () => {
  const s = setup({ animal: 'panda' });
  s.record('eliminationRound', { playerId: 'H' }, { gameRound: 6 });
  const value = preparation(s);
  assert.deepEqual(timings(value), ['B', 'C', 'D', 'E', 'F', 'G']);
  assert.equal(value.requiredTimings.find(row => row.playerId === 'B').outcome.state, 'unknown');
});

test('first-game physical entry: explicit fact correction changes panda timing eligibility, not the saved observation', () => {
  const s = setup({ animal: 'panda' });
  s.record('eliminationRound', { playerId: 'G' }, { gameRound: 6 }).record('eliminationRound', { playerId: 'H' }, { gameRound: 12 });
  const room = structuredClone(s.productRoom()); stored(room).binding.alivePlayerIds = ids.filter(id => id !== 'H');
  const derived = preparationDerivation(room), before = structuredClone(room);
  const value = preparationWork(room, { ...derived, facts: derived.facts, obligations: [] });
  assert.deepEqual(timings(value), ['B', 'C', 'D', 'E', 'F', 'H']);
  assert.deepEqual(room, before);
});

for (const animal of ['bear', 'rooster', 'elephant'])
  test(`first-game passive symbiosis ${animal}: current instances require host/terminal timing without old aliases`, () => {
    const s = setup({ animal });
    if (animal === 'bear') s.pick('A', 'panda', { operationId: 'ordinary-panda' });
    assert.deepEqual(timings(preparation(s)), ['B', 'D']);
  });

for (const [animal, payload] of [['viper', { gameRound: 6, targetRank: 2 }],
  ['peacock', { gameRounds: [1, 3, 5], tribes: ['野兽'] }]])
  test(`first-game ${animal}: wholly pre-entry declaration creates no terminal timing requirement`, () => {
    const s = setup({ animal }); s.request('god', payload, { stage: 'pre' });
    assert.deepEqual(timings(preparation(s)), []);
  });

test('first-game viper: current approved post-entry use requires terminal timing; withdrawal removes it', () => {
  const s = setup({ animal: 'viper' });
  s.request('god', { gameRound: 10, targetRank: 2 }, { stage: 'pre' });
  assert.deepEqual(timings(preparation(s)), ['B']);
  s.withdraw('use:god');
  assert.deepEqual(timings(preparation(s)), []);
});

test('current symbiosis timing: copied passive panda is qualified by its accepted copy grant, not a use alias', () => {
  const s = setup({ animal: 'parrot', hostAnimal: 'panda' });
  s.request('god', { mode: 'copy', targetId: 'D' }, { id: 'copy:god', stage: 'pre' });
  assert.deepEqual(timings(preparation(s)), ids.slice(1));
  s.withdraw('copy:god');
  assert.deepEqual(timings(preparation(s)), []);
});

test('current symbiosis timing: later games and unbound first game have no entry-timing gate', () => {
  assert.deepEqual(timings(preparation(setup({ animal: 'panda', matchRound: 2 }))), []);
  assert.deepEqual(timings(preparation(setup({ animal: 'panda', bind: null }))), []);
});

test('current symbiosis timing: a resolved puffer blast excludes only derived casualties, never protected survivors', () => {
  const s = setup({ animal: 'panda' });
  const value = preparation(s, { blasts: [{ alivePlayerIds: ['B', 'C', 'D'], protectedPlayerIds: ['D'] }] });
  assert.deepEqual(timings(value), ['D', 'E', 'F', 'G', 'H']);
});

test('current declarations: approved inputs and enforcement retained; withdrawn uses remain audit-only', () => {
  const s = setup({ animal: 'mouse' });
  s.pick('A', 'mouse', { operationId: 'mouse' }).declare('A', { targetId: 'C' });
  s.request('god', { targetId: 'C' }, { stage: 'pre' });
  let room = s.productRoom();
  let derived = preparationDerivation(room);
  let value = preparationWork(room, { ...derived, obligations: [] });
  assert.equal(value.declarations.every(row => row.enforced), true);
  assert.deepEqual(value.declarations.find(row => row.ownerId === 'A').uses, [{ useId: 'use:A', status: 'approved' }]);
  assert.deepEqual(value.declarations.find(row => row.origin === 'symbiosis').uses, [{ useId: 'use:god', status: 'approved' }]);
  s.withdraw('use:A').withdraw('use:god');
  room = s.productRoom();
  derived = preparationDerivation(room);
  value = preparationWork(room, { ...derived, obligations: [] });
  assert.equal(value.declarations.every(row => row.uses.length === 0), true);
});

test('first-game timing: cached effect status cannot suppress a current accepted declaration or physical timing question', () => {
  const s = setup({ animal: 'mouse' }); s.request('god', { targetId: 'C' }, { stage: 'pre' });
  const room = structuredClone(s.productRoom()); stored(room).live.skills = [{ id: stored(room).declarations.uses[0].id, effectStatus: 'ineffective' }];
  const derived = preparationDerivation(room);
  const value = preparationWork(room, { ...derived, obligations: [] });
  assert.deepEqual(timings(value), ['B']);
  assert.equal(value.requiredTimings[0].outcome.state, 'unknown');
});

test('first-game timing: passive host alone is not another panda recipient; nonpromoted elephant needs no host time', () => {
  const s = setup({ animal: 'bear', hostAnimal: 'panda' });
  assert.deepEqual(timings(preparation(s)), ['B']);
  const elephant = setup({ animal: 'elephant' });
  elephant.rankings(['D', 'A', 'B', 'C', 'E', 'F', 'G', 'H'], { operationId: 'host-wins' });
  assert.deepEqual(timings(preparation(elephant)), ['A']);
});

test('current declarations: unknown unimplemented definition never falls back to old skill metadata', () => {
  const s = setup(), room = s.productRoom(), derived = preparationDerivation(room);
  const instances = derived.instances.map(instance => ({ ...instance, definition: { key: instance.animalKey } }));
  const value = preparationWork(room, { ...derived, instances, obligations: [], facts: createRoomFacts(room) });
  assert.deepEqual(value.declarations, []);
  assert.equal(stored(room).draft.godAnimalKey, 'mouse');
});
