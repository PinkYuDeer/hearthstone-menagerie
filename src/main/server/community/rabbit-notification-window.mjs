import { effectiveCombatEvents, isEffectiveCombatRecord } from "#server/ingest/combat/ingest-combat-state.mjs";
import { formalPlayerEvidenceStreams } from "#server/engine/formal/formal-shared-player-evidence.mjs";
import { currentIngestGameClock } from "#server/ingest/integration/ingest-game-clock.mjs";

const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;

/** Match numbers and declaration choices are not clocks. Only accepted facts
 * about the current game can open a rabbit receipt window. */
export function trustedTavernRound(room, projections = []) {
  if (room?.formalCompanion?.version === 2) return currentIngestGameClock(room)?.gameRound ?? null;
  const rounds = [];
  for (const stream of formalPlayerEvidenceStreams(room, projections, { allowObservationGaps: true })) {
    for (const fact of stream.journal) {
      const event = fact.payload;
      if (round(event.gameRound) && ['recruit', 'combat', 'complete'].includes(event.phase)
          && (event.data.round === undefined || event.data.round === event.gameRound)) rounds.push(event.gameRound);
    }
  }
  // Judge-approved actual battle and elimination records are also authoritative
  // in rooms which do not have a companion. Pending reports never advance time.
  for (const event of effectiveCombatEvents(room)) if (event.status !== 'rejected' && event.status !== 'pending' && round(event.gameRound)) rounds.push(event.gameRound);
  for (const report of (room.current?.battleReports ?? []).filter(isEffectiveCombatRecord)) if (report.status === 'approved' && round(report.gameRound)) rounds.push(report.gameRound);
  for (const value of Object.values(room.current?.eliminationRounds ?? {})) if (round(value)) rounds.push(value);
  return rounds.length ? Math.max(...rounds) : null;
}

/** Shared authority/projection contract. A receipt is optional for progression;
 * execution restrictions and separately required evidence keep their own rules. */
export function rabbitReceiptWindow(room, request, { roleId = request.effectiveRoleId ?? request.payload?.copiedRoleId ?? request.roleId, gameRound = trustedTavernRound(room) } = {}) {
  if (Number(roleId) !== 9 || (request.kind ?? request.payload?.mode) === 'copy') return null;
  const lastRound = request.payload?.effectiveRound ?? (round(request.payload?.gameRound) ? request.payload.gameRound + 1 : null);
  const firstRound = round(lastRound) ? lastRound - 1 : null;
  const state = room.phase !== 'playing' ? 'closed' : !round(gameRound) || firstRound === null ? 'unknown'
    : gameRound < firstRound ? 'upcoming' : gameRound > lastRound ? 'expired' : 'active';
  return { kind: 'rabbit_upgrade', firstRound, lastRound, gameRound: round(gameRound) ? gameRound : null,
    state, receiptRequired: state === 'active', blocksProgress: false };
}

export function rabbitReceiptIsOpen(request) {
  return request.collaboration?.receiptWindow?.receiptRequired !== false;
}
