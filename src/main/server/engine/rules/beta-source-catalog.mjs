/** Fact-owned schemas and source contracts generate the beta registration catalog. */
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { EXTRACTOR_CAPABILITIES } from '#server/ingest/service/extractors.mjs';
import { createEvidenceRuleReader } from '#server/ingest/service/evidence-rules.mjs';
import { createSourceCatalog } from '#server/engine/rules/source-catalog.mjs';

const byKind = new Map(FACT_DEFINITIONS.map(fact => [fact.kind, fact]));
const manual = FACT_DEFINITIONS.flatMap(fact => {
  if (!fact.sources.manual) return [];
  const bases = fact.manual ? [fact] : (fact.inputKinds ?? []).map(kind => byKind.get(kind)).filter(base => base?.manual);
  const capabilities = fact.receipt ? [fact.receipt] : bases.map(base => ({ validate: base.manual.validate }));
  return capabilities.map(capability => ({ formKey: fact.sources.manual.formKey,
    readers: [fact.read], sites: ['beta'], ...capability }));
});
const ingest = FACT_DEFINITIONS.filter(fact => fact.sources.ingest).map(fact => ({
  readers: [fact.read], sites: ['beta'], producer: EXTRACTOR_CAPABILITIES, read: createEvidenceRuleReader,
  claimKinds: fact.sources.ingest.claimKinds ?? [], sections: fact.sources.ingest.sections ?? [],
}));
export const BETA_SOURCE_CATALOG = createSourceCatalog({ manual, ingest });
