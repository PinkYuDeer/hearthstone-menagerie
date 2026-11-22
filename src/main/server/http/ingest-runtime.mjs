import { createCardCatalogHttp, ruleSnapshotCardBuilds } from '#server/engine/verified-card-catalog.mjs';
import { ingestRuleSnapshotMatchesRoom } from '#server/ingest/integration/ingest-rule-evidence.mjs';

/** Assembly only: the capture module tells the website which room has new observations; the website seals that room
 * once and admits the seal through the shared room transaction. Facts are derived from observations, so the two
 * SQLite files need no common commit: `start()` re-admits every room's latest snapshot after a restart. */
export function createIngestRuntime({ engine, transaction, NO_MUTATION, publish, isStopping, ingest = null,
  catalogRefreshMs = 1000, admissionGapMs = 1000, now = Date.now, wait = ms => new Promise(done => setTimeout(done, ms)), cardCatalogRegistry, cardCatalogService, getVerifiedCardCatalog } = {}) {
  const cardCatalogHttp = createCardCatalogHttp({ service: cardCatalogService });
  const captureCardCatalogs = () => {
    if (getVerifiedCardCatalog) return getVerifiedCardCatalog;
    if (cardCatalogRegistry.capture) return cardCatalogRegistry.capture();
    const pinned = new Map();
    return build => {
      if (!pinned.has(build)) pinned.set(build, cardCatalogRegistry.getVerifiedCardCatalog(build));
      return pinned.get(build);
    };
  };
  async function prepareCardCatalogs(snapshots) {
    await cardCatalogRegistry.prepare?.([...new Set(snapshots.flatMap(ruleSnapshotCardBuilds))]);
    return captureCardCatalogs();
  }
  function loadRuleEvidence(roomId) {
    const room = engine.storedRoom(roomId), snapshot = room && ingest?.latestSnapshot(roomId);
    return snapshot && ingestRuleSnapshotMatchesRoom(snapshot, room) ? snapshot : null;
  }
  const evaluatedCatalogs = new Map();
  const catalogFingerprint = (snapshot, catalogs) => JSON.stringify([snapshot.digest, ...ruleSnapshotCardBuilds(snapshot)
    .map(build => [build, catalogs(build)?.revision, catalogs(build)?.payloadSha256])]);
  const admittedDigest = roomId => engine.storedRoom(roomId)?.current?.records.observations.watermarks?.digest ?? null;
  async function admit(roomId, { refreshCatalog = false } = {}) {
    if (!ingest || isStopping()) return;
    // A catalog refresh re-evaluates the seal already taken; only new observations need a new one.
    if (!refreshCatalog) ingest.refresh(roomId);
    const snapshot = loadRuleEvidence(roomId);
    if (!snapshot || !refreshCatalog && admittedDigest(roomId) === snapshot.digest) return;
    const catalogs = await prepareCardCatalogs([snapshot]);
    const fingerprint = catalogFingerprint(snapshot, catalogs);
    if (refreshCatalog && evaluatedCatalogs.get(roomId) === fingerprint) return;
    await transaction(roomId, () => {
      // A newer seal for this room is already queued behind this one.
      if (loadRuleEvidence(roomId)?.digest !== snapshot.digest) return NO_MUTATION;
      const result = engine.reconcileRules(roomId, snapshot, { getVerifiedCardCatalog: catalogs,
        ...(refreshCatalog ? { refreshCatalog: true } : {}) });
      return result?.changed ? engine.storedRoom(roomId) : NO_MUTATION;
    }, room => { if (room) publish(room); });
    evaluatedCatalogs.set(roomId, fingerprint);
  }
  // One admission per room at a time; a notification during it schedules exactly one more. Sealing and admission
  // rederive the whole room on the shared event loop, so the next one waits max(gap, twice the last one's cost): a
  // burst of frames is sealed and admitted once, and this never takes more than about a third of the loop.
  const running = new Map(), again = new Set(), nextAt = new Map();
  let lastError = null;
  function schedule(roomId) {
    if (running.has(roomId)) { again.add(roomId); return running.get(roomId); }
    const task = (async () => {
      const delay = (nextAt.get(roomId) ?? 0) - now();
      if (delay > 0) await wait(delay);
      const started = now();
      try { await admit(roomId); }
      finally { nextAt.set(roomId, now() + Math.max(admissionGapMs, 2 * (now() - started))); }
    })().catch(error => {
      if (!isStopping() && lastError !== error.message) {
        lastError = error.message;
        console.error('ingest evidence admission paused', error.message);
      }
    }).finally(() => {
      running.delete(roomId);
      if (again.delete(roomId)) schedule(roomId);
    });
    running.set(roomId, task);
    return task;
  }
  /** Resolves once every scheduled admission, including the ones they scheduled, has finished. */
  async function settle() {
    while (running.size) await Promise.all(running.values());
  }
  /** A card catalog published after a snapshot re-evaluates the rooms that depend on it. */
  async function refreshCatalogs() {
    await Promise.all(engine.roomIds().filter(roomId => !running.has(roomId))
      .map(roomId => admit(roomId, { refreshCatalog: true }).catch(() => {})));
  }
  let catalogTimer = null;
  return { prepareCardCatalogs, loadRuleEvidence, cardCatalogHttp, schedule, settle, refreshCatalogs,
    start() {
      for (const roomId of engine.roomIds()) schedule(roomId);
      if (ingest && catalogRefreshMs > 0) {
        catalogTimer = setInterval(() => { void refreshCatalogs(); }, catalogRefreshMs);
        catalogTimer.unref();
      }
    },
    close() { if (catalogTimer) clearInterval(catalogTimer); } };
}
