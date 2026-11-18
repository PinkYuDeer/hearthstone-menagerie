import { drawRegistrations } from './draw.mjs';
import { rosterRegistrations } from './roster.mjs';
import { draftRegistrations } from './draft.mjs';
import { setupRegistrations } from './setup.mjs';
import { canReceiveGodSeat } from '#server/engine/room/commands/room-roster.mjs';
import { observationRegistrations } from './observations.mjs';
import { battleRegistrations } from './battles.mjs';
import { reviewRegistrations } from './reviews.mjs';
import { settlementRegistrations } from './settlements.mjs';
import { placementRegistrations } from './placements.mjs';
import { inputRegistrations } from './ability-inputs.mjs';
import { executionRegistrations } from './execution.mjs';
import { declarationRegistrations } from './declarations.mjs';
import { selectionRegistrations } from './selections.mjs';
import { pageDisplay } from './display.mjs';
import { pagePhaseControl, waiverRegistrations } from './phase-control.mjs';
import { factRegistrations } from './fact-registrations.mjs';

/** A viewer gets three projections, never the underlying record or another viewer's action list.
 * @param {import('./public-page.js').PageViewer} viewer
 * @returns {import('./public-page.js').PublicRoomPage} */
export function roomPage(room, viewer, offer, options, lookupCommand) {
  if (room.meta.phase === 'draw') {
    const at = options.now?.() ?? new Date().toISOString();
    const simulated = options.demoAnimalRefreshEnabled ? options.demoAnimalRefreshNow?.() : undefined;
    options = { ...options, now: () => at, ...(simulated !== undefined && { demoAnimalRefreshNow: () => simulated }) };
  }
  const control = pagePhaseControl(room, viewer, options, lookupCommand);
  if (offer('transfer_god') && room.meta.phase !== 'finished') {
    const candidates = room.roster.judges.filter(person => person.name !== room.roster.god?.name && canReceiveGodSeat(room, person.name));
    if (candidates.length) control.actions = candidates.map(({ id, name }) => ({ id: `transfer:${id}`, title: `移交上帝身份给${name}`,
      confirmation: `将上帝积分席位交给${name}，已得积分保留。确认移交？`, command: { type: 'transfer_god', payload: { judgeName: name } } }));
  }
  const observations = observationRegistrations(room, viewer, offer, options);
  const registrations = [
    ...rosterRegistrations(room, viewer, offer, options),
    ...setupRegistrations(room, viewer, offer, options),
    ...draftRegistrations(room, viewer, offer, options),
    ...drawRegistrations(room, viewer, offer, options),
    ...selectionRegistrations(room, viewer, offer, options),
    ...declarationRegistrations(room, viewer, offer, options),
    ...executionRegistrations(room, viewer, offer, options),
    ...inputRegistrations(room, viewer, offer, options),
    ...settlementRegistrations(room, viewer, offer, options, lookupCommand),
    ...battleRegistrations(room, viewer, offer, options),
    ...reviewRegistrations(room, viewer, offer, options),
    ...placementRegistrations(room, viewer, offer),
    ...observations,
    ...factRegistrations(room, offer, observations),
    ...waiverRegistrations(room, viewer, control, lookupCommand, options),
  ];
  return { display: pageDisplay(room, viewer, options), registrations, control };
}
