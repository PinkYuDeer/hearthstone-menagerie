import { createIngestStore } from "./store.mjs";
import { createIngestGateway } from "./gateway.mjs";
import { loadIngestConfig } from "./config.mjs";
import { createSourceReducer, SOURCE_REDUCER_VERSION } from "./source-reducer.mjs";
import { createRoomSeals } from "./room-seals.mjs";

/** The capture module of the website process. Its observations live in their own SQLite file; the website resolves
 * membership in-process and is told which room has new observations (`onRoomEvidence`). */
export function createIngestService({ config = loadIngestConfig(), store, resolveCapture, updateAccessSecret,
  onRoomEvidence = () => {}, now = Date.now, scheduleBatch } = {}) {
  const ownsStore = !store;
  store ??= createIngestStore({ path: config.databasePath, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now });
  const seals = createRoomSeals(store);
  const notify = roomId => { if (roomId) onRoomEvidence(roomId); };
  const gateway = createIngestGateway({ store, config, now, scheduleBatch, resolveCapture, updateAccessSecret,
    roomStatus: roomId => seals.status(roomId),
    onContext: roomId => notify(roomId),
    onFrameAccepted: captureId => notify(store.getCapture(captureId)?.context?.roomId) });
  let closed = false;
  const decoded = new Map();
  return { ...gateway, store,
    /** Seal the room's current observations if they changed since its last seal. The website calls this when it is
     * about to admit the room, so sealing is paced with admission instead of repeated for every frame. */
    refresh(roomId) { seals.seal(roomId); },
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
