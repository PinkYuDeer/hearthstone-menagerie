/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { tribeCount, tribeKeys } from '#server/engine/rules/adapters/fact-readers/combat.mjs';

export default defineFact({
  ...{"kind":"tribe.count","scope":"turnPlayer","shape":{"selfCount":"integer","opponentCount":"integer"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"peacock-counts","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["battles","combatOpenings","buildObservations"]}},"merge":"humanOverAuto"},
  read: tribeCount, keys: tribeKeys, sourceModule: import.meta.url,
});
