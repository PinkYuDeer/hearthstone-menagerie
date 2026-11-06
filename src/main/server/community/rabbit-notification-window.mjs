import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';

const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;

/** Match numbers and declaration choices are not clocks. Only accepted facts
 * about the current game can open a rabbit receipt window. */
export function trustedTavernRound(room) {
  const physicalClock = readGameClock(room);
  return physicalClock.state === 'known' ? physicalClock.value.gameRound : null;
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
