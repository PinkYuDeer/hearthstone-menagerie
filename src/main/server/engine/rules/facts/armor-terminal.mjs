/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { terminalArmor, terminalArmorKeys } from '#server/engine/rules/adapters/fact-readers/terminal-armor.mjs';

export default defineFact({
  ...{"kind":"armor.terminal","scope":"player","shape":{"armor":"integer","gameRound":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"terminal-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: terminalArmor, keys: terminalArmorKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('armor'),
});
