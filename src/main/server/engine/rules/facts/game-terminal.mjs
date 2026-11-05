/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { terminal, terminalKeys } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  ...{"kind":"game.terminal","scope":"game","shape":{"kind":"rules|clock|manualEarlyEnd|acceptedEarlyEnd","gameRound":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"early-game-end","authority":"judge"},"ingest":{"claimKinds":["game.ended","player.ended","game.clock"],"sections":["boundaries","players"]}},"merge":"humanOverAuto"},
  read: terminal, keys: terminalKeys, sourceModule: import.meta.url,
});
