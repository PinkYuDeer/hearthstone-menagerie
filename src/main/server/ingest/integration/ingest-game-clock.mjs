const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const phases = new Set(['recruit', 'combat', 'complete']);
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;

/** Apply the aggregator's single public game.clock fact. Call with the parsed
 * fact, inside the website room-event transaction before skill evaluation.
 * A complete phase closes timing only; it proves no placement or final score. */
export function ingestGameClock(formal, fact) {
  if (fact?.kind !== 'game.clock') return false;
  const value = fact.value, revision = fact.event?.roomRev;
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !['available', 'gameRound', 'phase', 'evidenceFactId'].includes(key))
      || typeof value.available !== 'boolean' || fact.gameRound !== null
      || !Number.isSafeInteger(revision) || revision < 1
      || value.available && (!round(value.gameRound) || !phases.has(value.phase) || !text(value.evidenceFactId))
      || !value.available && (value.gameRound !== null && !round(value.gameRound)
        || value.phase !== null && !phases.has(value.phase)
        || (value.gameRound === null) !== (value.phase === null)
        || value.evidenceFactId !== null && !text(value.evidenceFactId))) throw new Error('invalid_ingest_game_clock');
  if (formal?.version !== 2 || formal.roomRound !== fact.roomRound || formal.gameUuid !== fact.gameUuid) return false;
  if (revision <= (formal.gameClockRevision ?? 0)) return false;
  formal.gameClock = fact.type === 'review' || !value.available ? null
    : { gameRound: value.gameRound, phase: value.phase, evidenceFactId: value.evidenceFactId };
  formal.gameClockBinding = { roomRound: fact.roomRound, gameUuid: fact.gameUuid };
  formal.gameClockRevision = revision;
  return true;
}

/** No journal, display-stage, selected skill round or historical fallback. */
export function currentIngestGameClock(room) {
  const formal = room?.observationInputs?.formal, binding = formal?.gameClockBinding, clock = formal?.gameClock;
  if (formal?.version !== 2 || formal.roomRound !== room.roundNumber || !text(formal.gameUuid)
      || binding?.roomRound !== formal.roomRound || binding?.gameUuid !== formal.gameUuid
      || !Number.isSafeInteger(formal.gameClockRevision) || formal.gameClockRevision < 1
      || !clock || !round(clock.gameRound) || !phases.has(clock.phase) || !text(clock.evidenceFactId)) return null;
  return { gameRound: clock.gameRound, phase: clock.phase, evidenceFactId: clock.evidenceFactId };
}
