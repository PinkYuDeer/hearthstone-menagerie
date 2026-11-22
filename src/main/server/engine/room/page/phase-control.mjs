import { missingDeclarations } from '#server/engine/room/commands/pregame.mjs';
import { missingPickConfirmations } from '#server/engine/room/commands/draft.mjs';
import { mayAuthorize, phaseRefusal, RoomError } from '#server/engine/room/authority.mjs';
import { afterArchive, finishTarget, lastLifecycle, missingPostgameDeclarations, PhaseBlocked } from '#server/engine/room/commands/phase-gates.mjs';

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
 * @param {(type: string) => { validate?: (room: DraftRoom, input: { type: string },
 * context: {actor: PageViewer, options: ReadOptions, at?: string}) => unknown } | undefined} lookupCommand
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

/** An explicit, named waiver is a separate judge action. Never turn the default Next button into an opt-out.
 * @returns {import('./public-page.js').PageRegistration[]} */
export function waiverRegistrations(room, viewer, control, lookupCommand, options) {
  if (viewer.role !== 'judge' || control.command || !control.blockers.length) return [];
  const stage = room.meta.phase;
  if (!['pregame', 'pick', 'postgame'].includes(stage)) return [];
  const type = forward[stage].type;
  const key = { pick: 'skipPickReadyPlayerIds', pregame: 'skipPregamePlayerIds', postgame: 'skipPostgamePlayerIds' }[stage];
  const missing = stage === 'pick' ? missingPickConfirmations(room) : (stage === 'pregame'
    ? missingDeclarations(room) : missingPostgameDeclarations(lastLifecycle(room))).map(row => row.content.ownerId);
  const ids = [...new Set(missing)];
  if (!ids.length) return [];
  const payload = { [key]: ids };
  const command = lookupCommand(type);
  if (!command || !mayAuthorize(command, viewer, payload) || phaseRefusal(command, stage)) return [];
  try { command.validate(room, { type, ...payload }, { actor: viewer, options }); }
  catch (error) {
    if (error instanceof RoomError && error.status < 500) return [];
    throw error;
  }
  const people = [...room.roster.players, room.roster.god].filter(Boolean);
  const names = ids.map(id => people.find(person => person.id === id)?.name ?? id).join('、');
  const title = stage === 'pick' ? '确认未就绪名单并继续' : '确认未发动名单并继续';
  return [{ id: `waive:${stage}`, kind: 'review', title, status: 'available', form: { type: 'object', properties: {} },
    subject: {}, blocking: null, command: { type, payload }, confirmation: `${title}：${names}。` }];
}
