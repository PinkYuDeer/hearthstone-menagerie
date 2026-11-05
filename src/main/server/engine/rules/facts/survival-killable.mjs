/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { survival, survivalKeys } from '#server/engine/rules/adapters/fact-readers/dog-survival.mjs';

export default defineFact({
  ...{"kind":"survival.killable","scope":"turnPlayer","shape":{"killable":"boolean|null","survived":"boolean","hasIceBlock":"boolean|null"},"boundary":"combatResult","coverage":"survival","visibility":"owner_private","sources":{"manual":{"formKey":"survival","authority":"judge"},"ingest":{"claimKinds":["battle.damage"],"sections":["battles","combatOpenings","protections"]}},"merge":"humanOverAuto"},
  read: survival, keys: survivalKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('survival'),
});
