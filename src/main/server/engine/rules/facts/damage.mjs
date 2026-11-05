/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { damage, damageKeys } from '#server/engine/rules/adapters/fact-readers/hedgehog-damage.mjs';

export default defineFact({
  ...{"kind":"damage","scope":"event","shape":{"playerId":"player","gameRound":"integer|null","damage":"integer|null"},"boundary":"combatResult","coverage":"damage","visibility":"judge","sources":{"manual":{"formKey":"damage","authority":"judge"},"ingest":{"claimKinds":["battle.damage"],"sections":["battles"]}},"merge":"humanOverAuto"},
  read: damage, keys: damageKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('damage'),
});
