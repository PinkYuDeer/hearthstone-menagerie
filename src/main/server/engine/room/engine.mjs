/** Minimal new command container; business commands are registered in steps 5–12.
 * It neither subclasses nor delegates to the retired TournamentEngine. */
import { initializeEngine, restoreEngine, snapshotEngine, queryRoom, querySession,
  runCommand } from '#server/engine/room/command.mjs';
export { RoomError } from '#server/engine/room/authority.mjs';

export class RoomEngine {
  constructor(state = {}, options = {}) {
    initializeEngine(this, options);
    restoreEngine(this, state);
  }
  action(id, token, payload = {}, capability = null) { return runCommand(this, id, token, payload, capability); }
  serialize() { return snapshotEngine(this); }
  restore(state) { restoreEngine(this, state); }
  session(token) { return querySession(this, token); }
  getPrivateRoom(id) { return queryRoom(this, id, null, true); }
  getRoom(id, token = null) { return queryRoom(this, id, token); }
  get rooms() { return this.serialize().rooms; }
  get sessions() { return this.serialize().sessions; }
}
