/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { tavernAffordability, affordabilityKeys } from '#server/engine/rules/adapters/fact-readers/tavern.mjs';

export default defineFact({
  ...{"kind":"tavern.affordability","scope":"turnPlayer","shape":{"canUpgrade":"boolean","exceptionAccepted":"boolean","shortfall":"integer|null"},"boundary":"recruitStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"upgrade-affordability","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["affordability","selections"]}},"merge":"humanOverAuto"},
  read: tavernAffordability, keys: affordabilityKeys, sourceModule: import.meta.url,
});
