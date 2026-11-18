import { createCardCatalogHttp, ruleSnapshotCardBuilds } from '#server/engine/verified-card-catalog.mjs';
import { createIngestRuleEvidenceStore } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { createIngestRoomEventConsumer, createIngestRoomEventReader } from '#server/ingest/integration/ingest-room-events.mjs';
import { planIngestRoomAdmission, ingestRoomEventMetadata } from '#server/ingest/integration/ingest-room-batch.mjs';
import { observationReferences } from '#server/engine/room/records/observation-sources.mjs';
import { persistRoomTransition } from '#server/http/room-store.mjs';

/** Assembly only: callers provide the server's shared mutation queue, transaction
 * and SQLite store. Evidence preparation stays outside synchronous mutations. */
export function createIngestRuntime({ engine, store, queueMutation, transaction, NO_MUTATION, publish, isStopping,
  ingestOrigin, internalToken, fetchImpl = fetch, batchSize = 100, pollMs = 250,
  cardCatalogRegistry, cardCatalogService, getVerifiedCardCatalog } = {}) {
  batchSize ??= 100;
  pollMs ??= 250;
  fetchImpl ??= fetch;
  const db = store.db;
  const observationRepository = engine.options.observationRepository;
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
  let ingestRoomEventConsumer = null, ingestRoomEventTimer = null, ingestRoomEventError = null;
  let ingestRuleEvidenceStore = null;
  let drain = async () => ({ cursor: 0, processed: 0 });
  const evaluatedCardCatalogs = new Map();
  async function prepareCardCatalogs(snapshots) {
    await cardCatalogRegistry.prepare?.([...new Set(snapshots.flatMap(ruleSnapshotCardBuilds))]);
    return captureCardCatalogs();
  }
  async function refreshCatalogDependentEvidence() {
    if (!ingestRuleEvidenceStore) return;
    const snapshots = engine.roomIds().map(roomId => ingestRuleEvidenceStore.load(engine.roomState(roomId))).filter(Boolean);
    const catalogs = await prepareCardCatalogs(snapshots);
    for (const snapshot of snapshots) {
      const fingerprint = JSON.stringify([snapshot.digest, ...ruleSnapshotCardBuilds(snapshot).map(build => {
        const catalog = catalogs(build);
        return [build, catalog?.revision, catalog?.payloadSha256];
      })]);
      if (evaluatedCardCatalogs.get(snapshot.roomId) === fingerprint) continue;
      await transaction(snapshot.roomId, () => {
        const room = engine.storedRoom(snapshot.roomId);
        const currentSnapshot = ingestRuleEvidenceStore.load(room);
        if (currentSnapshot?.digest !== snapshot.digest) return NO_MUTATION;
        const result = engine.reconcileRules(room.id, currentSnapshot, { getVerifiedCardCatalog: catalogs, refreshCatalog: true });
        return result?.changed ? engine.storedRoom(room.id) : NO_MUTATION;
      }, room => { if (room) publish(room); });
      evaluatedCardCatalogs.set(snapshot.roomId, fingerprint);
    }
  }
  if (ingestOrigin && internalToken) {
    db.exec(`CREATE TABLE IF NOT EXISTS ingest_room_event_consumers (
      name TEXT PRIMARY KEY,
      cursor INTEGER NOT NULL CHECK(cursor >= 0),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ingest_room_event_applications (
      event_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      room_rev INTEGER NOT NULL,
      applied_at TEXT NOT NULL
    )`);
    const consumerName = 'website-room-projection-v1';
    const cursorRow = db.prepare('SELECT cursor FROM ingest_room_event_consumers WHERE name = ?').get(consumerName);
    const saveCursor = db.prepare(`INSERT INTO ingest_room_event_consumers(name,cursor,updated_at) VALUES(?,?,?)
      ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at`);
    const appliedEvent = db.prepare('SELECT room_id,room_rev FROM ingest_room_event_applications WHERE event_id=?');
    const saveEvent = db.prepare('INSERT INTO ingest_room_event_applications(event_id,room_id,room_rev,applied_at) VALUES(?,?,?,?)');
    ingestRuleEvidenceStore = createIngestRuleEvidenceStore({ db, origin: ingestOrigin, token: internalToken, fetchImpl });
    const readRoomEvents = createIngestRoomEventReader({ origin: ingestOrigin, token: internalToken, fetchImpl });
    const preparedRuleEvidence = new WeakMap();
    const preparedCardCatalogs = new WeakMap();
    let stagedCursor = null, stagedRooms = [], stagedEvents = [], stagedRuleEvidence = null;
    ingestRoomEventConsumer = createIngestRoomEventConsumer({
      read: async options => {
        const events = await readRoomEvents(options);
        const prepared = await ingestRuleEvidenceStore.prepare(events);
        preparedRuleEvidence.set(events, prepared);
        const cached = [...new Set(events.map(event => event.roomId))]
          .map(id => ingestRuleEvidenceStore.load(engine.roomState(id))).filter(Boolean);
        preparedCardCatalogs.set(events, await prepareCardCatalogs([...prepared.values()].map(row => row.snapshot).concat(cached)));
        return events;
      },
      initialCursor: cursorRow?.cursor ?? 0,
      batchSize,
      transaction: (operation, batch) => queueMutation(async () => {
        const sourceCheckpoint = observationRepository.checkpoint();
        const roomIds = [...new Set(batch.events.map(event => event.roomId))];
        const before = { version: 1, rooms: Object.fromEntries(roomIds.filter(id => engine.roomState(id))
          .map(id => [id, engine.roomState(id)])) };
        stagedCursor = null; stagedRooms = []; stagedEvents = []; stagedRuleEvidence = null;
        try {
          const result = operation();
          if (result && typeof result.then === 'function') throw new TypeError('ingest room projection must be synchronous');
          const after = { version: 1, rooms: Object.fromEntries(roomIds.filter(id => engine.roomState(id))
            .map(id => [id, engine.roomState(id)])) };
          persistRoomTransition(store, null, before, after, () => {
            if (stagedCursor !== batch.nextCursor) throw new Error('ingest_room_event_cursor_not_staged');
            const appliedAt = new Date().toISOString();
            for (const event of stagedEvents) saveEvent.run(event.eventId, event.roomId, event.roomRev, appliedAt);
            saveCursor.run(consumerName, stagedCursor, appliedAt);
            stagedRuleEvidence?.persist();
            observationRepository.persistReferences(Object.values(after.rooms).flatMap(observationReferences));
          });
          for (const room of stagedRooms) publish(room);
          return result;
        } catch (error) {
          observationRepository.rollback(sourceCheckpoint);
          for (const id of roomIds) engine.rollbackRoom(id, before.rooms[id] ?? null);
          throw error;
        } finally { stagedCursor = null; stagedRooms = []; stagedEvents = []; stagedRuleEvidence = null; }
      }, 'ingest-room-events'),
      apply: events => {
        const seen = new Set(); stagedEvents = [];
        for (const event of events) {
          if (seen.has(event.eventId)) throw new Error('duplicate_ingest_room_event_id');
          seen.add(event.eventId);
          const prior = appliedEvent.get(event.eventId);
          if (prior && (prior.room_id !== event.roomId || prior.room_rev !== event.roomRev))
            throw new Error('ingest_room_event_identity_conflict');
          if (!prior) stagedEvents.push(event);
        }
        stagedRuleEvidence = ingestRuleEvidenceStore.stage(stagedEvents, preparedRuleEvidence.get(events), engine.roomStates());
        const prepared = preparedRuleEvidence.get(events), catalogs = preparedCardCatalogs.get(events);
        const changed = new Map();
        // One sealed command per room retains the batch's evidence and cursor.
        for (const [roomId, snapshot] of stagedRuleEvidence.snapshots) {
          const room = engine.roomState(roomId);
          if (!room) continue;
          const plan = planIngestRoomAdmission({ room,
            events: stagedEvents.filter(event => event.roomId === roomId), snapshot, prepared });
          if (!plan.admitted.length) continue;
          const result = engine.reconcileRules(roomId, snapshot, { getVerifiedCardCatalog: catalogs,
            roomEvent: ingestRoomEventMetadata(plan.admitted.at(-1)) });
          if (result?.changed) changed.set(roomId, engine.storedRoom(roomId));
        }
        stagedRooms = [...changed.values()];
      },
      persistCursor: nextCursor => { stagedCursor = nextCursor; },
    });
    drain = () => ingestRoomEventConsumer.drain().then(async result => {
      await refreshCatalogDependentEvidence();
      ingestRoomEventError = null;
      return result;
    }).catch(error => {
      if (!isStopping() && ingestRoomEventError !== error.message) {
        ingestRoomEventError = error.message;
        console.error('ingest room event consumption paused', error.message);
      }
      throw error;
    });
    if (pollMs !== 0) {
      if (!Number.isSafeInteger(pollMs) || pollMs < 10)
        throw new Error('ingest room event poll interval must be zero or at least 10ms');
      ingestRoomEventTimer = setInterval(() => { void drain().catch(() => {}); }, pollMs);
      ingestRoomEventTimer.unref();
    }
  }
  return { prepareCardCatalogs, loadRuleEvidence: roomId => ingestRuleEvidenceStore?.load(engine.storedRoom(roomId)), drain, cardCatalogHttp,
    close() { if (ingestRoomEventTimer) clearInterval(ingestRoomEventTimer); } };
}
