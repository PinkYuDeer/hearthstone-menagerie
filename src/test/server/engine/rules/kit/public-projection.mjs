/** Test adapter over the production public-room boundary.
 *
 * Rule scenarios are room records, not live HTTP rooms; this module only maps
 * the scenario viewer shape onto the same viewer fields publicRoom accepts.
 * Never a substitute redactor: every privacy assertion runs the real
 * production projection. */
import { publicRoom } from '#server/engine/room/public-room.mjs';

export function projectPublicRoom(room, viewer = {}, _derivation, options = {}) {
  return publicRoom(room, { role: viewer.isJudge === true ? 'judge' : 'observer',
    playerId: viewer.playerId ?? null, token: viewer.token ?? null }, options);
}
