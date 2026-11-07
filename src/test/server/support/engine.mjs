import { TournamentEngine } from '#server/engine/tournament.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';

/** Test-only engine entry. ZOO_TEST_ENGINE=room selects the new command layer
 * during stages 02–07; stage 08 removes the switch with the old engine. */
export function createTestEngine(state = {}, options = {}) {
  return process.env.ZOO_TEST_ENGINE === 'room'
    ? new RoomEngine(state, options)
    : new TournamentEngine(state, options);
}
