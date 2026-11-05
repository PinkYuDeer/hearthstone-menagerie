/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { tavernUpgrade, upgradeKeys } from '#server/engine/rules/adapters/fact-readers/tavern.mjs';

export default defineFact({
  ...{"kind":"tavern.upgrade","scope":"turnPlayer","shape":{"upgraded":"boolean","fromTier":"integer|null","toTier":"integer|null"},"boundary":"recruitToCombat","coverage":"activities","visibility":"judge","sources":{"manual":{"formKey":"upgrade","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["players","activities"]}},"merge":"humanOverAuto"},
  read: tavernUpgrade, keys: upgradeKeys, sourceModule: import.meta.url,
});
