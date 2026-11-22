import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, registryErrors, loadRuleSet, createSourceCatalog, createRoomFacts } from '#server/engine/rules/index.mjs';
import { L2_REFRESH_FACT } from '#test/server/engine/rules/fixtures/l2-refresh-fact.mjs';
import { L2_SOURCE_CATALOG } from '#test/server/engine/rules/fixtures/l2-refresh-source.mjs';

const withSources = sources => ({ ...productionRuleSet().facts[0], sources });

test('registry §15.2/§15.7: built-in facts → all sources exist at beta', () => {
  assert.deepEqual(registryErrors(productionRuleSet()), []);
});

for (const [name, sources] of [
  ['manual form', { manual: { formKey: 'not-a-real-form' } }],
  ['snapshot list', { ingest: { sections: ['notARealSection'] } }],
  ['snapshot list alongside a usable source', { manual: productionRuleSet().facts[0].sources.manual,
    ingest: { sections: ['players', 'notARealSection'] } }],
]) test(`registry §15.2/§15.7: nonexistent ${name} → registration and loading reject`, () => {
  const facts = [withSources(sources)];
  assert.ok(registryErrors({ ...productionRuleSet(), facts }).length > 0);
  assert.throws(() => loadRuleSet({ facts }), error => error.code === 'rules_registry');
});

test('registry §15.2: unavailable source for another site → declaration is skipped', () => {
  const facts = [withSources({ manual: productionRuleSet().facts[0].sources.manual,
    ingest: { sections: ['notARealSection'], sites: ['another-site'] } })];
  // Source availability is the boundary here; no animal is under test.
  assert.deepEqual(registryErrors({ ...productionRuleSet(), animals: [], constraints: [], facts }), []);
});

test('registry §15.7: real manual provider with another fact reader → registration rejects', () => {
  const fact = withSources({ manual: productionRuleSet().facts[0].sources.manual });
  const facts = [{ ...fact, read: () => ({ state: 'unknown', value: null, source: null }) }];
  assert.ok(registryErrors({ ...productionRuleSet(), facts }).some(error => error.includes('reader')));
});

test('registry §15.2: only a manual form and a fact module added → injected L2 extension loads and reads', () => {
  const options = { facts: [...productionRuleSet().facts, L2_REFRESH_FACT], sourceCatalog: L2_SOURCE_CATALOG, site: 'beta' };
  const ruleSet = loadRuleSet(options);
  assert.ok(ruleSet.facts.some(fact => fact.kind === L2_REFRESH_FACT.kind));
  assert.deepEqual(registryErrors(ruleSet, options), []);
  assert.equal(Object.hasOwn(ruleSet, 'sourceCatalog'), false);
  assert.equal(Object.hasOwn(ruleSet, 'site'), false);
  const room = { refreshes: [{ playerId: 'p1', count: 0 }] };
  assert.equal(createRoomFacts(room, { catalog: ruleSet.facts }).get('test.refreshCount', { playerId: 'p1' }).value.count, 0);
  assert.throws(() => loadRuleSet({ facts: [L2_REFRESH_FACT] }), error => error.code === 'rules_registry');
  // This isolated L2 source catalog intentionally contains no built-in rules.
  assert.deepEqual(registryErrors(loadRuleSet({ animals: [], constraints: [], facts: [L2_REFRESH_FACT], sourceCatalog: L2_SOURCE_CATALOG, site: 'l2-site' }),
    { sourceCatalog: L2_SOURCE_CATALOG, site: 'l2-site' }), []);
});

test('registry §15.2: registered provider on another site → loading rejects at the requested site', () => {
  assert.throws(() => loadRuleSet({ sourceCatalog: L2_SOURCE_CATALOG, site: 'l2-site' }),
    error => error.code === 'rules_registry' && error.errors.some(value => value.includes('has no source')));
});

test('registry §15.2: unbound names or opaque catalog object → registration rejects', () => {
  assert.throws(() => createSourceCatalog({ manual: [{ formKey: 'made-up-form' }] }), /reader/);
  assert.ok(registryErrors(productionRuleSet(), { sourceCatalog: { manual: [] } }).length > 0);
});
