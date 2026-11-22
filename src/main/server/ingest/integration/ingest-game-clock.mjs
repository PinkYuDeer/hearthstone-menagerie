import { currentSourceClock } from '#server/engine/rules/facts/game-clock.mjs';

const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const phases = new Set(['recruit', 'combat', 'complete']);
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;

/** Apply the aggregator's single public game.clock fact. Call with the parsed
 * fact, inside the website room-event transaction before skill evaluation.
 * A complete phase closes timing only; it proves no placement or final score. */
export function ingestGameClock(state, fact) {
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
  if (state?.version !== 2 || state.roomRound !== fact.roomRound || state.gameUuid !== fact.gameUuid) return false;
  if (revision <= (state.gameClockRevision ?? 0)) return false;
  state.gameClock = fact.type === 'review' || !value.available ? null
    : { gameRound: value.gameRound, phase: value.phase, evidenceFactId: value.evidenceFactId };
  state.gameClockBinding = { roomRound: fact.roomRound, gameUuid: fact.gameUuid };
  state.gameClockRevision = revision;
  return true;
}

/** No journal, display-stage, selected skill round or historical fallback. */
export const currentIngestGameClock = currentSourceClock;
