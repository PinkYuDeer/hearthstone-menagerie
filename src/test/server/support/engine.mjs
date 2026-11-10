import { RoomEngine } from '#server/engine/room/engine.mjs';
import { readonly } from '#server/engine/room/command.mjs';

/** Test-only engine entry. Since stage 08 every test runs on the command layer;
 * the old engine was deleted in stage 08 task 4. */
export function createTestEngine(state = {}, options = {}) {
  return new RoomEngine(state, options);
}

/**
 * Reads cached by the stored room record and the session table. Commands replace
 * both, never edit them in place, so an unchanged pair means an unchanged view.
 * Cached views are frozen: a test that edits one fails instead of corrupting
 * later reads.
 */
export function roomReader(engine) {
  const views = new Map();
  const read = (id, slot, load) => {
    const record = engine.roomState(id), sessions = engine.sessionStates();
    if (!record) return load(); // the real read reports the missing room
    const key = `${id}\0${slot}`, hit = views.get(key);
    if (hit?.record === record && hit.sessions === sessions) return hit.view;
    const view = readonly(load());
    views.set(key, { record, sessions, view });
    return view;
  };
  return {
    revision: id => engine.roomState(id)?.revision ?? engine.getPrivateRoom(id).revision,
    room: (id, token = null) => read(id, `public:${token}`, () => engine.getRoom(id, token)),
    privateRoom: id => read(id, 'private', () => engine.getPrivateRoom(id)),
  };
}
