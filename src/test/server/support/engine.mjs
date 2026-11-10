import { RoomEngine } from '#server/engine/room/engine.mjs';

/** Test-only engine entry. Since stage 08 every test runs on the command layer;
 * the old engine was deleted in stage 08 task 4. */
export function createTestEngine(state = {}, options = {}) {
  return new RoomEngine(state, options);
}
