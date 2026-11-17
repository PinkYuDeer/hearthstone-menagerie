import { eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
/** Re-evaluate a recorded entry observation from physical facts, never score
 * projections. Source: user D4/D5, first-game symbiosis begins in round nine. */
import { KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { canonicalOwner } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export function symbiosisEntryAlivePlayerIds(room, facts = createRoomFacts(room)) {
  const decision = room.current?.records?.decisions?.godBinding;
  const god = decision ? { alivePlayerIds: decision.alivePlayerIds, boundAtGameRound: decision.gameRound } : room.current?.god;
  if (!Array.isArray(god?.alivePlayerIds)) return null;
  const saved = new Set(god.alivePlayerIds);
  const entryRound = god.boundAtGameRound ?? KERNEL_PARAMS.symbiosisFirstRound - 1;
  // deriveScores also exposes projected puffer casualties. Those are rule
  // conclusions, not evidence that somebody physically died before entry.
  const physical = facts.withProjection({ eliminations: [], placements: [], terminal: null });
  return (room.roster.players ?? []).filter(({ id }) => {
    const death = physical.get('eliminationRound', { playerId: id });
    if (death.state !== 'known') return saved.has(id);
    // An unowned persisted scalar is not evidence of a later correction.
    // Current human ownership/manual facts and current automatic physical facts
    // carry their authority through the fact reader; an independent real kill
    // can also qualify the scalar without inventing who originally wrote it.
    const owner = canonicalOwner(room, 'eliminations', id);
    const humanFact = death.source === 'human' && (eliminationValues(room)[id] == null
      || death.refs?.some(ref => ref.identity?.factId != null)
      || owner?.authority === 'human' && owner.value === eliminationValues(room)[id]);
    const current = humanFact || death.source === 'automatic'
      || physical.observe('kill', undefined, { victimId: id }).items.some(row => row.state === 'known' && row.value.lethal);
    return current ? death.value >= entryRound : saved.has(id);
  }).map(({ id }) => id);
}
