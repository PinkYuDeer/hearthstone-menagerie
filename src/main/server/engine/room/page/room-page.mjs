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
  const control = pagePhaseControl(room, viewer, options, lookupCommand);
  const registrations = [
    ...selectionRegistrations(room, viewer, offer, options),
    ...declarationRegistrations(room, viewer, offer, options),
    ...executionRegistrations(room, viewer, offer, options),
    ...inputRegistrations(room, viewer, offer, options),
    ...settlementRegistrations(room, viewer, offer, options, lookupCommand),
    ...reviewRegistrations(room, viewer, offer, options),
    ...placementRegistrations(room, viewer, offer),
    ...factRegistrations(room, offer),
    ...waiverRegistrations(room, viewer, control, lookupCommand, options),
  ];
  return { display: pageDisplay(room, viewer, options), registrations, control };
}
