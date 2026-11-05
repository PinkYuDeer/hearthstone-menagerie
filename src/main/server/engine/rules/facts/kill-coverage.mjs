/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { killCoverage, coverageKeys, coverageFor } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  ...{"kind":"kill.coverage","scope":"game","shape":{"closed":"boolean","complete":"boolean","noTrigger":"boolean"},"boundary":"effectWindow","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat-complete","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto"},
  read: killCoverage, keys: coverageKeys, sourceModule: import.meta.url, readCoverage: coverageFor,
});
