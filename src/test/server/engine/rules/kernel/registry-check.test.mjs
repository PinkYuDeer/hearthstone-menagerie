import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_KEYS, ANIMAL_NAMES, registryErrors, assertRegistry, RULE_SET, loadRuleSet }
  from '#server/engine/rules/bootstrap.mjs';
import { createRuleSet, animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { defineAnimal, animalDefinitionErrors, INTERACTION_POLICIES } from '#server/engine/rules/define-animal.mjs';
import { catalogAnimalId, catalogAnimalName, CATALOG_ANIMAL_COUNT } from '#server/engine/animal-catalog.mjs';
import { deriveEvidenceDependencies } from '#server/engine/rules/shared/evidence-dependencies.mjs';
const INGEST_ANIMAL_KEYS = Object.keys(deriveEvidenceDependencies(RULE_SET.animals, RULE_SET.facts));

const fact = () => ({ kind: 'test.fact', scope: 'player', shape: { value: 'number' }, boundary: 'recruit',
  coverage: null, visibility: 'judge', sources: { manual: { formKey: 'placement-final', sites: ['beta'] } },
  merge: 'humanOverAuto', read: () => [], keys: () => [] });

test('ruleset §1.3: current catalog → complete bijection with the encyclopedia catalog names', () => {
  assert.deepEqual(ANIMAL_KEYS, INGEST_ANIMAL_KEYS);
  assert.equal(ANIMAL_KEYS.length, CATALOG_ANIMAL_COUNT);
  for (const key of ANIMAL_KEYS) {
    assert.equal(animalKeyOf(key), key);
    assert.equal(ANIMAL_NAMES[key], catalogAnimalName(catalogAnimalId(key)));
  }
  assert.throws(() => animalKeyOf('unknown'), RangeError);
  assert.throws(() => animalKeyOf(1), RangeError);
});

test('registry §1.9: duplicate animal key → registration rejected', () => {
  const definition = createRuleSet(ANIMAL_KEYS.map(key => ({ key, name: ANIMAL_NAMES[key], status: 'released' })), { facts: [RULE_SET.facts[0]] });
  assert.equal(assertRegistry(definition), definition);
  assert.throws(() => assertRegistry({ ...definition, animals: [...definition.animals, definition.animals[0]] }),
    error => error.code === 'rules_registry');
});

test('registry §1.9: missing fact metadata or unavailable source → registration rejected', () => {
  const definition = createRuleSet(ANIMAL_KEYS.map(key => ({ key, name: ANIMAL_NAMES[key], status: 'released' })), { facts: [fact()] });
  assert.ok(registryErrors({ ...definition, facts: [] }).length > 0);
  const incomplete = fact(); delete incomplete.coverage;
  assert.ok(registryErrors({ ...definition, facts: [incomplete] }).length > 0);
  assert.ok(registryErrors(definition, { site: 'missing-site' }).length > 0);
});

test('registry §1.9/§15.2: malformed fact adapter or source → startup rejects before derivation', () => {
  const valid = RULE_SET.facts[0];
  for (const patch of [{ read: null }, { keys: null }, { shape: null }, { merge: null }, { sources: {} }]) {
    const facts = [{ ...valid, ...patch }];
    assert.ok(registryErrors({ ...RULE_SET, facts }).length > 0);
    assert.throws(() => loadRuleSet({ facts }), error => error.code === 'rules_registry');
  }
});

// Pure authored-definition boundary: exercise registration through the public
// RuleSet API; these are not room state or public gameplay approval fixtures.
const authored = patch => ({ key: 'elephant', status: 'testing', archetype: 'passiveTrigger',
  uses: ['placement.final'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: { promote: 2 }, paramsSchema: { type: 'object', required: ['promote'], additionalProperties: false,
    properties: { promote: { type: 'integer', minimum: 1 } } },
  present: { catalogKey: 'elephant', formKey: null, texts: {} }, emit: () => ({ effects: [], needs: [] }), ...patch });
const containing = animal => ({ ...RULE_SET, animals: RULE_SET.animals.map(value => value.key === animal.key ? animal : value) });
const rejectsAuthored = animal => {
  const definition = containing(animal);
  assert.ok(registryErrors(definition).length > 0);
  assert.throws(() => assertRegistry(definition), error => error.code === 'rules_registry' && error.errors.length > 0);
  assert.throws(() => loadRuleSet({ animals: definition.animals }), error => error.code === 'rules_registry');
};

test('registry architecture §15/checklist 2.5a: base catalog and unmigrated stub without archetype → registration accepts current definitions', () => {
  assert.deepEqual(registryErrors(RULE_SET), []);
  // Checklist 2.6: the sixteen score modules must be real default implementations.
  for (const key of ['elephant', 'deer', 'mouse', 'weasel', 'monkey', 'koi', 'panda', 'hedgehog',
    'wolf', 'spider', 'flamingo', 'viper', 'peacock', 'owl', 'dog', 'rooster'])
    assert.equal(typeof RULE_SET.animals.find(row => row.key === key)?.emit, 'function', key);
  const stub = { key: 'elephant', status: 'released' };
  const definition = containing(stub);
  assert.equal(assertRegistry(definition), definition);
  assert.deepEqual(registryErrors(loadRuleSet({ animals: definition.animals })), []);
});

test('registry architecture §15/checklist 2.5a: complete authored definition with registered uses → startup accepts without executing facets', () => {
  let calls = 0;
  const source = authored({ emit: () => { calls++; throw new Error(); } });
  assert.deepEqual(animalDefinitionErrors(source), []);
  const animal = defineAnimal(source), definition = containing(animal);
  assert.equal(assertRegistry(definition), definition);
  assert.deepEqual(registryErrors(loadRuleSet({ animals: definition.animals })), []);
  assert.equal(calls, 0);
});

test('registry architecture §15.2/checklist 2.5a: syntactically valid unregistered use → registry rejects after local definition accepts', () => {
  const source = authored({ uses: ['custom.futureFact'] });
  assert.deepEqual(animalDefinitionErrors(source), []);
  rejectsAuthored(defineAnimal(source));
  const registered = containing(authored());
  assert.deepEqual(registryErrors(registered), []);
  assert.ok(registryErrors({ ...registered, facts: registered.facts.filter(fact => fact.kind !== 'placement.final') }).length > 0);
});

test('registry architecture §15.2/checklist 2.5a: optional empty catalog → requireFacts false still checks declared uses', () => {
  const options = { requireFacts: false };
  assert.ok(registryErrors({ ...containing(authored()), constraints: [], facts: [] }, options).length > 0);
  assert.deepEqual(registryErrors({ ...containing(authored({ uses: [] })),
    animals: [authored({ uses: [] })], constraints: [], facts: [] }, options), []);
});

for (const policy of Object.keys(INTERACTION_POLICIES)) {
  test(`registry architecture §15.4/checklist 2.5a: missing ${policy} → authored animal rejects at startup`, () => {
    const source = authored(); delete source.interactions[policy];
    rejectsAuthored(source);
    assert.equal(Object.hasOwn(source.interactions, policy), false);
  });
  test(`registry architecture §15.4/checklist 2.5a: invalid ${policy} → authored animal rejects at startup`, () => {
    const source = authored(); source.interactions[policy] = 'unregistered';
    rejectsAuthored(source);
  });
}

for (const [condition, patch] of [
  ['missing fact dependencies', { uses: undefined }],
  ['malformed fact dependencies', { uses: ['kill', 'kill'] }],
  ['missing schema', { paramsSchema: undefined }],
  ['unsupported schema type', { paramsSchema: { type: 'float' } }],
  ['reversed schema limits', { paramsSchema: { type: 'object', properties: { promote: { minimum: 3, maximum: 1 } } } }],
  ['required parameter absent', { params: {} }],
  ['parameter wrong type', { params: { promote: '2' } }],
  ['parameter below minimum', { params: { promote: 0 } }],
  ['unknown parameter', { params: { promote: 2, unsupported: true } }],
  ['invalid explicit archetype', { archetype: undefined }],
]) test(`registry architecture §15.5/checklist 2.5a: ${condition} → authored animal rejects without repairing input`, () => {
  const source = authored(patch), before = { ...source, params: { ...source.params } };
  rejectsAuthored(source);
  assert.deepEqual(source, before);
});
