import { createJoinCode, finishFromConfirmedRound } from '../tournament.mjs';

export const SCORED_DISBANDED_RECOVERY = '2026-10-21-scored-disbanded-matches-v1';

/** Only confirmed scores qualify, including zero and negative scores. Editable
 * settlement previews never establish that a match has been completed. */
export function recoverScoredDisbandedRoom(source) {
  if (source.phase !== 'disbanded' || source.demo) return null;
  const rounds = (source.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results)
    && round.results.length && round.results.every(result => result.playerId && Number.isFinite(result.finalScore)));
  if (!rounds.length) return null;
  // Do not silently lose malformed confirmed records or change their totals.
  if ((source.rounds ?? []).some(round => round.confirmedAt && !rounds.includes(round))) {
    throw new Error(`已确认结算记录不完整：${source.id}`);
  }
  const room = structuredClone(source);
  room.rounds = structuredClone(rounds);
  finishFromConfirmedRound(room);
  room.revision = (room.revision ?? 0) + 1;
  return room;
}

/** Run at startup before accepting requests (or offline). The marker makes
 * this a historical repair: future intentional dissolutions remain voided.
 * Original archive rows are retained transactionally for audit/rollback.
 * Caller synchronizes its in-memory rooms only after this transaction commits. */
export function recoverScoredDisbandedMatches(db, { at = new Date().toISOString(), currentRooms = {} } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS room_history_migrations (
    id TEXT PRIMARY KEY, applied_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS disbanded_match_recoveries (
    room_id TEXT PRIMARY KEY, state TEXT NOT NULL, restored_at TEXT NOT NULL
  );`);
  const restored = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM room_history_migrations WHERE id=?').get(SCORED_DISBANDED_RECOVERY)) {
      db.exec('COMMIT');
      return { applied: false, restored };
    }
    const hasRooms = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rooms'").get());
    const existingRooms = [...Object.values(currentRooms), ...(hasRooms ? db.prepare('SELECT state FROM rooms').all().map(row => JSON.parse(row.state)) : [])];
    const usedCodes = new Set(existingRooms.map(room => room.joinCode?.toUpperCase()).filter(Boolean));
    for (const row of db.prepare('SELECT room_id,state FROM account_match_history').all()) {
      // An existing room takes precedence over an obsolete archive snapshot.
      const existing = hasRooms ? db.prepare('SELECT state FROM rooms WHERE id=?').get(row.room_id) : null;
      if (existing || Object.hasOwn(currentRooms, row.room_id)) continue;
      const room = recoverScoredDisbandedRoom(JSON.parse(row.state));
      if (!room) continue;
      room.joinCode = room.joinCode?.toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(room.joinCode ?? '') || usedCodes.has(room.joinCode)) room.joinCode = createJoinCode(usedCodes);
      usedCodes.add(room.joinCode);
      db.prepare('INSERT INTO disbanded_match_recoveries(room_id,state,restored_at) VALUES(?,?,?)').run(row.room_id, row.state, at);
      db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(JSON.stringify(room), row.room_id);
      // Historical room browsing uses rooms, whereas account statistics also
      // consume archives. Both stores use the same ID so scores count once.
      if (hasRooms) db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(row.room_id, JSON.stringify(room));
      restored.push(room);
    }
    db.prepare('INSERT INTO room_history_migrations(id,applied_at) VALUES(?,?)').run(SCORED_DISBANDED_RECOVERY, at);
    db.exec('COMMIT');
    return { applied: true, restored };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Legacy JSON cannot share SQLite's transaction. Retry the final JSON write
// from the durable recovery record if a previous startup stopped before rename.
// Later intentional dissolutions are excluded by the current archive phase.
export function recoveredLegacyMatches(db, currentRooms) {
  return db.prepare(`SELECT h.room_id,h.state FROM account_match_history h
    JOIN disbanded_match_recoveries r ON r.room_id=h.room_id`).all()
    .filter(row => !Object.hasOwn(currentRooms, row.room_id))
    .map(row => JSON.parse(row.state)).filter(room => room.phase === 'finished');
}
