/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { elimination, rosterKeys } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  ...{"kind":"eliminationRound","scope":"player","shape":{"gameRound":"integer"},"boundary":"elimination","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"elimination-round","authority":"judge"},"ingest":{"claimKinds":["elimination.round"],"sections":["eliminations"]}},"merge":"humanOverAuto"},
  read: elimination, keys: rosterKeys, sourceModule: import.meta.url,
});
