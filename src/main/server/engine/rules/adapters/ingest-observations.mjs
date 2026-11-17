import { openingPrimary, openingInterrupted, openingRef } from '#server/ingest/rules/ingest-opening-proof.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

const combatStartQualities = new Set(['complete', 'observed_complete', 'combat_setup_complete',
  'observed_setup_boundary', 'log_local_binding', 'manual_identity_binding']);

export const isCombatStartObservation = record => record.phase === 'combat'
  && record.value?.trigger === 'combat_setup_complete' && combatStartQualities.has(record.value.quality)
  && record.value.complete !== false;

/** Associating two observations requires their whole source interval, not just
 * matching interval IDs at its endpoints. Missing IDs cannot prove continuity. */
export function ingestWindowInterrupted(snapshot, source, start, end, intervalId, sections = []) {
  if (intervalId == null) return true;
  return source.rounds.some(round => [...round.players, ...Object.values(round.sections).flat()]
    .some(record => record.seq >= start && record.seq <= end && record.sourceContext?.intervalId !== intervalId))
    || openingInterrupted(snapshot, source, start, end, sections);
}

/** Snapshot records have already passed account binding and fixed-seal checks.
 * Recheck event ownership, physical turn, watermark and continuity for each fact. */
export function ingestObservations(room, snapshot, section, select, { ownView = true } = {}) {
  const rows = [];
  for (const source of snapshot.sources) for (const round of source.rounds)
    for (const record of (section === 'players' ? round.players : round.sections?.[section]) ?? []) {
      // Seals may retain pregame round 0. It is not a played-turn coordinate.
      if (!Number.isSafeInteger(round.round) || round.round < GAME_ROUND_MIN || round.round > GAME_ROUND_MAX) continue;
      if (!openingPrimary(room, snapshot, source, record, round.round, ownView)) continue;
      const observation = select(record, round.round);
      if (!observation) continue;
      const interrupted = openingInterrupted(snapshot, source, record.seq, record.seq, [section]);
      // Sanitization removes malformed payload fields. An invalid explicit
      // round must not become an apparently absent (and therefore optional) one.
      const reason = interrupted ? 'source_interrupted'
        : record.missing?.includes('round:invalid') ? 'source_round_incomplete' : null;
      rows.push({ ...observation, ...(reason ? { state: 'unknown', value: null, partial: null, reason } : {}),
        sourceId: source.sourceId, seq: record.seq,
        refs: [{ source: 'automatic', authority: 'automatic', identity: openingRef(source, record),
          evidenceRefs: [{ ...openingRef(source, record), snapshotDigest: snapshot.digest }] }] });
    }
  return rows;
}

/** A pairing identifies a player even when its opponent is a dead player's ghost.
 * Absence of death evidence is not evidence that the opponent is alive. */
export function observedOpponent(room, record, gameRound) {
  const value = record.value, playerId = value?.localPlayerId, opponentId = value?.opponentPlayerId;
  if (record.playerId !== playerId || playerId === opponentId
    || !room.roster.players.some(player => !player.managed && player.id === opponentId)) return null;
  const key = { playerId, gameRound };
  const unresolved = (reason, partial = null) => ({ key, state: 'unknown', value: null, reason, partial });
  if (value.round != null && value.round !== gameRound) return unresolved('opponent_round_mismatch');
  if ((record.missing ?? []).some(issue => /^(localPlayerId|opponentPlayerId|players)([.:])/.test(issue)
    && !/\.(armor|tavernTier):unknown$/.test(issue) && !/\.health:unknown$/.test(issue)))
    return unresolved('opponent_identity_incomplete');
  const opponent = value.players?.find(player => player.playerId === opponentId);
  const dead = opponent && (Number.isFinite(opponent.health) && opponent.health <= 0
    || ['LOST', 'CONCEDED', 'DEAD'].includes(opponent.playState));
  const alive = opponent && (Number.isFinite(opponent.health) && opponent.health > 0
    || ['PLAYING', 'ALIVE'].includes(opponent.playState));
  const ghost = dead ? true : alive ? false : null;
  if (typeof value.ghost === 'boolean' && ghost !== null && value.ghost !== ghost)
    return { key, state: 'conflict', value: null, reason: 'opponent_ghost_disagrees' };
  const confirmed = typeof value.ghost === 'boolean' ? value.ghost : ghost;
  return confirmed === null ? unresolved('opponent_ghost_unproven', { opponentId })
    : { key, state: 'known', value: { opponentId, ghost: confirmed } };
}
