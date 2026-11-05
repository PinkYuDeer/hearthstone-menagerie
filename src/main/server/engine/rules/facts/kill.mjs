/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { kill, combatKeys, metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';

export default defineFact({
  ...{"kind":"kill","scope":"event","shape":{"killerId":"player","victimId":"player","gameRound":"integer","lethal":"boolean"},"boundary":"combatResult","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto"},
  read: kill, keys: combatKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('kills'),
});
