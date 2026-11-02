import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mergeResolvedRoomContext } from './resolved-room-context.mjs';
import { createRuleSnapshotChunkStore, encodeRuleSnapshotManifest, ruleSnapshotContentHash } from './rule-snapshot-storage.mjs';

export class StoreError extends Error {
  constructor(status, code, message = code) { super(message); this.status = status; this.code = code; }
}

// Sorted-key JSON emitted directly (no intermediate sorted copies). Same
// output and the same rejections as sorting a copy and calling JSON.stringify.
const isIndexKey = key => /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295;
function canonicalText(x) {
  if (x === null) return 'null';
  switch (typeof x) {
    case 'string': return JSON.stringify(x);
    case 'boolean': return x ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(x)) throw new StoreError(422, 'invalid_number');
      return JSON.stringify(x);
    case 'object': {
      if (Array.isArray(x)) {
        let text = '[';
        for (let i = 0; i < x.length; i++) text += (i ? ',' : '') + canonicalText(x[i]);
        return text + ']';
      }
      // Match the object-rebuild semantics exactly: array-index keys keep
      // their numeric order (which Object.keys already returns first), only
      // the remaining string keys are sorted.
      const keys = Object.keys(x);
      let firstString = 0;
      while (firstString < keys.length && isIndexKey(keys[firstString])) firstString++;
      if (firstString < keys.length) {
        const rest = keys.slice(firstString).sort();
        for (let i = 0; i < rest.length; i++) keys[firstString + i] = rest[i];
      }
      let text = '{';
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i], value = x[key];
        if (value === undefined) throw new StoreError(422, 'undefined_field');
        text += (i ? ',' : '') + JSON.stringify(key) + ':' + canonicalText(value);
      }
      return text + '}';
    }
    default: throw new StoreError(422, 'invalid_json');
  }
}
export function canonicalJson(value) { return canonicalText(value); }
const hashJson = json => createHash('sha256').update(json).digest('hex');
export const contentHash = value => hashJson(canonicalJson(value));
const parse = text => text == null ? null : JSON.parse(text);
const FRAME_CODEC = 'events-ref-v1';
const roomEvent = r => ({ cursor: r.cursor, roomId: r.room_id, roomRev: r.room_rev, eventId: r.event_id,
  ...(r.type ? { type: r.type } : {}), key: r.key, value: parse(r.value_json), evidence: parse(r.evidence_json),
  sealId: r.seal_id, contextRevision: r.context_revision });
const clone = x => structuredClone(x);

export function createIngestStore({ path = ':memory:', reducer = state => state,
  initialState = () => ({}), reducerVersion = '1', now = Date.now,
  checkpointEvery = 1000, checkpointMs = 120000, sourceFactory,
  archiveRoot = path === ':memory:' ? null : join(dirname(path), 'archives') } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const ruleSnapshotChunks = createRuleSnapshotChunkStore({ db });
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS devices(device_id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL, generation INTEGER NOT NULL DEFAULT 1, revoked_at INTEGER);
    CREATE TABLE IF NOT EXISTS pairings(pairing_id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL,
      device_id TEXT NOT NULL, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
    CREATE TABLE IF NOT EXISTS sessions(session_id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices,
      generation INTEGER NOT NULL, token_hash TEXT UNIQUE NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS captures(capture_id TEXT PRIMARY KEY, session_id TEXT,
      device_id TEXT, account_id TEXT, game_uuid TEXT, context_json TEXT NOT NULL,
      source_context_json TEXT NOT NULL DEFAULT '{}',
      classification TEXT NOT NULL DEFAULT 'unknown', ack INTEGER NOT NULL DEFAULT 0, isolated_reason TEXT,
      status_json TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS frames(capture_id TEXT NOT NULL REFERENCES captures, first_seq INTEGER NOT NULL,
      last_seq INTEGER NOT NULL, canonical_hash TEXT NOT NULL, event_hashes TEXT NOT NULL,
      encoded_payload TEXT NOT NULL, codec TEXT NOT NULL DEFAULT 'canonical-json', round_index TEXT NOT NULL,
      committed_at INTEGER NOT NULL, PRIMARY KEY(capture_id,first_seq));
    CREATE TABLE IF NOT EXISTS events(capture_id TEXT NOT NULL REFERENCES captures, seq INTEGER NOT NULL,
      event_hash TEXT NOT NULL, event_json TEXT NOT NULL, game_round INTEGER,
      PRIMARY KEY(capture_id,seq));
    CREATE INDEX IF NOT EXISTS events_by_round ON events(capture_id,game_round,seq);
    CREATE TABLE IF NOT EXISTS checkpoints(capture_id TEXT NOT NULL REFERENCES captures, through_seq INTEGER NOT NULL,
      schema_version INTEGER NOT NULL, reducer_version TEXT NOT NULL, summary_json TEXT NOT NULL,
      state_hash TEXT NOT NULL, binding_revision INTEGER NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(capture_id,through_seq));
    CREATE TABLE IF NOT EXISTS room_state(room_id TEXT PRIMARY KEY, context_revision INTEGER NOT NULL DEFAULT 0,
      context_json TEXT NOT NULL, state_json TEXT NOT NULL DEFAULT '{}', last_rev INTEGER NOT NULL DEFAULT 0,
      last_seal TEXT);
    CREATE TABLE IF NOT EXISTS control_records(control_id TEXT PRIMARY KEY, room_id TEXT NOT NULL,
      type TEXT NOT NULL, canonical_payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS room_events(cursor INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL,
      room_rev INTEGER NOT NULL, event_id TEXT NOT NULL UNIQUE, key TEXT NOT NULL, value_json TEXT NOT NULL,
      evidence_json TEXT NOT NULL, seal_id TEXT NOT NULL, context_revision INTEGER NOT NULL,
      UNIQUE(room_id,room_rev));
    CREATE TABLE IF NOT EXISTS rule_snapshots(snapshot_id TEXT PRIMARY KEY, room_id TEXT NOT NULL,
      seal_id TEXT NOT NULL, digest TEXT NOT NULL, input_signature TEXT NOT NULL, payload_json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS rule_snapshots_by_room ON rule_snapshots(room_id);
    CREATE TABLE IF NOT EXISTS rule_snapshot_heads(room_id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL,
      input_signature TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS archives(room_id TEXT NOT NULL, room_round INTEGER NOT NULL, source_id TEXT NOT NULL,
      archive_id TEXT NOT NULL, manifest_json TEXT NOT NULL, offset INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL, path TEXT, PRIMARY KEY(room_id,room_round,source_id,archive_id));
    CREATE TABLE IF NOT EXISTS room_archive_settings(room_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS room_web_state(room_id TEXT PRIMARY KEY, state_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL);`);
  if (!db.prepare('PRAGMA table_info(captures)').all().some(c => c.name === 'status_json'))
    db.exec("ALTER TABLE captures ADD COLUMN status_json TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(captures)').all().some(c => c.name === 'source_context_json'))
    db.exec("ALTER TABLE captures ADD COLUMN source_context_json TEXT NOT NULL DEFAULT '{}'");
  // Room membership and event type are indexed columns so per-request status
  // and restart reconstruction never scan or re-parse unrelated rooms.
  if (!db.prepare('PRAGMA table_info(captures)').all().some(c => c.name === 'room_id')) {
    db.exec('ALTER TABLE captures ADD COLUMN room_id TEXT');
    for (const row of db.prepare('SELECT capture_id,context_json FROM captures').all())
      db.prepare('UPDATE captures SET room_id=? WHERE capture_id=?').run(JSON.parse(row.context_json)?.roomId ?? null, row.capture_id);
  }
  db.exec('CREATE INDEX IF NOT EXISTS captures_by_room ON captures(room_id)');
  if (!db.prepare('PRAGMA table_info(room_events)').all().some(c => c.name === 'type'))
    db.exec('ALTER TABLE room_events ADD COLUMN type TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS room_events_by_room ON room_events(room_id,room_rev)');
  const states = new Map(), checkpointTimes = new Map(), sources = new Map();
  // Optional room projection hooks: afterAppend runs inside the frame's
  // transaction so an acknowledged frame always has its room seal; onRollback
  // lets the in-memory projection discard state from a failed group commit.
  let frameHooks = {};
  const loadRound = (id, round) => stmt('SELECT event_json FROM events WHERE capture_id=? AND game_round IS ? ORDER BY seq')
    .all(id, round === 0 ? null : round).map(row => parse(row.event_json));
  let closed = false, transactionDepth = 0;
  const statements = new Map();
  const stmt = sql => { let s = statements.get(sql); if (!s) { s = db.prepare(sql); statements.set(sql, s); } return s; };
  const tx = action => {
    const nested = transactionDepth > 0, savepoint = `ingest_${transactionDepth}`;
    db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE'); transactionDepth++;
    try {
      const result = action();
      db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT'); return result;
    } catch (error) {
      if (nested) { db.exec(`ROLLBACK TO ${savepoint}`); db.exec(`RELEASE ${savepoint}`); }
      else db.exec('ROLLBACK');
      throw error;
    } finally { transactionDepth--; }
  };
  const requireCapture = id => {
    const row = stmt('SELECT * FROM captures WHERE capture_id=?').get(id);
    if (!row) throw new StoreError(404, 'capture_not_found');
    return row;
  };
  const requireRuleSnapshot = snapshotId => {
    const row = stmt('SELECT * FROM rule_snapshots WHERE snapshot_id=?').get(snapshotId);
    if (!row) throw new StoreError(404, 'rule_snapshot_not_found');
    return row;
  };
  const verifiedRuleSnapshot = row => {
    try {
      const value = ruleSnapshotChunks.decode(row.payload_json), { digest, ...bound } = value;
      if (digest !== row.digest || ruleSnapshotContentHash(bound) !== digest
          || row.snapshot_id !== `rules-${digest}` || value.roomId !== row.room_id) throw new Error();
      return value;
    } catch { throw new StoreError(409, 'rule_snapshot_corrupt'); }
  };
  // One legacy snapshot at a time bounds the compatibility cache. Its chunks
  // are derived only from an immutable persisted row, never the current head.
  let legacyChunks = new Map();
  const encodeLegacyRuleSnapshot = row => {
    const encoded = encodeRuleSnapshotManifest(verifiedRuleSnapshot(row));
    legacyChunks = new Map(encoded.chunks.map(chunk => [chunk.digest, chunk.json]));
    return JSON.parse(encoded.json);
  };
  const capture = row => row && ({ captureId: row.capture_id, sessionId: row.session_id,
    deviceId: row.device_id, accountId: row.account_id, gameUuid: row.game_uuid,
    context: parse(row.context_json), sourceContext: parse(row.source_context_json),
    classification: row.classification, ack: row.ack,
    isolatedReason: row.isolated_reason, status: parse(row.status_json) });
  const device = row => row && ({ deviceId: row.device_id, accountId: row.account_id,
    tokenHash: row.token_hash, generation: row.generation, revokedAt: row.revoked_at });
  function recoverCapture(id) {
    const row = requireCapture(id), issues = [];
    let state = initialState(id), throughSeq = 0;
    try {
      let frameThrough = 0;
      for (const frame of stmt('SELECT * FROM frames WHERE capture_id=? ORDER BY first_seq').all(id)) {
        const hashes = parse(frame.event_hashes);
        if (!Array.isArray(hashes) || frame.first_seq !== frameThrough + 1 || frame.last_seq !== frame.first_seq + hashes.length - 1)
          throw new Error('persisted_frame_corrupt');
        if (frame.codec === 'canonical-json') {
          const payload = parse(frame.encoded_payload);
          if (payload.length !== hashes.length || contentHash(payload) !== frame.canonical_hash
            || canonicalJson(payload.map(contentHash)) !== canonicalJson(hashes)) throw new Error('persisted_frame_corrupt');
        } else if (frame.codec !== FRAME_CODEC) throw new Error('persisted_frame_corrupt');
        // The events table is the single copy of event content; the frame row
        // keeps the acknowledged boundary and the hash of its exact JSON array.
        const rows = stmt('SELECT * FROM events WHERE capture_id=? AND seq BETWEEN ? AND ? ORDER BY seq')
          .all(id, frame.first_seq, frame.last_seq);
        if (rows.length !== hashes.length) throw new Error('persisted_event_corrupt');
        for (let i = 0; i < rows.length; i++) {
          const stored = rows[i];
          if (stored.seq !== frame.first_seq + i || stored.event_hash !== hashes[i]
            || hashJson(stored.event_json) !== hashes[i]) throw new Error('persisted_event_corrupt');
        }
        if (frame.codec === FRAME_CODEC && hashJson(`[${rows.map(r => r.event_json).join(',')}]`) !== frame.canonical_hash)
          throw new Error('persisted_frame_corrupt');
        frameThrough = frame.last_seq;
      }
      if (frameThrough !== row.ack) throw new Error('persisted_frame_gap');
    } catch (error) {
      stmt('UPDATE captures SET isolated_reason=? WHERE capture_id=?').run(error.message, id);
      states.set(id, state);
      return { captureId: id, state: clone(state), throughSeq: 0, replayedThrough: 0,
        issues: [{ code: 'capture_isolated', reason: error.message, lastSafeSeq: 0 }] };
    }
    const checkpoints = stmt('SELECT * FROM checkpoints WHERE capture_id=? ORDER BY through_seq DESC').all(id);
    for (const point of checkpoints) {
      try {
        const value = parse(point.summary_json);
        const hash = point.schema_version === 3 ? hashJson(point.summary_json) : point.schema_version === 2 ? contentHash(value) : null;
        if (point.through_seq > row.ack || point.reducer_version !== reducerVersion
          || hash !== point.state_hash) throw new Error('checkpoint_mismatch');
        state = value; throughSeq = point.through_seq; checkpointTimes.set(id, point.created_at); break;
      } catch { issues.push({ code: 'checkpoint_rejected', throughSeq: point.through_seq }); }
    }
    let safe = throughSeq;
    const source = sourceFactory?.({ captureId: id, sourceContext: parse(row.source_context_json),
      snapshot: throughSeq ? state : undefined,
      loadRoundEvents: round => loadRound(id, round) });
    if (source) sources.set(id, source);
    try {
      const rows = stmt('SELECT * FROM events WHERE capture_id=? AND seq>? ORDER BY seq').all(id, throughSeq);
      for (const eventRow of rows) {
        const event = parse(eventRow.event_json);
        if (eventRow.seq !== safe + 1 || event.seq !== eventRow.seq || hashJson(eventRow.event_json) !== eventRow.event_hash)
          throw new Error('persisted_event_corrupt');
        if (source) source.applyBatch([event]);
        else state = reducer(state, event, { captureId: id, replay: true });
        safe = eventRow.seq;
      }
      if (safe !== row.ack) throw new Error('persisted_event_gap');
    } catch (error) {
      stmt('UPDATE captures SET isolated_reason=? WHERE capture_id=?').run(error.message, id);
      issues.push({ code: 'capture_isolated', reason: error.message, lastSafeSeq: safe });
    }
    states.set(id, source ? source.getSummary() : state);
    return { captureId: id, ...(!source ? { state: clone(state) } : {}), throughSeq, replayedThrough: safe, issues };
  }
  const recovery = stmt('SELECT capture_id FROM captures').all().map(r => recoverCapture(r.capture_id));
  function writeCheckpoint(id, state, seq, bindingRevision = 0) {
    // Schema 3 hashes the stored text itself: a checkpoint is never re-keyed,
    // so canonical key ordering would only double the serialization cost.
    const json = JSON.stringify(state);
    stmt(`INSERT OR REPLACE INTO checkpoints VALUES(?,?,?,?,?,?,?,?)`)
      .run(id, seq, 3, reducerVersion, json, hashJson(json), bindingRevision, now());
    stmt(`DELETE FROM checkpoints WHERE capture_id=? AND through_seq NOT IN
      (SELECT through_seq FROM checkpoints WHERE capture_id=? ORDER BY through_seq DESC LIMIT 2)`).run(id, id);
  }
  const api = {
    recovery,
    close() { if (!closed) { db.close(); closed = true; } },
    createPairing({ pairingId, codeHash, expiresAt, deviceId, tokenHash }) {
      stmt('INSERT INTO pairings VALUES(?,?,?,?,?,NULL)').run(pairingId, codeHash, deviceId, tokenHash, expiresAt);
      return { pairingId, expiresAt };
    },
    confirmPairing({ codeHash, accountId }) {
      return tx(() => {
        const row = stmt('SELECT * FROM pairings WHERE code_hash=?').get(codeHash);
        if (!row || row.used_at != null || row.expires_at <= now()) throw new StoreError(410, 'pairing_unavailable');
        stmt('INSERT INTO devices(device_id,account_id,token_hash) VALUES(?,?,?)')
          .run(row.device_id, accountId, row.token_hash);
        stmt('UPDATE pairings SET used_at=? WHERE pairing_id=?').run(now(), row.pairing_id);
        return { ...device(stmt('SELECT * FROM devices WHERE device_id=?').get(row.device_id)), pairingId: row.pairing_id };
      });
    },
    getPairingConnection({ pairingId, accountId }) {
      const row = stmt(`SELECT p.pairing_id,d.device_id,d.generation FROM pairings p
        JOIN devices d USING(device_id) WHERE p.pairing_id=? AND d.account_id=?
        AND p.used_at IS NOT NULL AND p.expires_at>? AND d.revoked_at IS NULL`)
        .get(pairingId, accountId, now());
      if (!row) return null;
      const session = stmt('SELECT 1 FROM sessions WHERE device_id=? AND generation=? AND expires_at>? LIMIT 1')
        .get(row.device_id, row.generation, now());
      return { pairingId: row.pairing_id, connected: !!session };
    },
    getDevice(id) { return device(stmt('SELECT * FROM devices WHERE device_id=?').get(id)); },
    getDeviceByTokenHash(hash) { return device(stmt('SELECT * FROM devices WHERE token_hash=?').get(hash)); },
    revokeDevice(id) {
      stmt('UPDATE devices SET revoked_at=?,generation=generation+1 WHERE device_id=?').run(now(), id);
    },
    createSession({ sessionId, deviceId, tokenHash, expiresAt }) {
      const d = api.getDevice(deviceId);
      if (!d || d.revokedAt != null) throw new StoreError(401, 'device_unavailable');
      stmt('INSERT INTO sessions VALUES(?,?,?,?,?)').run(sessionId, deviceId, d.generation, tokenHash, expiresAt);
      return { sessionId, deviceId, accountId: d.accountId, generation: d.generation, expiresAt };
    },
    getSessionByTokenHash(hash) {
      const s = stmt(`SELECT s.*,d.account_id,d.generation AS device_generation,d.revoked_at
        FROM sessions s JOIN devices d USING(device_id) WHERE s.token_hash=?`).get(hash);
      if (!s || s.revoked_at != null || s.generation !== s.device_generation || s.expires_at <= now()) return null;
      return { sessionId: s.session_id, deviceId: s.device_id, accountId: s.account_id,
        generation: s.generation, expiresAt: s.expires_at };
    },
    createCapture({ captureId, sessionId = null, deviceId = null, accountId = null,
      gameUuid = null, context = {}, sourceContext = {}, classification = 'unknown' }) {
      const previous = stmt('SELECT * FROM captures WHERE capture_id=?').get(captureId);
      if (previous) {
        if (previous.device_id !== deviceId || previous.account_id !== accountId || previous.game_uuid !== gameUuid)
          throw new StoreError(409, 'capture_owner_conflict');
        return capture(previous);
      }
      stmt(`INSERT INTO captures(capture_id,session_id,device_id,account_id,game_uuid,context_json,source_context_json,classification,room_id)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(captureId, sessionId, deviceId, accountId, gameUuid,
          canonicalJson(context), canonicalJson(sourceContext), classification, context?.roomId ?? null);
      const source = sourceFactory?.({ captureId, sourceContext,
        loadRoundEvents: round => loadRound(captureId, round) });
      if (source) sources.set(captureId, source);
      states.set(captureId, source ? source.getSummary() : initialState(captureId)); checkpointTimes.set(captureId, now());
      return api.getCapture(captureId);
    },
    getCapture(id) { return capture(requireCapture(id)); },
    listCaptures() { return stmt('SELECT * FROM captures ORDER BY capture_id').all().map(capture); },
    listRoomCaptures(roomId) { return stmt('SELECT * FROM captures WHERE room_id=? ORDER BY capture_id').all(roomId).map(capture); },
    bindCaptureContext(id, context, classification = 'unknown') {
      const prior = stmt('SELECT context_json FROM captures WHERE capture_id=?').get(id);
      if (!prior) return null;
      const previous = parse(prior.context_json);
      if (previous?.roomId === context?.roomId && (previous?.revision ?? -1) > (context?.revision ?? -1)) return api.getCapture(id);
      stmt('UPDATE captures SET context_json=?,classification=?,room_id=? WHERE capture_id=?')
        .run(canonicalJson(context ?? {}), classification, context?.roomId ?? null, id);
      return api.getCapture(id);
    },
    updateCaptureStatus(id, status) {
      const c = requireCapture(id);
      const next = { ...parse(c.status_json), ...status };
      stmt('UPDATE captures SET status_json=? WHERE capture_id=?').run(canonicalJson(next), id);
      return next;
    },
    commitCaptureLiveness({ captureId, status, roomSeal = null }) {
      return tx(() => {
        const next = api.updateCaptureStatus(captureId, status);
        const committed = roomSeal ? api.commitRoomSeal(roomSeal) : null;
        return { status: next, committed };
      });
    },
    getSourceState(id) { requireCapture(id); return clone(states.get(id)); },
    getSourceSummary(id) { requireCapture(id); return sources.get(id)?.getSummary() ?? states.get(id); },
    getSourceGameViews(id) {
      requireCapture(id);
      const source = sources.get(id);
      return source?.getGameViews() ?? (source?.getSummary() ? [source.getSummary()] : []);
    },
    getSourceGameRound(id, viewStartSeq, round) {
      requireCapture(id);
      if (!Number.isSafeInteger(viewStartSeq) || viewStartSeq < 1 || !Number.isSafeInteger(round) || round < 0 || round > 100)
        throw new StoreError(422, 'invalid_game_round');
      return sources.get(id)?.getGameRound(viewStartSeq, round) ?? null;
    },
    // Complete summary only; never expose the raw journal through an HTTP API.
    getSourceRound(id, round) {
      requireCapture(id);
      if (!Number.isSafeInteger(round) || round < 0 || round > 100) throw new StoreError(422, 'invalid_round');
      return sources.get(id)?.getRound(round) ?? null;
    },
    appendFrame(id, frame) {
      const current = requireCapture(id);
      if (current.isolated_reason) throw new StoreError(409, 'capture_isolated', current.isolated_reason);
      const { firstSeq, lastSeq, events } = frame;
      if (!Array.isArray(events) || !events.length || !Number.isSafeInteger(firstSeq) || firstSeq < 1
        || !Number.isSafeInteger(lastSeq) || lastSeq !== firstSeq + events.length - 1
        || events.some((e, i) => e.seq !== firstSeq + i)) throw new StoreError(422, 'invalid_frame_sequence');
      // Canonicalizing large player snapshots dominates real replay CPU. Keep
      // one canonical representation per event and reuse it for conflict
      // checks, SourceReducer, the frame envelope, and the events table.
      const canonicalEvents = events.map(canonicalJson);
      const hashes = canonicalEvents.map(hashJson);
      for (let i = 0; i < events.length && events[i].seq <= current.ack; i++) {
        const prior = stmt('SELECT event_hash FROM events WHERE capture_id=? AND seq=?').get(id, events[i].seq);
        if (!prior || prior.event_hash !== hashes[i]) {
          stmt('UPDATE captures SET isolated_reason=? WHERE capture_id=?').run('seq_content_conflict', id);
          throw Object.assign(new StoreError(409, 'seq_content_conflict'), { isolate: 'seq_content_conflict' });
        }
      }
      if (firstSeq > current.ack + 1) return { ack: current.ack, expectedSeq: current.ack + 1, appended: 0, gap: true };
      const addedFrom = events.findIndex(e => e.seq > current.ack);
      const added = addedFrom < 0 ? [] : events.slice(addedFrom);
      if (!added.length) return { ack: current.ack, expectedSeq: current.ack + 1, appended: 0 };
      const retainedHashes = hashes.slice(addedFrom), retainedJson = canonicalEvents.slice(addedFrom);
      const source = sources.get(id);
      let nextState;
      if (source) {
        source.begin();
        try { nextState = source.applyBatch(added, { contentHashes: retainedHashes }).summary; }
        catch (error) { source.rollback(); throw error; }
      } else {
        nextState = clone(states.get(id));
        for (const event of added) nextState = reducer(nextState, event, { captureId: id, replay: false });
      }
      const lastCheckpoint = stmt('SELECT MAX(through_seq) AS seq FROM checkpoints WHERE capture_id=?').get(id).seq ?? 0;
      const checkpointDue = lastSeq - lastCheckpoint >= checkpointEvery
        || now() - (checkpointTimes.get(id) ?? 0) >= checkpointMs
        || added.some(e => e.kind === 'game_ended' || e.kind === 'game_end');
      try { tx(() => {
        const payload = `[${retainedJson.join(',')}]`;
        stmt('INSERT INTO frames VALUES(?,?,?,?,?,?,?,?,?)').run(id, added[0].seq, lastSeq,
          hashJson(payload), JSON.stringify(retainedHashes), '', FRAME_CODEC,
          canonicalJson([...new Set(added.map(e => e.gameRound ?? null))]), now());
        const insert = stmt('INSERT INTO events VALUES(?,?,?,?,?)');
        for (let index = 0; index < added.length; index++) {
          const event = added[index];
          insert.run(id, event.seq, retainedHashes[index], retainedJson[index], event.gameRound ?? null);
        }
        stmt('UPDATE captures SET ack=? WHERE capture_id=?').run(lastSeq, id);
        if (checkpointDue) writeCheckpoint(id, source ? source.snapshot({ copy: false }) : nextState, lastSeq, current.context_revision ?? 0);
      }); } catch (error) { source?.rollback(); throw error; }
      source?.commit();
      states.set(id, nextState); if (checkpointDue) checkpointTimes.set(id, now());
      return { ack: lastSeq, expectedSeq: lastSeq + 1, appended: added.length };
    },
    setFrameHooks(hooks = {}) { frameHooks = hooks; },
    appendFramesBatch(entries) {
      const beforeStates = new Map(states), beforeTimes = new Map(checkpointTimes);
      const affected = [...new Set(entries.map(e => e.captureId))].map(id => sources.get(id)).filter(Boolean);
      const touched = [];
      for (const source of affected) source.begin();
      try {
        const result = tx(() => entries.map(({ captureId, frame, receivedAt }) => {
          const source = sources.get(captureId), priorState = states.get(captureId), priorTime = checkpointTimes.get(captureId);
          source?.begin();
          try {
            return tx(() => {
              if (frameHooks.beforeAppend) {
                touched.push(captureId); frameHooks.beforeAppend(captureId, { receivedAt });
              } else if (Number.isSafeInteger(receivedAt) && receivedAt >= 0) {
                const status = api.getCapture(captureId).status;
                api.updateCaptureStatus(captureId, { lastSeenAt: Math.max(status.lastSeenAt ?? 0, receivedAt) });
              }
              const value = api.appendFrame(captureId, frame);
              if (value.appended > 0 && frameHooks.afterAppend) { touched.push(captureId); frameHooks.afterAppend(captureId, value); }
              source?.commit();
              return { result: value };
            });
          } catch (error) {
            source?.rollback(); states.set(captureId, priorState);
            // Persistent isolation must survive the rolled-back frame savepoint.
            if (error.isolate) stmt('UPDATE captures SET isolated_reason=? WHERE capture_id=?').run(error.isolate, captureId);
            if (priorTime === undefined) checkpointTimes.delete(captureId); else checkpointTimes.set(captureId, priorTime);
            if (touched.at(-1) === captureId) frameHooks.onRollback?.([captureId]);
            return { error };
          }
        }));
        for (const source of affected) source.commit();
        return result;
      } catch (error) {
        for (const source of affected) source.rollback();
        states.clear(); for (const [id, state] of beforeStates) states.set(id, state);
        checkpointTimes.clear(); for (const [id, time] of beforeTimes) checkpointTimes.set(id, time);
        if (touched.length) frameHooks.onRollback?.(touched);
        throw error;
      }
    },
    checkpoint(id, bindingRevision = 0) {
      const c = requireCapture(id);
      tx(() => writeCheckpoint(id, sources.get(id)?.snapshot({ copy: false }) ?? states.get(id), c.ack, bindingRevision)); checkpointTimes.set(id, now());
    },
    readRoundEvents(id, round) {
      requireCapture(id);
      return stmt('SELECT event_json FROM events WHERE capture_id=? AND game_round IS ? ORDER BY seq')
        .all(id, round).map(x => parse(x.event_json));
    },
    putRoomContext(roomId, context) {
      if (!Number.isSafeInteger(context.revision) || context.revision < 0) throw new StoreError(422, 'invalid_context_revision');
      const old = stmt('SELECT * FROM room_state WHERE room_id=?').get(roomId);
      const json = canonicalJson(context);
      if (old && context.revision <= old.context_revision) {
        if (context.revision === old.context_revision && old.context_json === json) return parse(old.context_json);
        throw new StoreError(409, 'context_revision_conflict');
      }
      stmt(`INSERT INTO room_state(room_id,context_revision,context_json) VALUES(?,?,?)
        ON CONFLICT(room_id) DO UPDATE SET context_revision=excluded.context_revision,context_json=excluded.context_json`)
        .run(roomId, context.revision, json);
      return context;
    },
    putResolvedRoomContext(roomId, context, source) {
      if (!Number.isSafeInteger(context.revision) || context.revision < 0) throw new StoreError(422, 'invalid_context_revision');
      return tx(() => {
        const next = mergeResolvedRoomContext(api.getRoomContext(roomId), context, source);
        stmt(`INSERT INTO room_state(room_id,context_revision,context_json) VALUES(?,?,?)
          ON CONFLICT(room_id) DO UPDATE SET context_revision=excluded.context_revision,context_json=excluded.context_json`)
          .run(roomId, next.revision, canonicalJson(next));
        return next;
      });
    },
    putRoomWebState(roomId, webState) {
      if (typeof roomId !== 'string' || !roomId || !webState || typeof webState !== 'object')
        throw new StoreError(422, 'invalid_web_state');
      const updatedAt = now();
      stmt(`INSERT INTO room_web_state(room_id,state_json,updated_at) VALUES(?,?,?)
        ON CONFLICT(room_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`)
        .run(roomId, canonicalJson(webState), updatedAt);
      return { roomId, webState: clone(webState), updatedAt };
    },
    getRoomContext(roomId) { return parse(stmt('SELECT context_json FROM room_state WHERE room_id=?').get(roomId)?.context_json); },
    getRoomContextRevision(roomId) { return stmt('SELECT context_revision FROM room_state WHERE room_id=?').get(roomId)?.context_revision ?? null; },
    getRoomState(roomId) {
      const row = stmt('SELECT * FROM room_state WHERE room_id=?').get(roomId);
      return row && { roomId, context: parse(row.context_json), state: parse(row.state_json),
        contextRevision: row.context_revision, lastRev: row.last_rev, lastSeal: row.last_seal };
    },
    getRoomArchive(roomId) {
      const archive = stmt('SELECT enabled,updated_at FROM room_archive_settings WHERE room_id=?').get(roomId);
      return { enabled: archive?.enabled === 1, updatedAt: archive?.updated_at ?? null };
    },
    readControlRecords(roomId) {
      return stmt('SELECT * FROM control_records WHERE room_id=? ORDER BY rowid').all(roomId)
        .map(r => ({ controlId: r.control_id, roomId: r.room_id, type: r.type, payload: parse(r.canonical_payload) }));
    },
    getControlRecord(controlId) {
      const row = stmt('SELECT * FROM control_records WHERE control_id=?').get(controlId);
      return row ? { controlId, roomId: row.room_id, type: row.type, payload: parse(row.canonical_payload) } : null;
    },
    getRuleSnapshot(snapshotId) {
      return verifiedRuleSnapshot(requireRuleSnapshot(snapshotId));
    },
    getRuleSnapshotManifest(snapshotId) {
      const row = requireRuleSnapshot(snapshotId);
      try {
        let manifest = JSON.parse(row.payload_json);
        if (manifest?.storageVersion === undefined) manifest = encodeLegacyRuleSnapshot(row);
        const refs = values => Array.isArray(values) && values.every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
        if (manifest.storageVersion !== 1 || manifest.header?.digest !== row.digest
            || snapshotId !== `rules-${row.digest}` || manifest.header.roomId !== row.room_id
            || !Array.isArray(manifest.sources) || !manifest.sources.every(source => source && refs(source.roundChunks))
            || !refs(manifest.missingChunks) || !refs(manifest.conflictChunks)) throw new Error();
        return { snapshotId, digest: row.digest, manifest };
      } catch { throw new StoreError(409, 'rule_snapshot_corrupt'); }
    },
    getRuleSnapshotChunk(digest) {
      if (!/^[a-f0-9]{64}$/.test(digest ?? '')) throw new StoreError(404, 'rule_snapshot_chunk_not_found');
      let json = stmt('SELECT payload_json FROM rule_snapshot_chunks WHERE digest=?').get(digest)?.payload_json;
      if (json === undefined) json = legacyChunks.get(digest);
      if (json === undefined) {
        // Old full JSON rows remain usable even after a restart and when the
        // caller already cached their manifest. Normal chunk reads never scan.
        const rows = stmt(`SELECT * FROM rule_snapshots WHERE CASE WHEN json_valid(payload_json)
          THEN json_type(payload_json,'$.storageVersion') IS NULL ELSE 0 END`).iterate();
        for (const row of rows) {
          try { encodeLegacyRuleSnapshot(row); } catch { continue; }
          json = legacyChunks.get(digest); if (json !== undefined) break;
        }
      }
      if (json === undefined) throw new StoreError(404, 'rule_snapshot_chunk_not_found');
      if (typeof json !== 'string' || hashJson(json) !== digest) throw new StoreError(409, 'rule_snapshot_chunk_corrupt');
      return { digest, json };
    },
    getLatestRuleSnapshotRef(roomId) {
      const row = stmt(`SELECT h.snapshot_id,s.digest,h.input_signature FROM rule_snapshot_heads h
        JOIN rule_snapshots s ON s.snapshot_id=h.snapshot_id WHERE h.room_id=?`).get(roomId);
      return row ? { snapshotId: row.snapshot_id, digest: row.digest, inputSignature: row.input_signature } : null;
    },
    getRoomStatus(roomId) {
      const row = stmt('SELECT * FROM room_state WHERE room_id=?').get(roomId);
      const archive = stmt('SELECT enabled,updated_at FROM room_archive_settings WHERE room_id=?').get(roomId);
      const web = stmt('SELECT state_json,updated_at FROM room_web_state WHERE room_id=?').get(roomId);
      return { context: parse(row?.context_json), revision: row?.context_revision ?? 0, lastRev: row?.last_rev ?? 0,
        archive: { enabled: archive?.enabled === 1, updatedAt: archive?.updated_at ?? null },
        webState: web ? { ...parse(web.state_json), updatedAt: web.updated_at } : null,
        captures: api.listRoomCaptures(roomId) };
    },
    setRoomArchive(roomId, enabled) {
      if (typeof roomId !== 'string' || !roomId || typeof enabled !== 'boolean') throw new StoreError(422, 'invalid_archive_toggle');
      const updatedAt = now();
      stmt(`INSERT INTO room_archive_settings(room_id,enabled,updated_at) VALUES(?,?,?)
        ON CONFLICT(room_id) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at`)
        .run(roomId, enabled ? 1 : 0, updatedAt);
      return { roomId, enabled, updatedAt };
    },
    createArchive({ roomId, roomRound, sourceId, archiveId, manifest, rawBytes, compressedBytes, archivePath }) {
      if (![roomId, sourceId, archiveId].every(identifier => typeof identifier === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(identifier))
        || !Number.isSafeInteger(roomRound) || roomRound < 1 || !manifest || !Number.isSafeInteger(rawBytes) || rawBytes < 0
        || !Number.isSafeInteger(compressedBytes) || compressedBytes < 0) throw new StoreError(422, 'invalid_archive_manifest');
      const prior = stmt('SELECT * FROM archives WHERE room_id=? AND room_round=? AND source_id=? AND archive_id=?')
        .get(roomId, roomRound, sourceId, archiveId);
      const json = canonicalJson({ ...manifest, rawBytes, compressedBytes });
      if (prior) {
        if (prior.manifest_json !== json) throw new StoreError(409, 'archive_manifest_conflict');
        return { archiveId, uploadId: archiveId, nextOffset: prior.offset, state: prior.state };
      }
      const target = archivePath || (archiveRoot && join(archiveRoot, roomId, String(roomRound), sourceId, archiveId));
      if (!target) throw new StoreError(503, 'archive_storage_unavailable');
      mkdirSync(dirname(target), { recursive: true });
      const temp = `${target}.upload`;
      if (!existsSync(temp)) writeFileSync(temp, Buffer.alloc(0), { flag: 'wx' });
      stmt('INSERT INTO archives(room_id,room_round,source_id,archive_id,manifest_json,offset,state,path) VALUES(?,?,?,?,?,?,?,?)')
        .run(roomId, roomRound, sourceId, archiveId, json, 0, 'uploading', temp);
      return { archiveId, uploadId: archiveId, nextOffset: 0, state: 'uploading' };
    },
    getArchive(uploadId) {
      const row = stmt('SELECT * FROM archives WHERE archive_id=?').get(uploadId);
      if (!row) throw new StoreError(404, 'archive_not_found');
      return { archiveId: row.archive_id, uploadId: row.archive_id, roomId: row.room_id, roomRound: row.room_round,
        sourceId: row.source_id, manifest: parse(row.manifest_json), nextOffset: row.offset, state: row.state, path: row.path };
    },
    appendArchiveChunk(uploadId, { offset, bytes, sha256 }) {
      const archive = api.getArchive(uploadId);
      if (archive.state !== 'uploading') throw new StoreError(409, 'archive_not_uploading');
      if (!Number.isSafeInteger(offset) || offset < 0 || !Buffer.isBuffer(bytes) || bytes.length > 262144)
        throw new StoreError(422, 'invalid_archive_chunk');
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (sha256 && sha256 !== digest) throw new StoreError(422, 'archive_chunk_hash_mismatch');
      if (offset !== archive.nextOffset) {
        if (offset < archive.nextOffset && offset + bytes.length <= archive.nextOffset) {
          const prior = readFileSync(archive.path).subarray(offset, offset + bytes.length);
          if (Buffer.compare(prior, bytes) === 0) return { nextOffset: archive.nextOffset, duplicate: true };
          throw new StoreError(409, 'archive_chunk_conflict');
        }
        throw new StoreError(409, 'archive_offset_conflict');
      }
      const limit = archive.manifest.compressedBytes;
      if (Number.isSafeInteger(limit) && offset + bytes.length > limit) throw new StoreError(413, 'archive_size_exceeded');
      const fd = readFileSync(archive.path); writeFileSync(archive.path, Buffer.concat([fd, bytes]));
      stmt('UPDATE archives SET offset=? WHERE archive_id=?').run(offset + bytes.length, uploadId);
      return { nextOffset: offset + bytes.length, sha256: digest };
    },
    completeArchive(uploadId, { sha256 } = {}) {
      const archive = api.getArchive(uploadId);
      if (archive.state !== 'uploading') return { archiveId: uploadId, state: archive.state, nextOffset: archive.nextOffset };
      const bytes = readFileSync(archive.path), digest = createHash('sha256').update(bytes).digest('hex');
      if (archive.manifest.compressedBytes !== bytes.length) throw new StoreError(409, 'archive_incomplete');
      if (sha256 && sha256 !== digest) throw new StoreError(409, 'archive_hash_mismatch');
      const complete = archive.path.replace(/\.upload$/, '.complete'); renameSync(archive.path, complete);
      stmt('UPDATE archives SET state=?,path=? WHERE archive_id=?').run('complete', complete, uploadId);
      return { archiveId: uploadId, state: 'complete', nextOffset: bytes.length, sha256: digest };
    },
    listArchives(roomId, roomRound) {
      return stmt('SELECT * FROM archives WHERE room_id=? AND (? IS NULL OR room_round=?) ORDER BY source_id,archive_id')
        .all(roomId, roomRound ?? null, roomRound ?? null).map(row => ({ archiveId: row.archive_id, roomId: row.room_id,
          roomRound: row.room_round, sourceId: row.source_id, manifest: parse(row.manifest_json), nextOffset: row.offset, state: row.state }));
    },
    commitRoomSeal({ roomId, sealId, control, state = undefined, events, ruleSnapshot = null, ruleSnapshotInput = null }) {
      return tx(() => {
        const json = canonicalJson(control);
        if (ruleSnapshot) {
          const { digest, ...bound } = ruleSnapshot;
          if (ruleSnapshotContentHash(bound) !== digest || canonicalJson(control.ruleSnapshotRef ?? null)
              !== canonicalJson({ snapshotId: `rules-${digest}`, digest })) throw new StoreError(409, 'rule_snapshot_content_conflict');
        }
        const previous = stmt('SELECT canonical_payload FROM control_records WHERE control_id=?').get(sealId);
        if (previous) {
          if (previous.canonical_payload !== json) throw new StoreError(409, 'seal_content_conflict');
          return { duplicate: true, lastRev: api.getRoomStatus(roomId).lastRev };
        }
        const room = stmt('SELECT * FROM room_state WHERE room_id=?').get(roomId);
        if (!room) throw new StoreError(404, 'room_context_missing');
        if (ruleSnapshot) {
          const { digest, ...bound } = ruleSnapshot, snapshotId = `rules-${digest}`, context = parse(room.context_json);
          if (!/^[a-f0-9]{64}$/.test(digest ?? '') || ruleSnapshotContentHash(bound) !== digest
              || ruleSnapshot.roomId !== roomId || ruleSnapshot.roomRound !== context.roomRound
              || ruleSnapshot.gameUuid !== context.gameUuid || (ruleSnapshot.attemptId ?? null) !== (context.attemptId ?? null)
              || ruleSnapshot.contextRevision !== room.context_revision || !/^[a-f0-9]{64}$/.test(ruleSnapshotInput ?? '')
              || canonicalJson(control.ruleSnapshotRef ?? null) !== canonicalJson({ snapshotId, digest }))
            throw new StoreError(409, 'rule_snapshot_binding_conflict');
          const prior = stmt('SELECT digest FROM rule_snapshots WHERE snapshot_id=?').get(snapshotId);
          if (prior && prior.digest !== digest) throw new StoreError(409, 'rule_snapshot_content_conflict');
          if (!prior) {
            const payload = ruleSnapshotChunks.encode(ruleSnapshot).json;
            stmt('INSERT INTO rule_snapshots VALUES(?,?,?,?,?,?)').run(snapshotId, roomId, sealId, digest, ruleSnapshotInput, payload);
          }
          stmt(`INSERT INTO rule_snapshot_heads VALUES(?,?,?) ON CONFLICT(room_id) DO UPDATE SET
            snapshot_id=excluded.snapshot_id,input_signature=excluded.input_signature`).run(roomId, snapshotId, ruleSnapshotInput);
        }
        if (control.ruleSnapshotRef) {
          const snapshot = stmt('SELECT room_id,digest FROM rule_snapshots WHERE snapshot_id=?').get(control.ruleSnapshotRef.snapshotId);
          if (snapshot?.room_id !== roomId || snapshot.digest !== control.ruleSnapshotRef.digest)
            throw new StoreError(409, 'rule_snapshot_binding_conflict');
        }
        stmt('INSERT INTO control_records VALUES(?,?,?,?)').run(sealId, roomId, control.type ?? 'seal', json);
        let revision = room.last_rev;
        for (const e of events) {
          stmt('INSERT INTO room_events(room_id,room_rev,event_id,key,value_json,evidence_json,seal_id,context_revision,type) VALUES(?,?,?,?,?,?,?,?,?)')
            .run(roomId, ++revision, e.eventId, e.key, canonicalJson(e.value), canonicalJson(e.evidence ?? []), sealId, room.context_revision, e.type ?? null);
        }
        // The aggregator is rebuilt from room_events, control_records and the
        // durable source summaries, so a seal no longer rewrites a room snapshot.
        if (state === undefined) stmt('UPDATE room_state SET last_rev=?,last_seal=? WHERE room_id=?').run(revision, sealId, roomId);
        else stmt('UPDATE room_state SET state_json=?,last_rev=?,last_seal=? WHERE room_id=?')
          .run(canonicalJson(state), revision, sealId, roomId);
        return { duplicate: false, lastRev: revision };
      });
    },
    readRoomEventsForRoom(roomId) {
      return stmt('SELECT * FROM room_events WHERE room_id=? ORDER BY room_rev').all(roomId).map(roomEvent);
    },
    readRoomEvents({ cursor = 0, limit = 1000 } = {}) {
      return stmt('SELECT * FROM room_events WHERE cursor>? ORDER BY cursor LIMIT ?').all(cursor, Math.min(1000, Math.max(1, limit)))
        .map(roomEvent);
    },
  };
  return api;
}
