/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { darkGiftCount, darkGiftKeys } from '#server/engine/rules/adapters/fact-readers/boards.mjs';

export default defineFact({
  ...{"kind":"darkGift.count","scope":"player","shape":{"used":"integer","closed":"boolean","fromRound":"integer","throughRound":"integer"},"boundary":"effectWindow","coverage":"selections","visibility":"owner_private","sources":{"manual":{"formKey":"dark-gifts","authority":"judge"},"ingest":{"sections":["selections"]}},"merge":"humanOverAuto"},
  read: darkGiftCount, keys: darkGiftKeys, sourceModule: import.meta.url,
});
