import { RoomEngine } from '#server/engine/room/engine.mjs';

/** Test-only engine entry. Stage 08 switched the whole suite to the command
 * layer; the old engine is only kept for direct-oracle tests until task 4. */
export function createTestEngine(state = {}, options = {}) {
  return new RoomEngine(state, options);
}
