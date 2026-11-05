import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { rosterKeys } from '#server/engine/rules/adapters/fact-readers/timing.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalOwner } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { acceptedFact } from '#server/engine/rules/adapters/fact-readers/common.mjs';

function placement(room, key) {
  const { playerId } = keyObject(key), owner = canonicalOwner(room, 'placements', playerId);
  if (owner?.authority === 'human' && owner.value === null) return unknown('human_cleared', 'human');
  const rank = (room.current?.rankings ?? []).indexOf(playerId) + 1;
  if (rank) {
    if (room.current.rankings.filter(id => id === playerId).length > 1) return conflict('duplicate_placement', 'rankings');
    return known(rank, owner?.authority ?? 'rankings');
  }
  if (owner?.authority === 'human') return unknown('human_placement_missing', 'human');
  return acceptedFact(room, room.current?.ingestSettlementLedger?.acceptedFacts?.placements?.[playerId], value => integer(value, 1, 8));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '最终名次', key: { playerId: playerField('选手') },
    value: { rank: field('integer', '最终名次', { min: 1, max: 8 }) }, project: value => value.rank }),
  ...{"kind":"placement.final","scope":"player","shape":{"rank":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"public","sources":{"manual":{"formKey":"placement-final","authority":"judge"},"ingest":{"claimKinds":["placement.final"],"sections":["placements"]}},"merge":"humanOverAuto"},
  read: placement, keys: rosterKeys, sourceModule: import.meta.url,
});
