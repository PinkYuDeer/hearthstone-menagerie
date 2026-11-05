/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { initialArmor, armorKeys } from '#server/engine/rules/adapters/fact-readers/boards.mjs';

export default defineFact({
  ...{"kind":"armor.initial","scope":"game","shape":{"initialArmorByPlayer":"record<player,integer>"},"boundary":"gameStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"hawk-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: initialArmor, keys: armorKeys, sourceModule: import.meta.url,
});
