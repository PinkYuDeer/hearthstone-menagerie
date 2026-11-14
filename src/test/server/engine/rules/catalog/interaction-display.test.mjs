import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { generatedInteractionEntries } from '#server/engine/rules/catalog/interaction-texts.mjs';
import { interactionDisplayCatalog } from '#server/engine/rules/catalog/interaction-display.mjs';

const animals = loadAllAnimals(), catalog = publicCatalog({ animals });
const direct = animal => animal.declare?.targets?.directed === true && animal.declare.targets.deferred !== true;

// test-rules-allow: text — the display acceptance is a wording-preserving
// projection with a measured character budget, not an implementation-text guard.
test('34 animal displays average <=150 characters while the full original template and authored supplements stay intact', t => {
  let characters = 0, originalCharacters = 0, authored = 0, specific = 0;
  for (const animal of animals) {
    const role = catalog.roles.find(row => row.id === animal.catalog.id), generated = generatedInteractionEntries(animal, { animals });
    const supplements = animal.catalog.interactions ?? [], display = role.interactionDisplay;
    assert.deepEqual(role.interactions, [...generated.map(row => row.text), ...supplements]);
    assert.deepEqual(role.interactionPolicies, animal.interactions);
    const special = generated.filter(row => row.id.startsWith('reflection.constraint.')
      || row.id === 'targeting.bearBlocks' && !direct(animal));
    assert.deepEqual(display.texts, [...special.map(row => row.text), ...supplements]);
    characters += Array.from(display.texts.join('')).length;
    originalCharacters += Array.from(role.interactions.join('')).length;
    authored += supplements.length; specific += special.length;
  }
  assert.equal(animals.length, 34);
  assert.ok(characters / animals.length <= 150, `${characters} characters / ${animals.length} animals`);
  t.diagnostic(JSON.stringify({ animals: animals.length, characters, average: characters / animals.length,
    originalCharacters, originalAverage: originalCharacters / animals.length, authored, specific }));
});

test('each loaded template value has exactly one full common explanation; animal conditions never disappear into a generic sentence', t => {
  const common = catalog.globals.ZOO_INTERACTION_MECHANISMS, values = new Set();
  assert.equal(new Set(common.map(row => row.id)).size, common.length);
  let templateReferences = 0, ownConditions = 0, labelReferences = 0;
  for (const animal of animals) {
    const role = catalog.roles.find(row => row.id === animal.catalog.id);
    for (const entry of generatedInteractionEntries(animal, { animals })) {
      if (entry.id.startsWith('reflection.constraint.') || entry.id === 'targeting.bearBlocks' && !direct(animal)) {
        assert.ok(role.interactionDisplay.texts.includes(entry.text)); ownConditions++; continue;
      }
      const [policy, value] = entry.id.split('.');
      const row = common.find(item => item.policy === policy && item.value === value);
      assert.ok(row, entry.id); assert.equal(row.text, entry.text); values.add(entry.id); templateReferences++;
    }
    for (const link of role.interactionDisplay.policies) {
      assert.equal(link.value, animal.interactions[link.policy]);
      assert.ok(common.some(row => row.id === link.mechanismId && row.policy === link.policy && row.value === link.value));
      assert.ok(!['none', 'notDirected'].includes(link.value));
      if (link.policy === 'targeting') assert.ok(direct(animal));
      labelReferences++;
    }
    assert.equal(new Set(role.interactionDisplay.policies.map(row => row.policy)).size, role.interactionDisplay.policies.length);
  }
  assert.equal(common.length, values.size);
  t.diagnostic(JSON.stringify({ commonValues: common.length, templateReferences, ownConditions, labelReferences }));
});

test('display derives from a supplied animal set and custom template parameters, not animal keys or authored replacement rules', () => {
  const sample = animals.find(animal => animal.declare?.targets?.directed === true);
  const probe = { ...sample, key: 'display-probe', interactions: { ...sample.interactions, symbiosis: 'forbidden' },
    catalog: { ...sample.catalog, id: 9001, name: 'Display probe', interactions: ['Keep this exact special condition: 27.'] } };
  const second = { ...probe, key: 'second-display-probe', interactions: { ...probe.interactions, symbiosis: 'window' },
    catalog: { ...probe.catalog, id: 9002, name: 'Second display probe', interactions: [] } };
  const loaded = [probe, second], params = { symbiosisFirstRound: 27 };
  const result = interactionDisplayCatalog(loaded, { params });
  const role = result.descriptions.get(probe.catalog.id);
  assert.ok(role.policies.some(row => row.policy === 'symbiosis' && row.value === 'forbidden'));
  assert.ok(role.texts.includes(probe.catalog.interactions[0]));
  assert.ok(result.mechanisms.find(row => row.policy === 'symbiosis' && row.value === 'window').text.includes('第 27 回合'));
  for (const row of result.mechanisms) {
    const owner = loaded.find(animal => animal.interactions[row.policy] === row.value);
    const original = generatedInteractionEntries(owner, { animals: loaded, params })
      .find(entry => entry.id === `${row.policy}.${row.value}`);
    assert.equal(row.text, original.text);
    for (const excluded of animals.filter(animal => animal.key !== sample.key)) assert.ok(!row.text.includes(excluded.catalog.name));
  }
});
