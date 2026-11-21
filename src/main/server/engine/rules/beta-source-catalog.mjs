/** Fact-owned manual forms generate the beta registration catalog. */
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { createSourceCatalog } from '#server/engine/rules/source-catalog.mjs';

const byKind = new Map(FACT_DEFINITIONS.map(fact => [fact.kind, fact]));
const manual = FACT_DEFINITIONS.flatMap(fact => {
  if (!fact.sources.manual) return [];
  const bases = fact.manual ? [fact] : (fact.inputKinds ?? []).map(kind => byKind.get(kind)).filter(base => base?.manual);
  const capabilities = fact.receipt ? [fact.receipt] : bases.map(base => ({ validate: base.manual.validate }));
  return capabilities.map(capability => ({ formKey: fact.sources.manual.formKey,
    readers: [fact.read], sites: ['beta'], ...capability }));
});
export const BETA_SOURCE_CATALOG = createSourceCatalog({ manual });
