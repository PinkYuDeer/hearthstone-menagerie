import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine, finishFromConfirmedRound } from '../../lib/tournament.mjs';
import { gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { planXhfDp6FlamingoRepair, applyXhfDp6FlamingoRepair } from '../../lib/migrations/xhfdp6-flamingo.mjs';

const OWNER = '唛唛唛朴#5320';
const AT = '2026-10-22T00:00:00+08:00';
function fixture() {
  const names = ['彩虹丨孑然#5920', '目不转睛啊#5537', '其他选手#1234', OWNER, '第五位#1234', 'zxy#53833', '第七位#1234', '第八位#1234'];
  const players = names.map((name, index) => ({ id: `p${index + 1}`, name, seat: index + 1 }));
  const room = { id: '6fe69516-191b-4765-ad60-6f6dab537399', joinCode: 'XHFDP6', title: '火烈鸟补录测试',
    phase: 'finished', revision: 20, roundNumber: 3, plannedRounds: 3, workflowVersion: 2,
    players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: {},
    god: { id: 'god-test', name: '裁判#1001', roleId: 29 },
    rounds: [], totals: Object.fromEntries([...players.map(p => [p.id, 0]), ['god-test', 0]]) };
  const engine = new TournamentEngine();
  for (let number = 1; number <= 3; number++) {
    room.roundNumber = number;
    room.current = { rankings: players.map(p => p.id), eliminationRounds: {},
      picks: Object.fromEntries(players.map(p => [p.id, number === 3 && p.id === 'p4' ? 25 : number === 3 && p.id === 'p6' ? 19 : 1])),
      adjustments: number === 3 ? { p4: 2 } : {}, notes: number === 3 ? { p4: '技能修正' } : {},
      skills: number === 3 ? [
        { id: 'flamingo', playerId: 'p4', roleId: 25, payload: { targetId: 'p1' }, status: 'approved' },
        { id: 'duck', playerId: 'p6', roleId: 19, payload: { targetId: 'p4' }, status: 'approved' },
      ] : [],
      combatEvents: number === 3 ? [{ id: 'kill-1', killerId: 'p1', victimId: 'p8', gameRound: 9, lethal: true },
        { id: 'kill-2', killerId: 'p1', victimId: 'p3', gameRound: 11, lethal: true }] : [],
      god: { boundPlayerId: 'p2', borrowedRoleId: 1, effectStartRound: 1 } };
    engine.calculateSkills(room);
    const results = engine.results(room), godResult = engine.godResult(room, results);
    room.rounds.push({ ...structuredClone(room.current), number, confirmedAt: `2026-10-21T${12 + number}:00:00.000Z`, results, godResult });
    for (const result of [...results, godResult]) room.totals[result.playerId] += result.finalScore;
  }
  finishFromConfirmedRound(room);
  return room;
}

test('historical repair records the actual final kill, replaces adjustment, recalculates duck averaging and earns mastermind', () => {
  const original = fixture(), before = structuredClone(original);
  assert.equal(gameplayAchievementEvents(original).some(e => e.id === 'mastermind_flamingo'), false);
  const { room, achievement } = planXhfDp6FlamingoRepair(original, AT);
  assert.deepEqual(original, before, 'planning never mutates the original room');
  assert.deepEqual(room.rounds.slice(0, 2), before.rounds.slice(0, 2));
  const last = room.rounds[2], owner = last.results.find(r => r.playerId === 'p4'), duck = last.results.find(r => r.playerId === 'p6');
  assert.equal(owner.adjustment, 0);
  assert.equal(owner.finalScore, 6.25);
  assert.equal(duck.finalScore, 6.25);
  assert.equal(owner.skillScore, 1.25);
  assert.equal(duck.skillScore, 3.25);
  const added = last.combatEvents.at(-1);
  assert.equal(added.gameRound, 12);
  assert.equal(added.killerId, 'p1');
  assert.equal(added.victimId, 'p2');
  assert.equal(owner.trace.find(t => t.combatEventId === added.id).delta, 1.5);
  assert.equal(last.skillTrace.filter(t => t.combatEventId === added.id).length, 1);
  assert.equal(room.current.adjustments.p4, 0);
  assert.deepEqual(room.current.skillResults, last.results);
  assert.equal(room.totals.p4, original.totals.p4 - 0.25);
  assert.equal(room.totals.p6, original.totals.p6 - 0.25);
  assert.equal(room.totals['god-test'], original.totals['god-test']);
  assert.equal(last.confirmedAt, original.rounds[2].confirmedAt);
  assert.equal(room.revision, original.revision + 1);
  assert.equal(achievement.id, 'mastermind_flamingo');
  assert.equal(achievement.name, OWNER);
  assert.equal(achievement.earnedAt, last.confirmedAt);
});

test('repair rejects unrelated rooms, changed corrections, conflicting kills and rule drift', () => {
  for (const alter of [
    room => { room.joinCode = 'OTHER1'; },
    room => { room.phase = 'playing'; },
    room => { room.rounds[2].results.find(r => r.playerId === 'p4').adjustment = 1; },
    room => { room.rounds[2].skills[0].payload.targetId = 'p7'; },
    room => { room.rounds[2].combatEvents.push({ id: 'already', killerId: 'p7', victimId: 'p2', gameRound: 12, lethal: true }); },
    room => { room.rounds[2].results[0].finalScore += 100; },
  ]) {
    const room = fixture(); alter(room);
    const before = structuredClone(room);
    assert.throws(() => planXhfDp6FlamingoRepair(room, AT));
    assert.deepEqual(room, before);
  }
});

function database(t, { archive = true, account = true } = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec(`CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT UNIQUE,redeemed_invite_id TEXT);
    CREATE TABLE account_achievements(account_id TEXT,tier TEXT,earned_at TEXT,PRIMARY KEY(account_id,tier));
    CREATE TABLE account_achievement_events(account_id TEXT,tier TEXT,event_key TEXT,earned_at TEXT,PRIMARY KEY(account_id,tier,event_key));`);
  const room = fixture(), state = JSON.stringify(room);
  db.prepare('INSERT INTO rooms VALUES(?,?)').run(room.id, state);
  if (archive) db.prepare('INSERT INTO account_match_history VALUES(?,?)').run(room.id, state);
  if (account) db.prepare('INSERT INTO accounts VALUES(?,?,?)').run('owner-account', OWNER, 'redeemed-invite');
  return { db, room, state };
}

test('transaction updates both stores and unlock/notification once, preserving the original snapshot', t => {
  const { db, room, state } = database(t);
  assert.equal(applyXhfDp6FlamingoRepair(db, AT).applied, true);
  assert.equal(db.prepare('SELECT state FROM rooms').get().state, db.prepare('SELECT state FROM account_match_history').get().state);
  assert.equal(db.prepare('SELECT previous_state FROM room_data_repairs').get().previous_state, state);
  assert.deepEqual({ ...db.prepare('SELECT tier,earned_at FROM account_achievements').get() }, { tier: 'mastermind_flamingo', earned_at: room.rounds[2].confirmedAt });
  const notice = db.prepare('SELECT title,url FROM account_notifications').get();
  assert.match(notice.title, /幕后凶手/);
  assert.equal(notice.url, '/profile#achievements');
  const corrected = db.prepare('SELECT state FROM rooms').get().state;
  assert.equal(applyXhfDp6FlamingoRepair(db, AT).applied, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_achievements').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_achievement_events').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_notifications').get().n, 1);
  assert.equal(db.prepare('SELECT state FROM rooms').get().state, corrected);
});

test('missing account or notification failure rolls the entire repair back', t => {
  const { db, state } = database(t, { account: false });
  assert.throws(() => applyXhfDp6FlamingoRepair(db, AT), /唛唛账户/);
  assert.equal(db.prepare('SELECT state FROM rooms').get().state, state);
  db.prepare('INSERT INTO accounts VALUES(?,?,?)').run('owner-account', OWNER, 'redeemed-invite');
  db.exec(`CREATE TABLE account_notifications(id INTEGER PRIMARY KEY,account_id TEXT,kind TEXT,title TEXT,body TEXT,url TEXT,event_key TEXT,created_at TEXT,read_at TEXT,UNIQUE(account_id,event_key));
    CREATE TRIGGER reject_notification BEFORE INSERT ON account_notifications BEGIN SELECT RAISE(ABORT,'notification unavailable'); END;`);
  assert.throws(() => applyXhfDp6FlamingoRepair(db, AT), /notification unavailable/);
  assert.equal(db.prepare('SELECT state FROM rooms').get().state, state);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_achievements').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_achievement_events').get().n, 0);
});

test('active room history needs no duplicate archive row', t => {
  const { db } = database(t, { archive: false });
  assert.equal(applyXhfDp6FlamingoRepair(db, AT).applied, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_match_history').get().n, 0);
});
