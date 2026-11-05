/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { minionPlay, minionKeys } from '#server/engine/rules/adapters/fact-readers/boards.mjs';

export default defineFact({
  ...{"kind":"minion.play","scope":"turnPlayer","shape":{"present":"boolean","count":"integer","cannotPlay":"boolean"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"minion-board","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["combatOpenings"]}},"merge":"humanOverAuto"},
  read: minionPlay, keys: minionKeys, sourceModule: import.meta.url,
});
