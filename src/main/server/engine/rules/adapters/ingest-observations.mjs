const combatStartQualities = new Set(['complete', 'observed_complete', 'combat_setup_complete',
  'observed_setup_boundary', 'log_local_binding', 'manual_identity_binding']);

export const isCombatStartObservation = record => record.phase === 'combat'
  && record.value?.trigger === 'combat_setup_complete' && combatStartQualities.has(record.value.quality)
  && record.value.complete !== false;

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
