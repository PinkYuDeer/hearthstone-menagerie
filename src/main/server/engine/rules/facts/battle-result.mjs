/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { battleResult, battleKeys, metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';

export default defineFact({
  ...{"kind":"battle.result","scope":"turnPlayer","shape":{"outcome":"win|loss|tie","opponentId":"player"},"boundary":"combatResult","coverage":"battles","visibility":"judge","sources":{"manual":{"formKey":"skill-battle","authority":"judge"},"ingest":{"claimKinds":["battle.result"],"sections":["battles"]}},"merge":"humanOverAuto"},
  read: battleResult, keys: battleKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('battles'),
});
