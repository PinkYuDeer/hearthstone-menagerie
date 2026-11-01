import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountHistoryIdentities } from '../../lib/account-history-identities.mjs';
import { accountAnimals, accountPlayerRounds, accountStats } from '../../lib/account-stats.mjs';

const oldTag = '原名#1234', newTag = '新名#5678';
const early = '2026-10-01T00:00:00.000Z', later = '2026-11-01T00:00:00.000Z';
const result = (playerId, finalScore, extra = {}) => ({ playerId, finalScore, baseScore: finalScore, rank: 1, ...extra });
const room = (id = 'old-room', name = oldTag, createdAt = early) => ({
  id, title: id, phase: 'finished', roundNumber: 1, createdAt,
  players: [{ id: 'player', name }], god: { id: 'god-seat', name: '上帝#7777' }, judges: [],
  rounds: [{ number: 1, confirmedAt: createdAt, picks: { player: 21 }, results: [result('player', 7)] }],
});

function fixture(t, resolveAccount) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys = ON; CREATE TABLE accounts (id TEXT PRIMARY KEY);
    INSERT INTO accounts(id) VALUES('original'),('replacement'),('helper');`);
  return { db, store: new AccountHistoryIdentities(db, { resolveAccount }) };
}

function historyFor(store, accountId, rooms, loads = []) {
  return store.historyFor(accountId, ids => {
    loads.push(ids);
    return { rooms: Object.fromEntries(ids.map(id => [id, rooms[id]]).filter(([, value]) => value)) };
  });
}

test('stable ownership survives rename and name reuse without changing history or transferring scores', t => {
  const resolveAccount = (name, { at }) => name === oldTag ? at < later ? 'original' : 'replacement'
    : name === newTag ? 'original' : null;
  const { store } = fixture(t, resolveAccount);
  const old = room(), fresh = room('new-room', oldTag, later);
  const before = structuredClone(old);
  store.sync({ rooms: { [old.id]: old } });
  store.bindParticipant(fresh.id, 'player', 'replacement');
  store.syncRoom(fresh);
  const rooms = { [old.id]: old, [fresh.id]: fresh }, loads = [];
  const original = { id: 'original', name: newTag }, replacement = { id: 'replacement', name: oldTag };
  const ownHistory = historyFor(store, original.id, rooms, loads);
  assert.deepEqual(loads, [[old.id]], 'the indexed account view loads only its own archived rooms');
  assert.equal(accountStats(ownHistory, original).summary.totalScore, 7);
  assert.equal(accountPlayerRounds(ownHistory, original), 1);
  assert.equal(accountAnimals(ownHistory, original).animals[0].uses, 1);
  assert.deepEqual(accountStats(historyFor(store, replacement.id, rooms), replacement).matches.map(match => match.roomId), [fresh.id]);
  assert.deepEqual(old, before, 'neither migration nor account reads rewrite original names');
  assert.equal(accountStats(ownHistory, replacement).summary.tournaments, 0, 'a matching mutable name cannot bypass the ledger');
});

test('account-object statistics fail closed without a stable owner while the standalone name interface remains compatible', () => {
  const match = room(), history = { rooms: { [match.id]: match } };
  assert.equal(accountStats(history, { id: 'replacement', name: oldTag }).summary.rounds, 0);
  assert.equal(accountPlayerRounds(history, { id: 'replacement', name: oldTag }), 0);
  assert.equal(accountStats(history, oldTag).summary.rounds, 1);
  match.players[0].accountId = 'original';
  assert.equal(accountStats(history, { id: 'original', name: newTag }).summary.rounds, 1);
  assert.equal(accountPlayerRounds(history, { id: 'original', name: newTag }), 1);
});

test('God transfer and departed auxiliary participation use immutable round owners instead of the shared God seat', t => {
  const names = new Map([[oldTag, 'original'], [newTag, 'replacement'], ['助手#9999', 'helper']]);
  const { store } = fixture(t, name => names.get(name));
  const match = room();
  match.players = [{ id: 'player', name: '其他选手#8888' }];
  match.god.name = newTag;
  match.judges = [{ id: 'judge-new', name: newTag }];
  match.roundNumber = 2;
  match.rounds = [
    { number: 1, confirmedAt: early, results: [], godResult: result('god-seat', 8, { judgeName: oldTag, borrowedRoleId: 21 }),
      referees: [{ id: 'judge-old', name: oldTag, role: 'god' }, { id: 'gone-helper', name: '助手#9999', role: 'auxiliary' }] },
    { number: 2, confirmedAt: later, results: [], godResult: result('god-seat', -3, { judgeName: newTag, borrowedRoleId: 21 }),
      referees: [{ id: 'judge-new', name: newTag, role: 'god' }] },
  ];
  store.syncRoom(match);
  const rooms = { [match.id]: match };
  const first = accountStats(historyFor(store, 'original', rooms), { id: 'original', name: '再次改名#4444' });
  const second = accountStats(historyFor(store, 'replacement', rooms), { id: 'replacement', name: newTag });
  const helper = accountStats(historyFor(store, 'helper', rooms), { id: 'helper', name: '助手#9999' });
  assert.equal(first.summary.totalScore, 8);
  assert.equal(second.summary.totalScore, -3);
  assert.equal(first.summary.rounds, 1);
  assert.equal(second.summary.rounds, 1);
  assert.equal(first.matches[0].place, null);
  assert.equal(helper.summary.tournaments, 1);
  assert.equal(helper.summary.rounds, 0);
  assert.equal(helper.matches[0].role, 'judge');
  assert.equal(store.ownerForParticipant(match.id, 'judge-new'), 'replacement');
  assert.equal(store.ownerForParticipant(match.id, 'god-seat'), null, 'a transferable God seat is never a stable person identity');
  assert.throws(() => store.bindParticipant(match.id, 'god-seat', 'replacement'), { code: 'HISTORY_GOD_SEAT_BINDING_FORBIDDEN' });
});

test('an unclaimed old record cannot be acquired through later matching names or a fresh process instance', t => {
  let owner = null;
  const { db, store } = fixture(t, () => owner);
  const match = room();
  store.syncRoom(match);
  owner = 'replacement';
  const restarted = new AccountHistoryIdentities(db, { resolveAccount: () => owner });
  restarted.syncRoom({ ...match, title: 'title does not change participation' });
  assert.deepEqual(restarted.roomIds('replacement'), []);
  match.rounds.push({ ...match.rounds[0], number: 2 });
  restarted.syncRoom(match);
  assert.deepEqual(restarted.roomIds('replacement'), [], 'adding a round does not reassign frozen unknown participants');
  restarted.bindParticipant(match.id, 'player', 'replacement');
  restarted.syncRoom(match);
  assert.deepEqual(restarted.roomIds('replacement'), [match.id], 'an explicit authenticated participant binding can claim an unowned player');
});

test('conflicting participant bindings and failed sync transactions preserve prior ownership', t => {
  const { db, store } = fixture(t, name => name === oldTag ? 'original' : null);
  const match = room();
  store.syncRoom(match);
  assert.throws(() => store.bindParticipant(match.id, 'player', 'replacement'), { code: 'HISTORY_IDENTITY_CONFLICT' });
  assert.deepEqual(store.roomIds('replacement'), []);
  store.bindParticipant(match.id, 'player', 'original');
  assert.equal(store.ownerForParticipant(match.id, 'player'), 'original');
  assert.throws(() => store.bindParticipant(match.id, 'player', 'replacement'), { code: 'HISTORY_IDENTITY_CONFLICT' });
  const count = db.prepare('SELECT COUNT(*) AS count FROM account_history_participants').get().count;
  const broken = room('broken');
  broken.players[0].accountId = 'missing-account';
  assert.throws(() => store.syncRoom(broken), /FOREIGN KEY constraint failed/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_history_participants').get().count, count);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_history_room_versions WHERE room_id = ?').get('broken').count, 0);
});

test('startup backfill is idempotent, excludes simulations, and does not scan archive loaders for absent owners', t => {
  let resolutions = 0;
  const { db, store } = fixture(t, name => { resolutions++; return name === oldTag ? 'original' : null; });
  const match = room(), tutorial = { ...room('tutorial'), demo: { mode: 'player' } };
  assert.equal(store.sync({ rooms: { [match.id]: match, [tutorial.id]: tutorial } }).rooms, 1);
  const calls = resolutions;
  assert.deepEqual(store.sync({ rooms: { [match.id]: match } }), { rooms: 0, inserted: 0, claimed: 0 });
  assert.equal(resolutions, calls);
  assert.deepEqual(store.sync({ rooms: { [match.id]: match }, tutorialExamples: false }), { rooms: 0, inserted: 0, claimed: 0 });
  store.historyFor('replacement', () => assert.fail('an empty account must not scan historical rooms'));
  const plan = db.prepare('EXPLAIN QUERY PLAN SELECT DISTINCT room_id FROM account_history_participants WHERE account_id = ?').all('original');
  assert.ok(plan.some(row => row.detail.includes('account_history_participants_owner_idx')));
});

test('achievement candidates resolve by their original earned time rather than their current mutable name', t => {
  const { store } = fixture(t, (name, { at }) => name === oldTag ? at < later ? 'original' : 'replacement' : null);
  assert.equal(store.accountForEvent({ name: oldTag, earnedAt: early }), 'original');
  assert.equal(store.accountForEvent({ name: oldTag, earnedAt: later }), 'replacement');
  assert.equal(store.accountForEvent({ accountId: 'original', name: oldTag, earnedAt: later }), 'original');
  assert.equal(store.accountForEvent({ name: 'unknown#0000', earnedAt: early }), null);
});

test('departed players retained only in seat history or offline snapshots keep their original account-owned results', t => {
  const { store } = fixture(t, name => name === oldTag ? 'original' : name === newTag ? 'replacement' : null);
  const match = room();
  match.players = [];
  match.seatHistory = { 1: { playerId: 'departed', name: oldTag, accountId: 'original' } };
  match.offlineDepartures = { disconnected: { playerSnapshot: { id: 'disconnected', name: newTag } } };
  match.rounds[0].results = [result('departed', 7), result('disconnected', -2)];
  match.rounds[0].picks = { departed: 21, disconnected: 22 };
  store.sync(match);
  const rooms = { [match.id]: match };
  assert.equal(accountStats(historyFor(store, 'original', rooms), { id: 'original', name: 'later#9999' }).summary.totalScore, 7);
  assert.equal(accountStats(historyFor(store, 'replacement', rooms), { id: 'replacement', name: newTag }).summary.totalScore, -2);
  assert.equal(accountPlayerRounds(historyFor(store, 'original', rooms), { id: 'original' }), 1);
});

test('only the unique original name claim may inherit unclaimed pre-registration history', t => {
  const { db, store } = fixture(t, () => null);
  const match = room();
  store.syncRoom(match);
  assert.equal(store.claimUnclaimed(oldTag, 'original'), 0, 'a missing name registry cannot authorize legacy inheritance');
  db.exec(`CREATE TABLE account_name_history(account_id TEXT,name TEXT,claimed_at TEXT,released_at TEXT);
    INSERT INTO account_name_history VALUES('original','${oldTag}','0001-01-01T00:00:00.000Z',NULL);`);
  assert.equal(store.claimUnclaimed(oldTag, 'original'), 1);
  assert.deepEqual(store.roomIds('original'), [match.id]);
  const unclaimed = room('still-unclaimed');
  store.syncRoom(unclaimed);
  db.prepare('UPDATE account_name_history SET released_at=? WHERE account_id=?').run(later, 'original');
  db.prepare('INSERT INTO account_name_history VALUES(?,?,?,NULL)').run('replacement', oldTag, later);
  assert.equal(store.claimUnclaimed(oldTag, 'replacement'), 0);
  assert.equal(store.claimUnclaimed(oldTag, 'original'), 0);
  assert.deepEqual(store.roomIds('replacement'), []);
  assert.equal(db.prepare('SELECT account_id FROM account_history_participants WHERE room_id=? AND role=?').get(unclaimed.id, 'player').account_id, null);
});
