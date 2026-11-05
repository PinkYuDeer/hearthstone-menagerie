/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { recruitBoard, recruitKeys } from '#server/engine/rules/adapters/fact-readers/boards.mjs';

export default defineFact({
  ...{"kind":"board.recruitStart","scope":"turn","shape":{"players":[{"playerId":"player","place":"integer","health":"integer"}]},"boundary":"recruitStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"lion-board","authority":"judge"},"ingest":{"claimKinds":["leaderboard.snapshot"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: recruitBoard, keys: recruitKeys, sourceModule: import.meta.url,
});
