import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { snapshotBeforeStartup } from '#server/http/database-snapshot.mjs';
import { persistentRoom } from '#server/engine/room/records/persistence.mjs';
import { observationReferences } from '#server/engine/room/records/observation-sources.mjs';
import { logNewPhysicalConflicts } from '#server/http/room-conflicts.mjs';

export async function loadState(dataFile) {
  try {
    const state = JSON.parse(await readFile(dataFile, 'utf8'));
    if (state.version !== 1 || !state.rooms || typeof state.rooms !== 'object' || Array.isArray(state.rooms)
      || !state.sessions || typeof state.sessions !== 'object' || Array.isArray(state.sessions)) {
      throw new Error('不支持的数据格式');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`读取赛事数据失败：${error.message}`);
  }
}

// Room state is stored independently in SQLite so a mutation only rewrites
// the affected room row. A JSON state file is only an import source for an
// empty database.
export function openRoomStore(sqliteFile, legacyState) {
  const db = new DatabaseSync(sqliteFile);
  try { snapshotBeforeStartup(db, sqliteFile); }
  catch (error) { db.close(); throw error; }
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA wal_autocheckpoint = 1000;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      state TEXT NOT NULL
    );
  `);
  const roomCount = db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count;
  const sessionCount = db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
  if (roomCount === 0 && sessionCount === 0
    && (Object.keys(legacyState.rooms ?? {}).length || Object.keys(legacyState.sessions ?? {}).length)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const roomInsert = db.prepare('INSERT INTO rooms(id, state) VALUES(?, ?)');
      for (const [id, room] of Object.entries(legacyState.rooms ?? {})) roomInsert.run(id, JSON.stringify(persistentRoom(room)));
      const sessionInsert = db.prepare('INSERT INTO sessions(token, state) VALUES(?, ?)');
      for (const [token, session] of Object.entries(legacyState.sessions ?? {})) sessionInsert.run(token, JSON.stringify(session));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  const rooms = Object.fromEntries(db.prepare('SELECT id, state FROM rooms').all()
    .map(({ id, state }) => [id, JSON.parse(state)]));
  const sessions = Object.fromEntries(db.prepare('SELECT token, state FROM sessions').all()
    .map(({ token, state }) => [token, JSON.parse(state)]));
  return { db, state: { version: 1, rooms, sessions } };
}

export function persistRoomTransition(store, roomId, before, after, extra = () => {}) {
  store.db.exec('BEGIN IMMEDIATE');
  try {
    const beforeRooms = before?.rooms ?? {};
    const afterRooms = after?.rooms ?? {};
    const roomIds = roomId ? [roomId] : new Set([...Object.keys(beforeRooms), ...Object.keys(afterRooms)]);
    const putRoom = store.db.prepare(
      'INSERT INTO rooms(id, state) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state');
    const dropRoom = store.db.prepare('DELETE FROM rooms WHERE id = ?');
    for (const id of roomIds) {
      const previous = beforeRooms[id] ? JSON.stringify(persistentRoom(beforeRooms[id])) : undefined;
      const next = afterRooms[id] ? JSON.stringify(persistentRoom(afterRooms[id])) : undefined;
      if (previous === next) continue;
      if (next) putRoom.run(id, next);
      else dropRoom.run(id);
    }
    // Room actions do not normally touch sessions. Skip the global session
    // scan for those hot paths; only session-creating operations and the
    // player rename action provide these snapshots explicitly.
    if (before && after && Object.hasOwn(before, 'sessions') && Object.hasOwn(after, 'sessions')) {
      const beforeSessions = before.sessions ?? {};
      const afterSessions = after.sessions ?? {};
      const tokens = new Set([...Object.keys(beforeSessions), ...Object.keys(afterSessions)]);
      const put = store.db.prepare(
        'INSERT INTO sessions(token, state) VALUES(?, ?) ON CONFLICT(token) DO UPDATE SET state = excluded.state');
      const drop = store.db.prepare('DELETE FROM sessions WHERE token = ?');
      for (const token of tokens) {
        const previous = beforeSessions[token];
        const next = afterSessions[token];
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        if (next) put.run(token, JSON.stringify(next));
        else drop.run(token);
      }
    }
    extra();
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function persistFullState(store, state) {
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.exec('DELETE FROM rooms; DELETE FROM sessions;');
    const roomInsert = store.db.prepare('INSERT INTO rooms(id, state) VALUES(?, ?)');
    for (const [id, room] of Object.entries(state.rooms ?? {})) roomInsert.run(id, JSON.stringify(persistentRoom(room)));
    const sessionInsert = store.db.prepare('INSERT INTO sessions(token, state) VALUES(?, ?)');
    for (const [token, session] of Object.entries(state.sessions ?? {})) sessionInsert.run(token, JSON.stringify(session));
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

/** One instance per assembled server. All domains share this queue and sentinel;
 * callers retain their existing lifecycle checks inside their operations. */
export function createRoomTransactions({ engine, store }) {
  const observationRepository = engine.options.observationRepository;
  const NO_MUTATION = Symbol('no-mutation');
  const mutationQueues = new Map();

  function queueMutation(operation, key = 'global') {
    const keys = [...new Set(Array.isArray(key) ? key : [key])];
    const previous = Promise.all(keys.map(key => mutationQueues.get(key) ?? Promise.resolve()));
    const task = previous.then(operation);
    const settled = task.catch(() => {});
    for (const key of keys) mutationQueues.set(key, settled);
    void settled.finally(() => {
      for (const key of keys) if (mutationQueues.get(key) === settled) mutationQueues.delete(key);
    });
    return task;
  }

  function transaction(roomId, operation, committed = () => {}, {
    trackSessions = false, scope = 'auto', lockKeys = null, persistExtra = null,
  } = {}) {
    if (typeof roomId === 'function') {
      committed = operation ?? (() => {});
      operation = roomId;
      roomId = null;
    }
    const key = lockKeys ?? roomId ?? 'global';
    const sessionOnly = !roomId && scope === 'sessions';
    return queueMutation(async () => {
      const sourceCheckpoint = observationRepository.checkpoint();
      const before = roomId
        ? { version: 1, rooms: engine.roomState(roomId) ? { [roomId]: engine.roomState(roomId) } : {},
          ...(trackSessions ? { sessions: engine.sessionStates() } : {}) }
        : sessionOnly ? { version: 1, rooms: {}, sessions: engine.sessionStates() } : engine.checkpoint();
      try {
        const result = operation();
        if (result === NO_MUTATION) { observationRepository.rollback(sourceCheckpoint); return null; }
        const after = roomId
          ? { version: 1, rooms: engine.roomState(roomId) ? { [roomId]: engine.roomState(roomId) } : {},
            ...(trackSessions ? { sessions: engine.sessionStates() } : {}) }
          : sessionOnly ? { version: 1, rooms: {}, sessions: engine.sessionStates() } : engine.checkpoint();
        persistRoomTransition(store, roomId, before, after, () => {
          observationRepository.persistReferences(Object.values(after.rooms).flatMap(observationReferences));
          persistExtra?.(result);
        });
        logNewPhysicalConflicts(before.rooms, after.rooms);
        committed(result);
        return result;
      } catch (error) {
        observationRepository.rollback(sourceCheckpoint);
        if (roomId) engine.rollbackRoom(roomId, before.rooms[roomId] ?? null, trackSessions ? before.sessions : undefined);
        else if (sessionOnly) engine.rollbackSessions(before.sessions);
        else engine.rollback(before);
        throw error;
      }
    }, key);
  }

  return { queueMutation, transaction, NO_MUTATION, mutationQueues };
}
