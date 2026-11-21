import { createIngestStore } from "./store.mjs";
import { createIngestGateway } from "./gateway.mjs";
import { loadIngestConfig } from "./config.mjs";
import { createSourceReducer, SOURCE_REDUCER_VERSION } from "./source-reducer.mjs";
import { createRoomSeals } from "./room-seals.mjs";

/** The capture module of the website process. Its observations live in their own SQLite file; the website resolves
 * membership in-process and is told which room has a new sealed snapshot (`onRoomEvidence`). */
export function createIngestService({ config = loadIngestConfig(), store, resolveCapture, updateAccessSecret,
  onRoomEvidence = () => {}, now = Date.now, scheduleBatch } = {}) {
  const ownsStore = !store;
  store ??= createIngestStore({ path: config.databasePath, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now });
  const seals = createRoomSeals(store);
  const sealed = roomId => { if (roomId) onRoomEvidence(roomId); };
  // The room's snapshot commits in the same transaction as its frame, so an acknowledged frame is always sealed.
  store.setFrameHooks({ afterAppend: captureId => { seals.accept(captureId); } });
  const gateway = createIngestGateway({ store, config, now, scheduleBatch, resolveCapture, updateAccessSecret,
    roomStatus: roomId => seals.status(roomId),
    onContext: roomId => { seals.contextChanged(roomId); sealed(roomId); },
    onFrameAccepted: captureId => sealed(store.getCapture(captureId)?.context?.roomId) });
  for (const roomId of new Set(store.listCaptures().map(capture => capture.context?.roomId).filter(Boolean)))
    seals.contextChanged(roomId);
  let closed = false;
  const decoded = new Map();
  return { ...gateway, store,
    /** The latest sealed snapshot of a room, read straight from the capture store; decoded once per seal. */
    latestSnapshot(roomId) {
      const reference = store.getLatestRuleSnapshotRef(roomId);
      if (!reference) return null;
      const cached = decoded.get(roomId);
      if (cached?.snapshotId === reference.snapshotId) return cached.snapshot;
      const snapshot = store.getRuleSnapshot(reference.snapshotId);
      decoded.set(roomId, { snapshotId: reference.snapshotId, snapshot });
      return snapshot;
    },
    close() {
      if (closed) return;
      closed = true;
      gateway.close();
      if (ownsStore) store.close();
    } };
}
