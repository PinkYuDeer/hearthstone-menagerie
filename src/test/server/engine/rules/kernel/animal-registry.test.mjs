import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createAnimalRegistry, loadAnimal, loadAnimals } from '#server/engine/rules/animal-registry.mjs';
import { createRuleSet, animalKeyOf, isAnimalKey } from '#server/engine/rules/ruleset.mjs';
import { animalKeyForModule, ANIMAL_MODULES } from '#server/engine/rules/animal-keys.mjs';
import { validateAnimalDefinition } from '#server/engine/rules/define-animal.mjs';

const moduleEntry = key => ({ key, url: `file:///synthetic/${key}.mjs` });
function definition(key, id) {
  return { ...loadAnimal('elephant'), key, catalog: { id, name: key } };
}

test('registry import and key discovery evaluate no animal; requested modules load once and duplicate or unknown keys reject', () => {
  const calls = [], definitions = new Map([['one', definition('one', 1)], ['two', definition('two', 2)]]);
  const registry = createAnimalRegistry(['one', 'two'].map(moduleEntry), { loadModule(url) {
    const key = new URL(url).pathname.split('/').at(-1).slice(0, -4);
    calls.push(key);
    return definitions.get(key);
  } });
  assert.deepEqual(calls, []);
  assert.equal(registry.loadAnimal('one'), definitions.get('one'));
  assert.equal(registry.loadAnimal('one'), definitions.get('one'));
  assert.deepEqual(calls, ['one']);
  assert.throws(() => registry.loadAnimals(['one', 'one']), /unique/);
  assert.throws(() => registry.loadAnimal('missing'), RangeError);
  assert.deepEqual(registry.loadAnimals(['two', 'one']).map(row => row.key), ['two', 'one']);
  assert.deepEqual(calls, ['one', 'two']);
});

test('registry rejects filename/key and catalog identity collisions rather than silently selecting a definition', () => {
  assert.throws(() => createAnimalRegistry([{ key: 'one', url: 'file:///synthetic/two.mjs' }]), /filenames/);
  const mismatch = createAnimalRegistry([moduleEntry('one')], { loadModule: () => definition('two', 1) });
  assert.throws(() => mismatch.loadAnimal('one'), /filename\/key mismatch/);
  const registry = createAnimalRegistry(['one', 'two'].map(moduleEntry), { loadModule(url) {
    return definition(new URL(url).pathname.split('/').at(-1).slice(0, -4), 1);
  } });
  registry.loadAnimal('one');
  assert.throws(() => registry.loadAnimal('two'), /Duplicate animal catalog id/);
});

test('pure constructor only accepts explicitly supplied arrays, preserves overrides and validates identity through discovered membership', () => {
  const animal = definition('elephant', 2), facts = [{ kind: 'custom' }];
  const rules = createRuleSet([animal], { facts });
  assert.deepEqual(rules.animals, [animal]);
  assert.deepEqual(rules.facts, facts);
  assert.deepEqual(createRuleSet().animals, []);
  assert.throws(() => createRuleSet({ animals: [animal] }), /array/);
  assert.equal(animalKeyOf('elephant'), 'elephant');
  assert.equal(isAnimalKey('not-a-shipped-animal'), false);
  assert.throws(() => animalKeyOf('not-a-shipped-animal'), RangeError);
});

test('real Node loader evaluates only elephant across pure constructor, scenario kit, record policies and deriveGrants', () => {
  // The page projection is not part of this check: it runs in a real RoomEngine, whose bootstrap loads every animal.
  const script = `
    import { registerHooks } from 'node:module';
    const loaded = new Set();
    registerHooks({ load(url, context, next) {
      if (url.includes('/rules/animals/')) loaded.add(url.split('/').at(-1));
      return next(url, context);
    } });
    const { createRuleSet } = await import('#server/engine/rules/ruleset.mjs');
    const { default: elephant } = await import('#server/engine/rules/animals/elephant.mjs');
    const { scenario } = await import('#test/server/engine/rules/kit/scenario.mjs');
    const { runPipeline } = await import('#server/engine/rules/kernel/pipeline.mjs');
    const { deriveGrants } = await import('#server/engine/rules/kernel/grants.mjs');
    const { FACT_DEFINITIONS } = await import('#server/engine/rules/facts/catalog.mjs');
    const rules = createRuleSet([elephant], {facts: FACT_DEFINITIONS});
    const { registeredRecordFields } = await import('#server/engine/room/records/animal-review-proofs.mjs');
    const emptyFields = registeredRecordFields('combatReviewAudit', {animals: []});
    const isolated = {...elephant, records: {...elephant.records, recordFields: () => ['isolatedAudit']}};
    const fields = registeredRecordFields('combatReviewAudit', {animals: [isolated]});
    if (emptyFields.length || JSON.stringify(fields) !== JSON.stringify(['isolatedAudit']))
      throw new Error('Explicit record-policy sets must be authoritative');
    const game = scenario({ruleSet: rules}).players(['A','B','C','D','E','F','G','H']).pick('A','elephant')
      .rankings(['B','C','D','E','F','G','H','A']).record('eliminationRound', {playerId:'A'}, {gameRound:12});
    const result = runPipeline(game.build(rules));
    deriveGrants(game.persisted(), {animals: rules.animals});
    const row = result.settlement.results?.find(row => row.playerId === 'A');
    console.log(JSON.stringify({loaded:[...loaded].sort(),state:result.settlement.state,
      score:row && {rank:row.rank,baseScore:row.baseScore,skillScore:row.skillScore,finalScore:row.finalScore}}));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout.trim()), { loaded: ['elephant.mjs'], state: 'ready',
    score: { rank: 8, baseScore: 1, skillScore: 2, finalScore: 3 } });
});

test('complete bootstrap preserves every original catalog identity and validates all discovered modules', async () => {
  const { productionRuleSet, productionAnimalKeys, productionAnimalNames } = await import('#server/engine/rules/bootstrap.mjs');
  const expected = ['lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox',
    'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk', 'wolf', 'spider', 'mandarin-duck', 'panda',
    'hedgehog', 'peacock', 'owl', 'rooster', 'flamingo', 'pufferfish', 'dog', 'koi'];
  const original = loadAnimals(expected);
  assert.deepEqual(original.map(row => row.key), expected);
  assert.deepEqual(original.map(row => row.catalog.id), Array.from({ length: 28 }, (_, index) => index + 1));
  assert.deepEqual(productionAnimalKeys(), productionRuleSet().animals.map(row => row.key));
  assert.equal(new Set(productionRuleSet().animals.map(row => row.catalog.id)).size, productionRuleSet().animals.length);
  for (const animal of productionRuleSet().animals) {
    assert.equal(validateAnimalDefinition(animal), animal);
    assert.equal(productionAnimalNames()[animal.key], animal.catalog.name);
  }
  assert.deepEqual(loadAnimals(['elephant']).map(row => row.key), ['elephant']);
});

test('schema module references use discovered URL membership without inventing or evaluating identities', () => {
  for (const entry of ANIMAL_MODULES) assert.equal(animalKeyForModule(entry.url), entry.key);
  assert.equal(animalKeyForModule(import.meta.resolve('#server/engine/rules/animals/panda.mjs')), 'panda');
  assert.throws(() => animalKeyForModule('file:///synthetic/panda.mjs'), /Unknown animal module URL/);
  assert.throws(() => animalKeyForModule('panda'), /Unknown animal module URL/);
});
