import { contentHash } from '../services/ingest/store.mjs';
import { pufferfishUploadRequired } from './ingest-pufferfish.mjs';
import { createRuleSnapshotChunkStore, decodeRuleSnapshotManifest } from '../services/ingest/rule-snapshot-storage.mjs';

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const invalid = reason => { throw new Error(`invalid_ingest_rule_evidence:${reason}`); };
const validatedSnapshots = new WeakSet();
const immutableData = value => !value || typeof value !== 'object' || Object.isFrozen(value)
  && Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return Object.hasOwn(descriptor, 'value') && immutableData(descriptor.value);
  });
const rosterDigest = room => contentHash((room.players ?? [])
  .filter(player => !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat)
    && player.seat >= 1 && player.seat <= 8)
  .map(player => ({ playerId: player.id, name: typeof player.name === 'string' ? player.name.normalize('NFC') : null }))
  .sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));

/** Only an opaque reference is allowed in the shared room event stream. */
export function ingestRuleSnapshotReference(event) {
  let parts;
  try { parts = typeof event?.key === 'string' ? event.key.split('/').map(decodeURIComponent) : []; }
  catch { invalid('event_key'); }
  if (parts[4] !== 'rule.snapshot') return null;
  if (parts.length !== 6 || parts[0] !== event.roomId || parts[3] !== 'game' || parts[5] !== 'game'
      || !Number.isSafeInteger(Number(parts[1])) || Number(parts[1]) < 0 || !parts[2]
      || !event.value || Object.keys(event.value).sort().join(',') !== 'digest,snapshotId'
      || !hash(event.value.digest) || event.value.snapshotId !== `rules-${event.value.digest}`
      || !Array.isArray(event.evidence) || event.evidence.length !== 0) invalid('reference');
  return { ...event.value, roomId: parts[0], roomRound: Number(parts[1]), gameUuid: parts[2],
    contextRevision: event.contextRevision };
}

export function validateIngestRuleSnapshot(snapshot, reference) {
  if (!snapshot || snapshot.version !== 1 || !hash(snapshot.digest) || !hash(snapshot.rosterDigest)
      || snapshot.digest !== reference.digest || reference.snapshotId !== `rules-${snapshot.digest}`
      || snapshot.roomId !== reference.roomId || snapshot.roomRound !== reference.roomRound
      || snapshot.gameUuid !== reference.gameUuid || snapshot.contextRevision !== reference.contextRevision
      || !Number.isSafeInteger(snapshot.contextRevision) || snapshot.contextRevision < 0
      || snapshot.attemptId !== null && typeof snapshot.attemptId !== 'string'
      || !snapshot.sourceWatermarks || Array.isArray(snapshot.sourceWatermarks)
      || !Array.isArray(snapshot.sources) || !Array.isArray(snapshot.missing) || !Array.isArray(snapshot.conflicts)) invalid('snapshot_scope');
  // Only validated immutable data objects can skip re-hashing the complete
  // history when several declarations consume the same fixed snapshot.
  if (validatedSnapshots.has(snapshot)) return snapshot;
  const { digest, ...body } = snapshot;
  if (contentHash(body) !== digest) invalid('snapshot_digest');
  const ids = new Set();
  for (const source of snapshot.sources) {
    if (typeof source?.sourceId !== 'string' || ids.has(source.sourceId)
        || !Number.isSafeInteger(source.throughSeq) || source.throughSeq < 0
        || snapshot.sourceWatermarks[source.sourceId] !== source.throughSeq || !Array.isArray(source.rounds)) invalid('source_watermark');
    ids.add(source.sourceId);
  }
  if (Object.keys(snapshot.sourceWatermarks).length !== ids.size) invalid('source_watermark');
  const result = immutableData(snapshot) ? snapshot : freeze(structuredClone(snapshot));
  validatedSnapshots.add(result);
  return result;
}

export function ingestRuleSnapshotMatchesRoom(snapshot, room) {
  return !!room && pufferfishUploadRequired(room) && ['playing', 'postgame', 'settlement'].includes(room.phase)
    && snapshot.roomId === room.id && snapshot.roomRound === (room.roundNumber ?? 0)
    && snapshot.attemptId === (room.current?.companionAttemptId ?? null)
    && snapshot.contextRevision <= (room.revision ?? 0)
    && snapshot.rosterDigest === rosterDigest(room)
    && (!room.formalCompanion?.gameUuid || room.formalCompanion.roomRound !== snapshot.roomRound
      || room.formalCompanion.gameUuid === snapshot.gameUuid);
}

/** The private cache is independent of rooms, room JSON and SSE. prepare()
 * performs remote I/O before the website mutation queue. stage() is read-only;
 * persist() must run inside the room/cursor/application SQLite transaction. */
export function createIngestRuleEvidenceStore({ db, origin, token, fetchImpl = fetch,
  maxBytes = 16 * 1024 * 1024, maxManifestBytes = 1024 * 1024, maxSnapshotBytes = 128 * 1024 * 1024 } = {}) {
  if (!db || !origin || !token) throw new TypeError('rule evidence requires SQLite and internal ingest access');
  const chunks = createRuleSnapshotChunkStore({ db, prefix: 'ingest_rule_evidence' });
  db.exec(`CREATE TABLE IF NOT EXISTS ingest_rule_evidence (
    snapshot_id TEXT PRIMARY KEY, room_id TEXT NOT NULL, digest TEXT NOT NULL, payload_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ingest_rule_evidence_heads (
    room_id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL REFERENCES ingest_rule_evidence(snapshot_id),
    event_cursor INTEGER NOT NULL CHECK(event_cursor>0)
  )`);
  const find = db.prepare('SELECT digest,payload_json FROM ingest_rule_evidence WHERE snapshot_id=?');
  const findChunk = db.prepare('SELECT payload_json FROM ingest_rule_evidence_chunks WHERE digest=?');
  const head = db.prepare(`SELECT e.snapshot_id,e.payload_json,h.event_cursor FROM ingest_rule_evidence_heads h
    JOIN ingest_rule_evidence e ON e.snapshot_id=h.snapshot_id WHERE h.room_id=?`);
  const put = db.prepare('INSERT INTO ingest_rule_evidence(snapshot_id,room_id,digest,payload_json) VALUES(?,?,?,?)');
  const putHead = db.prepare(`INSERT INTO ingest_rule_evidence_heads(room_id,snapshot_id,event_cursor) VALUES(?,?,?)
    ON CONFLICT(room_id) DO UPDATE SET snapshot_id=excluded.snapshot_id,event_cursor=excluded.event_cursor
    WHERE excluded.event_cursor>ingest_rule_evidence_heads.event_cursor`);
  const decodedHeads = new Map();
  function rememberHead(roomId, snapshotId, snapshot) {
    decodedHeads.delete(roomId);
    decodedHeads.set(roomId, { snapshotId, snapshot });
    if (decodedHeads.size > 16) decodedHeads.delete(decodedHeads.keys().next().value);
  }
  let activeReads = 0;
  const waitingReads = [];
  async function readJson(path, limit) {
    if (activeReads >= 8) await new Promise(resolve => waitingReads.push(resolve));
    else activeReads++;
    try {
      const response = await fetchImpl(new URL(path, origin), {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`ingest_rule_snapshot_${response.status}`);
      const raw = await response.text();
      if (Buffer.byteLength(raw) > limit) invalid('snapshot_size');
      return JSON.parse(raw);
    } finally {
      const next = waitingReads.shift();
      if (next) next(); else activeReads--;
    }
  }
  async function readSnapshot(ref, pendingChunks) {
    const envelope = await readJson(`/internal/v2/rule-snapshots/${encodeURIComponent(ref.snapshotId)}/manifest`, maxManifestBytes);
    const manifest = envelope?.manifest;
    if (envelope?.snapshotId !== ref.snapshotId || envelope.digest !== ref.digest
        || Object.keys(envelope).sort().join(',') !== 'digest,manifest,snapshotId'
        || manifest?.storageVersion !== 1 || !manifest.header || !Array.isArray(manifest.sources)
        || !Array.isArray(manifest.missingChunks) || !Array.isArray(manifest.conflictChunks)
        || manifest.sources.some(source => !Array.isArray(source?.roundChunks))) invalid('manifest');
    const references = [...new Set([...manifest.sources.flatMap(source => source.roundChunks),
      ...manifest.missingChunks, ...manifest.conflictChunks])];
    if (references.length > 10_000 || references.some(digest => !hash(digest))) invalid('manifest_chunks');
    const fetched = new Map();
    let size = Buffer.byteLength(JSON.stringify(manifest));
    await Promise.all(references.map(async digest => {
      let payload = pendingChunks.get(digest);
      if (!payload) {
        const saved = findChunk.get(digest)?.payload_json;
        payload = saved !== undefined ? Promise.resolve(saved) : (async () => {
          const row = await readJson(`/internal/v2/rule-snapshot-chunks/${digest}`, maxBytes);
          if (!row || row.digest !== digest || typeof row.json !== 'string'
              || Object.keys(row).sort().join(',') !== 'digest,json') invalid('chunk');
          return row.json;
        })();
        pendingChunks.set(digest, payload);
      }
      const json = await payload;
      size += Buffer.byteLength(json);
      if (size > maxSnapshotBytes) invalid('snapshot_size');
      fetched.set(digest, json);
    }));
    // The decoder verifies every chunk's raw content hash. The caller then
    // verifies the reconstructed full snapshot against its fixed seal digest.
    return decodeRuleSnapshotManifest(manifest, digest => fetched.get(digest));
  }
  async function prepare(events) {
    const pending = new Map(), pendingChunks = new Map(), result = new Map();
    for (const event of events) {
      const ref = ingestRuleSnapshotReference(event);
      if (!ref) continue;
      let payload = pending.get(ref.snapshotId);
      if (!payload) {
        const saved = find.get(ref.snapshotId);
        payload = saved ? Promise.resolve(chunks.decode(saved.payload_json)) : readSnapshot(ref, pendingChunks);
        pending.set(ref.snapshotId, payload);
      }
      result.set(event.eventId, { event, ref, payload });
    }
    await Promise.all([...result.values()].map(async row => { row.snapshot = validateIngestRuleSnapshot(await row.payload, row.ref); delete row.payload; }));
    return result;
  }
  function load(room) {
    const row = room && head.get(room.id);
    if (!row) return null;
    const saved = decodedHeads.get(room.id);
    const snapshot = saved?.snapshotId === row.snapshot_id ? saved.snapshot : chunks.decode(row.payload_json);
    if (snapshot !== saved?.snapshot) rememberHead(room.id, row.snapshot_id, snapshot);
    return ingestRuleSnapshotMatchesRoom(snapshot, room) ? freeze(snapshot) : null;
  }
  function stage(events, prepared, rooms) {
    const selected = new Map();
    for (const event of events) {
      const ref = ingestRuleSnapshotReference(event);
      if (!ref) continue;
      const row = prepared.get(event.eventId);
      if (!row || row.event !== event || row.ref.snapshotId !== ref.snapshotId) invalid('snapshot_not_prepared');
      const room = rooms[event.roomId];
      if (!ingestRuleSnapshotMatchesRoom(row.snapshot, room)) continue;
      const previous = head.get(room.id);
      if (previous && previous.event_cursor >= event.cursor) continue;
      if (!selected.has(room.id) || selected.get(room.id).event.cursor < event.cursor) selected.set(room.id, row);
    }
    return {
      snapshots: new Map([...selected].map(([roomId, row]) => [roomId, row.snapshot])),
      persist() {
        for (const row of selected.values()) {
          const saved = find.get(row.ref.snapshotId);
          if (saved && saved.digest !== row.snapshot.digest) invalid('cache_identity_conflict');
          if (!saved) put.run(row.ref.snapshotId, row.snapshot.roomId, row.snapshot.digest, chunks.encode(row.snapshot).json);
          putHead.run(row.snapshot.roomId, row.ref.snapshotId, row.event.cursor);
          // This cache is never authority: load() rechecks the committed DB
          // head, including after an outer transaction rolls this write back.
          rememberHead(row.snapshot.roomId, row.ref.snapshotId, row.snapshot);
        }
      },
    };
  }
  return { prepare, stage, load };
}
