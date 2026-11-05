import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, registryErrors, loadRuleSet, BETA_SOURCE_CATALOG,
  createSourceCatalog, createRoomFacts } from '#server/engine/rules/index.mjs';
import { L2_REFRESH_FACT } from '#test/server/engine/rules/fixtures/l2-refresh-fact.mjs';
import { L2_SOURCE_CATALOG, produceRefresh, createRefreshReader } from '#test/server/engine/rules/fixtures/l2-refresh-source.mjs';

const withSources = sources => ({ ...RULE_SET.facts[0], sources });

test('registry §15.2/§15.7: built-in facts → all sources exist at beta', () => {
  assert.deepEqual(registryErrors(RULE_SET), []);
});

for (const [name, sources] of [
  ['manual form', { manual: { formKey: 'not-a-real-form' } }],
  ['ingest claim', { ingest: { claimKinds: ['not.a.real.claim'] } }],
  ['ingest section', { ingest: { sections: ['notARealSection'] } }],
  ['invalid source alongside a usable source', { manual: RULE_SET.facts[0].sources.manual,
    ingest: { claimKinds: ['not.a.real.claim'] } }],
  ['real claim unrelated to the reader', { ingest: { claimKinds: ['battle.damage'] } }],
  ['real section unrelated to the reader', { ingest: { sections: ['selections'] } }],
]) test(`registry §15.2/§15.7: nonexistent ${name} → registration and loading reject`, () => {
  const facts = [withSources(sources)];
  assert.ok(registryErrors({ ...RULE_SET, facts }).length > 0);
  assert.throws(() => loadRuleSet({ facts }), error => error.code === 'rules_registry');
});

test('registry §15.2: unavailable source for another site → declaration is skipped', () => {
  const facts = [withSources({ manual: RULE_SET.facts[0].sources.manual,
    ingest: { claimKinds: ['not.a.real.claim'], sites: ['another-site'] } })];
  // Source availability is the boundary here; no animal is under test.
  assert.deepEqual(registryErrors({ ...RULE_SET, animals: [], constraints: [], facts }), []);
});

test('registry §15.2: selection events use their real section → no invented selection claim', () => {
  const source = RULE_SET.facts.find(fact => fact.kind === 'darkGift.count').sources.ingest;
  assert.deepEqual(source.sections, ['selections']);
  assert.equal((source.claimKinds ?? []).includes('animal.selection'), false);
});

test('registry §15.7: real manual provider with another fact reader → registration rejects', () => {
  const fact = withSources({ manual: RULE_SET.facts[0].sources.manual });
  const facts = [{ ...fact, read: () => ({ state: 'unknown', value: null, source: null }) }];
  assert.ok(registryErrors({ ...RULE_SET, facts }).some(error => error.includes('reader')));
});

test('registry §15.7: real ingest provider without the fact reader binding → registration rejects', () => {
  const fact = withSources({ ingest: { sections: ['placements'] } });
  const sourceCatalog = createSourceCatalog({ ingest: BETA_SOURCE_CATALOG.ingest.map(source => ({
    ...source, readers: [() => ({ state: 'unknown', value: null, source: null })],
  })) });
  assert.ok(registryErrors({ ...RULE_SET, facts: [fact] }, { sourceCatalog })
    .some(error => error.includes('reader')));
});

test('registry §15.7: existing reader with a fabricated section capability → catalog rejects', () => {
  assert.throws(() => createSourceCatalog({ ingest: BETA_SOURCE_CATALOG.ingest.map(source => ({
    ...source, sections: ['notARealSection'],
  })) }), /section/);
});

test('registry §15.7: existing producer with a fabricated claim capability → catalog rejects', () => {
  assert.throws(() => createSourceCatalog({ ingest: BETA_SOURCE_CATALOG.ingest.map(source => ({
    ...source, claimKinds: ['not.a.real.claim'],
  })) }), /producer capability/);
});

test('registry §15.2: only a source module and fact module added → injected L2 extension loads and reads', () => {
  const options = { facts: [...RULE_SET.facts, L2_REFRESH_FACT], sourceCatalog: L2_SOURCE_CATALOG, site: 'beta' };
  const ruleSet = loadRuleSet(options);
  assert.ok(ruleSet.facts.some(fact => fact.kind === L2_REFRESH_FACT.kind));
  assert.deepEqual(registryErrors(ruleSet, options), []);
  assert.equal(Object.hasOwn(ruleSet, 'sourceCatalog'), false);
  assert.equal(Object.hasOwn(ruleSet, 'site'), false);
  const summary = produceRefresh([{ kind: 'refresh_count', payload: { playerId: 'p1', count: 0 } }]);
  assert.equal(createRefreshReader(summary).claims('player.refresh')[0].value.count, 0);
  const room = { refreshes: createRefreshReader(summary).section('refreshes') };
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
  assert.throws(() => createSourceCatalog({ ingest: [{ claimKinds: ['made.up.claim'] }] }), /capabilities/);
  assert.ok(registryErrors(RULE_SET, { sourceCatalog: { manual: [], ingest: [] } }).length > 0);
});
