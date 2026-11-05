import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { rosterKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalOwner } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roundNumber } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { effectiveFactEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { legacyEliminationRound } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';
import { requestAnimal } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';
import { hasManualCoordinates } from '#server/engine/rules/adapters/manual-facts.mjs';
import killFact from '#server/engine/rules/facts/kill.mjs';

export function legacyElimination(room, key) {
  const { playerId, compatibility = false } = keyObject(key), owner = canonicalOwner(room, 'eliminations', playerId);
  // Ownership clears the scalar ingest timing, not independent manual combat
  // records. Ranking/undo actions also create null ownership without deleting a kill.
  const cleared = owner?.authority === 'human' && owner.value === null;
  try {
    const confirmed = room.current?.eliminationRounds?.[playerId];
    const automatic = confirmed != null && combatEliminationTiming(room, playerId)?.authority === 'ingest_auto';
    if (!compatibility && (confirmed == null || automatic)) {
      const deaths = effectiveFactEvents(room).filter(row => row.lethal !== false && row.victimId === playerId
        && (!cleared || human(row)));
      // An automatic scalar cannot bypass human-over-auto or turn unresolved
      // independent death evidence into a known time through the legacy reader.
      if (automatic && !deaths.length) return known(roundNumber(confirmed), 'ingest_auto');
      const elephants = deaths.length ? [] : (room.current?.skills ?? []).filter(row => row.status === 'approved' && !row.automatic
        && row.playerId === playerId && (row.kind ?? row.payload?.mode) !== 'copy' && row.payload?.gameRound != null
        && requestAnimal(room, row) === 'elephant');
      if (cleared && !deaths.length && !elephants.length) return unknown('human_cleared', 'human');
      const rows = deaths.length ? deaths : elephants;
      const manual = rows.filter(human), candidates = manual.length ? manual : rows;
      const readRound = row => {
        const value = roundNumber(deaths.length ? row.gameRound : row.payload.gameRound);
        if (!integer(value)) throw new TypeError('invalid_elimination_round');
        return value;
      };
      if (!deaths.length) return mergeRows(candidates, readRound, 'elephant_declarations');
      // D4 resolves different death rounds by their earliest time. mergeRows still
      // checks evidence status and human authority before returning that value.
      return mergeRows(candidates, () => Math.min(...candidates.map(readRound),
        ...(automatic ? [roundNumber(confirmed)] : [])), 'combatEvents');
    }
    const value = legacyEliminationRound(room, playerId);
    return value == null ? unknown('elimination_round_missing') : known(value,
      room.current?.eliminationRounds?.[playerId] != null ? owner?.authority ?? 'eliminationRounds' : 'combat_or_elephant');
  } catch { return conflict('elimination_round_invalid'); }
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '实际淘汰回合', key: { playerId: playerField('淘汰选手') },
    value: { gameRound: roundField('实际淘汰回合') }, project: value => value.gameRound }),
  ...{"kind":"eliminationRound","scope":"player","shape":{"gameRound":"integer"},"boundary":"elimination","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"elimination-round","authority":"judge"},"ingest":{"claimKinds":["elimination.round"],"sections":["eliminations"]}},"merge":"humanOverAuto"},
  read(room, key, context) {
    if (key.compatibility === true) return legacyElimination(room, key);
    // A correction may move a death to another turn. Its replaced physical
    // coordinates must not survive through the legacy timing fallback.
    const eliminationRounds = { ...room.current?.eliminationRounds };
    for (const [playerId, round] of Object.entries(room.current?.pufferfishAutomaticEliminations ?? {})) {
      if (eliminationRounds[playerId] === round && canonicalOwner(room, 'eliminations', playerId)?.authority !== 'human')
        delete eliminationRounds[playerId];
    }
    const physicalRoom = { ...room, current: { ...room.current, eliminationRounds,
      combatEvents: effectiveFactEvents(room, context).filter(row => !hasManualCoordinates(room, killFact, row)) } };
    const existing = legacyElimination(physicalRoom, key);
    if (existing.reason === 'human_cleared') return existing;
    const explicit = physicalRoom.current.eliminationRounds?.[key.playerId];
    if (explicit != null && existing.source !== 'ingest_auto') return existing;
    const deaths = context.observe('kill', whole(), { victimId: key.playerId });
    const disputed = deaths.items.find(row => row.state === 'conflict');
    if (disputed) return disputed;
    const unavailable = deaths.items.find(row => row.state !== 'known');
    if (unavailable) return unavailable;
    const confirmed = deaths.items.filter(row => row.state === 'known' && row.value.lethal === true);
    if (!confirmed.length) return existing;
    const rounds = confirmed.map(row => row.value.gameRound);
    if (existing.state === 'known' && !(existing.source === 'ingest_auto' && confirmed.some(row => row.source === 'human')))
      rounds.push(existing.value);
    return known(Math.min(...rounds), confirmed.some(row => row.source === 'human') ? 'human' : 'kill',
      { refs: confirmed.flatMap(row => row.refs) });
  }, keys: rosterKeys, sourceModule: import.meta.url,
});
