import { mayAuthorize, phaseRefusal, RoomError } from '#server/engine/room/authority.mjs';
import { afterArchive, finishTarget, lastLifecycle, PhaseBlocked } from '#server/engine/room/commands/phase-gates.mjs';

/** @typedef {import('./public-page.js').PhaseControl} PhaseControl */
/** @typedef {import('./public-page.js').PageViewer} PageViewer */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {{ now?: () => string }} ReadOptions */

// Only the ordinary forward action. Never waive an unconfirmed list, abandon a game or choose overtime here.
/** @type {Partial<Record<DraftRoom['meta']['phase'], {
 * type: string, next: NonNullable<PhaseControl['next']> | ((room: DraftRoom, options: ReadOptions) => PhaseControl['next'])
 * }>>} */
const forward = {
  lobby: { type: 'draw', next: 'draw' },
  draw: { type: 'advance', next: 'pregame' },
  // The last stage_draft registration opens pick. advance itself explains why there's no separate button.
  ban: { type: 'advance', next: 'pick' },
  pick: { type: 'advance', next: 'pregame' },
  pregame: { type: 'start_game', next: 'playing' },
  playing: { type: 'finish_game', next: (room, options) => finishTarget(lastLifecycle(room), options) },
  postgame: { type: 'prepare_settlement', next: 'settlement' },
  settlement: { type: 'confirm_settlement', next: room => afterArchive(room.games.length + 1, room.meta.plannedGames) },
};

/** Read-only: this calls the command's actual validator, never its write/advance hook or the rule derivation.
 * @param {DraftRoom} room
 * @param {PageViewer} viewer Already authenticated for this room, not a client-supplied role.
 * @param {ReadOptions | undefined} options
 * @param {(type: string) => { validate?: import('../records/room-record-types.js').DraftCommandCallback } | undefined} lookupCommand
 * @returns {PhaseControl} */
export function pagePhaseControl(room, viewer, options = {}, lookupCommand) {
  const step = forward[room.meta.phase];
  const definition = step && lookupCommand(step.type);
  const empty = { next: null, command: null, blockers: [] };
  if (!step || !definition?.validate) return empty;
  const input = { type: step.type };
  if (!mayAuthorize(definition, viewer, input)) return empty;
  const refused = phaseRefusal(definition, room.meta.phase);
  if (refused) return { ...empty, blockers: [refused] };
  /** @type {PhaseControl['next']} */
  let next = null;
  try {
    next = typeof step.next === 'function' ? step.next(room, options) : step.next;
    const at = room.meta.phase === 'draw' ? options.now?.() ?? new Date().toISOString() : undefined;
    definition.validate(room, input, { actor: viewer, options, at });
  } catch (error) {
    if (!(error instanceof RoomError) || error.status >= 500) throw error;
    if (error.status === 403) return empty;
    return { next, command: null, blockers: error instanceof PhaseBlocked ? error.blockers : [error.message] };
  }
  return { next, command: { type: step.type, payload: {} }, blockers: [] };
}
