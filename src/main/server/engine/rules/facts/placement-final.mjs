/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { placement, rosterKeys } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  ...{"kind":"placement.final","scope":"player","shape":{"rank":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"public","sources":{"manual":{"formKey":"placement-final","authority":"judge"},"ingest":{"claimKinds":["placement.final"],"sections":["placements"]}},"merge":"humanOverAuto"},
  read: placement, keys: rosterKeys, sourceModule: import.meta.url,
});
