/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { pufferPlacement, rosterKeys } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  ...{"kind":"puffer.preExplosionPlacement","scope":"event","shape":{"rankings":"player[]"},"boundary":"lethalCombat","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"puffer-board","authority":"judge"},"ingest":{"claimKinds":["leaderboard.snapshot","placement.final"],"sections":["players","placements"]}},"merge":"humanOverAuto"},
  read: pufferPlacement, keys: rosterKeys, sourceModule: import.meta.url,
});
