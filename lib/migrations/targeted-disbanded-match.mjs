import { recoverScoredDisbandedRoom } from './scored-disbanded-matches.mjs';

export const TARGETED_DISBANDED_RESTORE = 'targeted-disbanded-match-v1';

function ensureRecoveryTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS disbanded_match_recoveries (
    room_id TEXT PRIMARY KEY, state TEXT NOT NULL, restored_at TEXT NOT NULL
  )`);
}

function archivedRow(db, roomId) {
  const row = db.prepare('SELECT room_id,state FROM account_match_history WHERE room_id=?').get(roomId);
  if (!row) throw new Error(`未找到解散对局：${roomId}`);
  return row;
}

export function planTargetedDisbandedMatchRestore(db, roomId) {
  if (typeof roomId !== 'string' || !roomId.trim()) throw new Error('必须指定 room ID');
  const row = archivedRow(db, roomId.trim());
  const source = JSON.parse(row.state);
  const existing = db.prepare("SELECT state FROM rooms WHERE id=?").get(roomId.trim());
  if (existing) {
    const current = JSON.parse(existing.state);
    return { alreadyRestored: current.phase === 'finished', roomId: roomId.trim(), phase: current.phase, title: current.title };
  }
  const restored = recoverScoredDisbandedRoom(source);
  if (!restored) throw new Error(`对局没有可恢复的完整已确认结算：${roomId}`);
  return {
    alreadyRestored: false,
    roomId: restored.id,
    title: restored.title,
    joinCode: restored.joinCode,
    originalPhase: source.phase,
    restoredPhase: restored.phase,
    confirmedRounds: restored.rounds.length,
    resultCounts: restored.rounds.map(round => round.results.length),
    revision: restored.revision,
  };
}

export function applyTargetedDisbandedMatchRestore(db, roomId, { at = new Date().toISOString() } = {}) {
  const normalizedId = String(roomId ?? '').trim();
  if (!normalizedId) throw new Error('必须指定 room ID');
  ensureRecoveryTable(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = archivedRow(db, normalizedId);
    const existing = db.prepare('SELECT state FROM rooms WHERE id=?').get(normalizedId);
    if (existing) {
      const current = JSON.parse(existing.state);
      if (current.phase === 'finished') {
        db.exec('COMMIT');
        return { applied: false, alreadyRestored: true, room: current };
      }
      throw new Error(`房间已存在且状态不是已完赛：${normalizedId}`);
    }
    if (db.prepare('SELECT 1 FROM disbanded_match_recoveries WHERE room_id=?').get(normalizedId)) {
      throw new Error(`对局已有恢复记录，拒绝重复覆盖：${normalizedId}`);
    }
    const source = JSON.parse(row.state);
    const restored = recoverScoredDisbandedRoom(source);
    if (!restored) throw new Error(`对局没有可恢复的完整已确认结算：${normalizedId}`);
    db.prepare('INSERT INTO disbanded_match_recoveries(room_id,state,restored_at) VALUES(?,?,?)')
      .run(normalizedId, row.state, at);
    db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(JSON.stringify(restored), normalizedId);
    db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(normalizedId, JSON.stringify(restored));
    db.exec('COMMIT');
    return { applied: true, alreadyRestored: false, room: restored };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
