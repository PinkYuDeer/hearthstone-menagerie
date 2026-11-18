import { RoomEngine } from '#server/engine/room/engine.mjs';
import { observationReferences } from '#server/engine/room/records/observation-sources.mjs';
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
    revision: id => engine.roomRevision(id),
    // Draw pages depend on the clock, so the viewer projection is read fresh each time.
    page: (id, token = null) => engine.getRoomPage(id, token),
    privateRoom: id => read(id, 'private', () => engine.getPrivateRoom(id)),
  };
}

/** Export only explicit referenced documents for a fresh test repository, never room caches. */
export function observationDocuments(engine) {
  const repository = engine.options.observationRepository, documents = [], seen = new Set();
  for (const room of Object.values(engine.roomStates())) for (const reference of observationReferences(room)) {
    const key = `${reference.kind}:${reference.documentHash}`;
    if (seen.has(key)) continue;
    const document = repository.resolve(reference);
    if (!document) throw new TypeError('Referenced observation source is missing from the test repository');
    documents.push(document); seen.add(key);
  }
  return documents;
}
