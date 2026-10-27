import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { recoverScoredDisbandedRoom, recoverScoredDisbandedMatches, recoveredLegacyMatches } from '../../lib/migrations/scored-disbanded-matches.mjs';
import { applyTargetedDisbandedMatchRestore, planTargetedDisbandedMatchRestore } from '../../lib/migrations/targeted-disbanded-match.mjs';
import { accountStats } from '../../lib/account-stats.mjs';

function archivedFixture() {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '归档裁判#1234', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: '历史恢复测试', plannedRounds: 3 });
  for (let index = 0; index < 8; index++) {
    const player = engine.createSession({ name: `恢复选手${index}#${1000 + index}`, role: 'player' });
    engine.action(created.id, player.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(created.id).revision });
  }
  const room = engine.getPrivateRoom(created.id);
  const ids = room.players.map(player => player.id);
  const results = ids.map((playerId, index) => ({ playerId, rank: index + 1, baseScore: 7 - index, skillScore: -1,
    adjustment: 0, finalScore: 6 - index, note: '', trace: [] }));
  const last = { number: 1, confirmedAt: '2026-10-20T12:00:00Z', rankings: ids, picks: Object.fromEntries(ids.map((id, index) => [id, index + 2])),
    skills: [], bans: {}, combatEvents: [], skillTrace: [], referees: [{ name: judge.name, kind: 'god' }],
    results, god: structuredClone(room.current.god), godResult: { playerId: room.god.id, kind: 'god', judgeName: judge.name, finalScore: -2 } };
  room.phase = 'disbanded'; room.rounds = [last]; room.roundNumber = 2;
  room.totals = Object.fromEntries([...results, last.godResult].map(result => [result.playerId, result.finalScore]));
  room.current.skills = [{ id: 'unfinished', status: 'pending' }];
  room.current.skillResults = [{ playerId: ids[0], finalScore: 999 }];
  return { engine, room, judge };
}

function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  return db;
}
function archive(db, room) {
  db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(room.id, JSON.stringify(room));
}

test('recovery retains confirmed scores and referee snapshots and discards unfinished progress without recalculation', () => {
  const { room } = archivedFixture(), before = structuredClone(room);
  const recovered = recoverScoredDisbandedRoom(room);
  assert.deepEqual(room, before);
  assert.equal(recovered.phase, 'finished');
  assert.equal(recovered.roundNumber, 1);
  assert.deepEqual(recovered.rounds, before.rounds);
  assert.deepEqual(recovered.totals, before.totals);
  assert.deepEqual(recovered.current.skillResults, before.rounds[0].results);
  assert.deepEqual(recovered.current.godResult, before.rounds[0].godResult);
  assert.deepEqual(recovered.current.referees, before.rounds[0].referees);
  assert.deepEqual(recovered.winnerIds, [room.players[0].id]);
  assert.equal(recovered.revision, room.revision + 1);
  const engine = new TournamentEngine({ rooms: { [room.id]: recovered } });
  assert.equal(engine.listRooms()[0].phase, 'finished');
  assert.equal(accountStats(engine, room.players[0].name).summary.rounds, 1);
});

test('zero/negative results qualify; no confirmed scores, previews, demos and non-disbanded rooms do not', () => {
  const { room } = archivedFixture();
  room.rounds[0].results.forEach(result => { result.finalScore = 0; });
  assert.equal(recoverScoredDisbandedRoom(room).phase, 'finished');
  room.rounds[0].results.forEach(result => { result.finalScore = -1; });
  assert.equal(recoverScoredDisbandedRoom(room).phase, 'finished');
  for (const change of [{ rounds: [] }, { rounds: [{ results: [{ playerId: 'x', finalScore: 8 }] }] }, { demo: {} }, { phase: 'finished' }, { phase: 'playing' }]) {
    assert.equal(recoverScoredDisbandedRoom({ ...room, ...change }), null);
  }
});

test('migration atomically restores archive and room browser, saves originals and runs once', t => {
  const db = database(t), { room } = archivedFixture(), original = JSON.stringify(room);
  archive(db, room);
  const first = recoverScoredDisbandedMatches(db);
  assert.equal(first.restored.length, 1);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms').get().state).phase, 'finished');
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history').get().state).phase, 'finished');
  assert.equal(db.prepare('SELECT state FROM disbanded_match_recoveries').get().state, original);
  assert.deepEqual(recoverScoredDisbandedMatches(db), { applied: false, restored: [] });
  // A later, intentional dissolution is never undone on restart.
  const future = structuredClone(room); future.id = 'future-void'; archive(db, future);
  assert.equal(recoverScoredDisbandedMatches(db).restored.length, 0);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(future.id).state).phase, 'disbanded');
});

test('migration preserves a live authoritative room and no-score archives', t => {
  const db = database(t), { room } = archivedFixture(); archive(db, room);
  const live = { ...room, phase: 'playing' };
  db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(room.id, JSON.stringify(live));
  const empty = { ...room, id: 'empty', rounds: [] }; archive(db, empty);
  assert.equal(recoverScoredDisbandedMatches(db).restored.length, 0);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms').get().state).phase, 'playing');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM disbanded_match_recoveries').get().n, 0);
});

test('targeted restoration revives one newly disbanded scored match and preserves the original archive', t => {
  const db = database(t), { room } = archivedFixture();
  archive(db, room);
  const plan = planTargetedDisbandedMatchRestore(db, room.id);
  assert.deepEqual(plan, {
    alreadyRestored: false, roomId: room.id, title: room.title, joinCode: room.joinCode,
    originalPhase: 'disbanded', restoredPhase: 'finished', confirmedRounds: 1, resultCounts: [8], revision: room.revision + 1,
  });
  const original = JSON.stringify(room);
  const result = applyTargetedDisbandedMatchRestore(db, room.id, { at: '2026-10-27T14:00:00.000Z' });
  assert.equal(result.applied, true);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get(room.id).state).phase, 'finished');
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(room.id).state).phase, 'finished');
  assert.equal(db.prepare('SELECT state,restored_at FROM disbanded_match_recoveries WHERE room_id=?').get(room.id).state, original);
  assert.equal(planTargetedDisbandedMatchRestore(db, room.id).alreadyRestored, true);
  assert.equal(applyTargetedDisbandedMatchRestore(db, room.id).alreadyRestored, true);
});

test('migration rolls back every restored room and marker if any confirmed score record is malformed', t => {
  const db = database(t), { room } = archivedFixture(); archive(db, room);
  const invalid = structuredClone(room); invalid.id = 'invalid';
  invalid.rounds.push({ number: 2, confirmedAt: '2026-10-20T13:00:00Z', results: [{ playerId: 'x', finalScore: '8' }] });
  archive(db, invalid);
  assert.throws(() => recoverScoredDisbandedMatches(db), /结算记录不完整/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM rooms').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM room_history_migrations').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM disbanded_match_recoveries').get().n, 0);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(room.id).state).phase, 'disbanded');
});

test('recovered short codes remain unique against existing rooms and other restored archives', t => {
  const db = database(t), { room } = archivedFixture();
  room.joinCode = 'AAAAAA'; archive(db, room);
  const second = structuredClone(room); second.id = 'second'; archive(db, second);
  db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run('active', JSON.stringify({ id: 'active', joinCode: 'AAAAAA', phase: 'playing' }));
  const restored = recoverScoredDisbandedMatches(db).restored;
  assert.equal(new Set(['AAAAAA', ...restored.map(room => room.joinCode)]).size, 3);
  for (const room of restored) {
    assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get(room.id).state).joinCode, room.joinCode);
    assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(room.id).state).joinCode, room.joinCode);
  }
});

test('legacy recovery retries after a lost JSON write but does not revive future intentional dissolutions', t => {
  const db = database(t), { room } = archivedFixture();
  db.exec('DROP TABLE rooms'); archive(db, room);
  const first = recoverScoredDisbandedMatches(db);
  assert.equal(first.restored.length, 1);
  assert.equal(recoverScoredDisbandedMatches(db).applied, false);
  assert.deepEqual(recoveredLegacyMatches(db, {}), first.restored);
  assert.deepEqual(recoveredLegacyMatches(db, { [room.id]: first.restored[0] }), []);
  db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(JSON.stringify(room), room.id);
  assert.deepEqual(recoveredLegacyMatches(db, {}), []);
});
