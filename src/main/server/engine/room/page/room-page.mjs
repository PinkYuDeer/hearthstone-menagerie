import { pageDisplay } from './display.mjs';
import { pagePhaseControl } from './phase-control.mjs';
import { factRegistrations } from './fact-registrations.mjs';

/** A viewer gets three projections, never the underlying record or another viewer's action list.
 * @param {import('./public-page.js').PageViewer} viewer
 * @returns {import('./public-page.js').PublicRoomPage} */
export function roomPage(room, viewer, offer, options, lookupCommand) {
  return { display: pageDisplay(room, viewer, options), registrations: factRegistrations(room, offer),
    control: pagePhaseControl(room, viewer, options, lookupCommand) };
}
