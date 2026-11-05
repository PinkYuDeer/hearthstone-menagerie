const phases = new Set(['recruit', 'combat', 'complete']);
const interrupted = new Set(['coverage_gap', 'session_interrupted', 'spectator_ended', 'role_changed', 'perspective_changed']);
const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const ownerId = context => {
  const owner = Object.hasOwn(context, 'perspectiveOwner') ? context.perspectiveOwner
    : context.localPlayerId ?? context.localPlayer;
  return owner && typeof owner === 'object' ? owner.playerId ?? owner.gamePlayerId : owner;
};

/** Public boundary only: a private board's contents never enter this claim.
 * An interruption is also an observation; it revokes this source's old phase
 * until a later reliable semantic boundary is observed. */
export function clockObservation(event, context = {}) {
  const p = event.payload ?? {}, subjectPlayerId = ownerId(context);
  if (subjectPlayerId == null) return null;
  const invalid = () => ({ subjectPlayerId, requestId: 'clock:invalidate',
    value: { available: false, gameRound: null, phase: null } });
  if (interrupted.has(event.kind)) return invalid();
  let phase;
  if (event.kind === 'round_changed') phase = event.phase;
  else if (event.kind === 'player_snapshot' && p.boundary === 'round_start') phase = 'recruit';
  else if (event.kind === 'player_snapshot' && ['combat_start', 'lethal_combat'].includes(p.boundary)) phase = 'combat';
  else if (event.kind === 'board_snapshot' && p.trigger === 'combat_setup_complete') phase = 'combat';
  else if (event.kind === 'combat_start_protection'
      && ['combat_phase_start', 'combat_started_marker', 'combat_setup_complete'].includes(p.trigger)) phase = 'combat';
  else if (event.kind === 'game_ended') {
    if ((context.localRole ?? context.role) !== 'player') return invalid();
    phase = 'complete';
  }
  else return null;
  if (!round(event.gameRound) || !phases.has(phase) || event.phase !== phase
      || p.round !== undefined && p.round !== event.gameRound
      || ['coverage_gap', 'unknown'].includes(p.quality ?? event.evidence?.quality)
      || p.complete === false || event.evidence?.complete === false) return invalid();
  return { subjectPlayerId, requestId: `clock:${phase}`,
    value: { available: true, gameRound: event.gameRound, phase } };
}

export function clockProgress(value) {
  return round(value?.gameRound) && phases.has(value?.phase)
    ? value.gameRound * 4 + ({ recruit: 1, combat: 2, complete: 3 }[value.phase]) : 0;
}

/** Same-source ordering is sourceSeq, never HTTP order or local wall time.
 * A late record of an older boundary cannot revive a stale phase. */
export function sourceClockState(claims) {
  const observations = claims.filter(claim => claim.kind === 'game.clock'
    && Number.isSafeInteger(claim.sourceSeq) && claim.sourceSeq >= 1)
    .sort((a, b) => b.sourceSeq - a.sourceSeq);
  const latest = observations[0] ?? null;
  const frontier = observations.filter(claim => claim.value?.available === true && claim.value.phase !== 'complete')
    .sort((a, b) => clockProgress(b.value) - clockProgress(a.value) || b.sourceSeq - a.sourceSeq)[0] ?? null;
  const latestValues = new Set(observations.filter(claim => claim.sourceSeq === latest?.sourceSeq)
    .map(claim => JSON.stringify(claim.value)));
  const current = latest?.value?.available === true && clockProgress(latest.value)
    && latestValues.size === 1 && clockProgress(latest.value) >= clockProgress(frontier?.value) ? latest : null;
  return { latest, frontier, current };
}
