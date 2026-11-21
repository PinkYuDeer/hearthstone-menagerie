import { createIngestStore } from "./store.mjs";
import { createIngestGateway } from "./gateway.mjs";
import { loadIngestConfig } from "./config.mjs";
import { createSourceReducer, SOURCE_REDUCER_VERSION } from "./source-reducer.mjs";
import { createRoomConsumer } from "./room-consumer.mjs";

/** The capture module of the website process. Its observations live in their own SQLite file; the website resolves
 * membership in-process and is told which room has new sealed evidence (`onRoomEvidence`). */
export function createIngestService({ config = loadIngestConfig(), store, resolveCapture, updateAccessSecret,
  onRoomEvidence = () => {}, now = Date.now, scheduleBatch,
  sourceTtlMs = config.clockSourceTtlMs ?? 20_000, livenessSweepMs = config.clockLivenessSweepMs ?? 1000 } = {}) {
  const ownsStore = !store;
  store ??= createIngestStore({ path: config.databasePath, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now });
  const roomConsumer = createRoomConsumer(store, { now, sourceTtlMs });
  const sealed = roomId => { if (roomId) onRoomEvidence(roomId); };
  const roomOf = captureId => store.getCapture(captureId)?.context?.roomId;
  // The room seal commits in the same transaction as its frame, so a crash
  // can never leave an acknowledged frame without its rule snapshot.
  store.setFrameHooks({ beforeAppend: (captureId, { receivedAt }) => roomConsumer.heartbeat(captureId, receivedAt ?? now()),
    afterAppend: captureId => roomConsumer.accept(captureId),
    onRollback: captureIds => roomConsumer.invalidate(captureIds) });
  const gateway = createIngestGateway({ store, config, now, scheduleBatch, resolveCapture, updateAccessSecret,
    roomStatus: roomId => roomConsumer.status(roomId),
    onCaptureSeen: (captureId, at) => { const result = roomConsumer.heartbeat(captureId, at); if (result.expired) sealed(result.roomId); },
    onContext: roomId => { roomConsumer.contextChanged(roomId); sealed(roomId); },
    onFrameAccepted: captureId => sealed(roomOf(captureId)) });
  const expire = () => { for (const result of roomConsumer.expire()) sealed(result.roomId); };
  expire();
  for (const roomId of new Set(store.listCaptures().map(capture => capture.context?.roomId).filter(Boolean)))
    roomConsumer.contextChanged(roomId);
  const livenessTimer = livenessSweepMs > 0 ? setInterval(() => {
    try { expire(); }
    catch (error) { console.error('ingest clock expiry paused', error.code ?? error.name); }
  }, livenessSweepMs) : null;
  livenessTimer?.unref();
  let closed = false;
  const decoded = new Map();
  return { ...gateway, store, roomConsumer, expire,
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
      clearInterval(livenessTimer);
      gateway.close();
      if (ownsStore) store.close();
    } };
}
