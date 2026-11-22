import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createAccountHistory } from '#server/http/account-history.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const engine = new RoomEngine();
  const judge = engine.createSession({ name: 'HistoryJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Original history room' });
  const history = createAccountHistory({ db, roomStates: () => engine.roomStates() });
  const action = (type, payload = {}) => engine.action(room.id, judge.token,
    { type, ...payload, revision: engine.roomRevision(room.id) });
  return { db, engine, room, action, ...history };
}

test('账号历史存储：同id归档upsert，live覆盖归档；每次读入当前live和最新归档值', t => {
  const h = fixture(t);
  const original = structuredClone(h.engine.storedRoom(h.room.id));
  h.archiveRoom(h.room.id, original);
  h.action('rename_room', { title: 'Updated archived room' });
  const updated = structuredClone(h.engine.storedRoom(h.room.id));
  h.archiveRoom(h.room.id, updated);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS count FROM account_match_history').get().count, 1);
  h.action('rename_room', { title: 'Live room wins' });
  const live = h.accountHistory();
  assert.equal(stored(live.rooms[h.room.id]).title, 'Live room wins');
  h.action('dissolve_room', { voidMatchConfirmed: true });
  assert.deepEqual(h.accountHistory().rooms[h.room.id], updated);
  assert.equal(stored(live.rooms[h.room.id]).title, 'Live room wins');
  h.archiveRoom(h.room.id, original);
  assert.deepEqual(h.accountHistory().rooms[h.room.id], original);
});

test('账号历史存储：归档沿用调用方事务并可回滚，不改phase；身份同名调用在无社区表时短路', t => {
  const h = fixture(t);
  const snapshot = structuredClone(h.engine.storedRoom(h.room.id));
  assert.equal(h.db.isTransaction, false);
  h.db.exec('BEGIN IMMEDIATE');
  try {
    h.archiveRoom(h.room.id, snapshot);
    assert.equal(h.db.isTransaction, true);
    assert.deepEqual(JSON.parse(h.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(h.room.id).state),
      snapshot);
  } finally { h.db.exec('ROLLBACK'); }
  assert.equal(h.db.prepare('SELECT COUNT(*) AS count FROM account_match_history').get().count, 0);
  assert.equal(h.db.isTransaction, false);
  h.archiveRoom(h.room.id, snapshot);
  assert.equal(h.db.isTransaction, false);
  assert.equal(stored(JSON.parse(h.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(h.room.id).state)).phase,
    stored(snapshot).phase);
  assert.doesNotThrow(() => h.migrateDiscussionIdentity('HistoryJudge#1001', 'HistoryJudge#1001'));
  assert.equal(h.db.isTransaction, false);
});
