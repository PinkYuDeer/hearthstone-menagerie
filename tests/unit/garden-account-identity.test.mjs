import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { AccountHistoryIdentities } from '../../lib/account-history-identities.mjs';
import { CommunityIdentityStore } from '../../lib/community-identities.mjs';
import { GardenAnalyticsStore } from '../../lib/garden-analytics.mjs';

const EARLY = '2026-10-01T10:00:00.000Z', CHANGE = '2026-10-20T10:00:00.000Z', LATE = '2026-10-21T10:00:00.000Z';
const OLD = '原玩家#1234', NEW = '改名玩家#5678';

function fixture(t, { ledger = true } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  const accounts = new AccountStore(db, { now: () => Date.parse(LATE) });
  const seed = (id, name, { tier = 'ordinary', registeredAt = CHANGE } = {}) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,created_at,updated_at)
      VALUES(?,?,'hash','secret',?,?,?,?)`).run(id, name, tier, `invite-${id}`, registeredAt, registeredAt);
    accounts.lifecycle.claim({ id, name }, registeredAt, { registration: true });
    return { id, name };
  };
  const manager = seed('manager', '管理员#9999', { tier: 'management' });
  const original = seed('original', OLD);
  db.exec(`CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE discussion_topics(id TEXT PRIMARY KEY,author_name TEXT,created_at TEXT);`);
  const sidecar = ledger ? new AccountHistoryIdentities(db, { resolveAccount: (name, opts) => accounts.resolveHistoricalAccount(name, opts) }) : null;
  const community = new CommunityIdentityStore(db, { resolveAccountId: (name, opts) => accounts.resolveHistoricalAccount(name, opts),
    deletedAccountIds: name => db.prepare("SELECT id FROM accounts WHERE status='deleted' AND public_name=?").all(name).map(row => row.id) });
  const store = new GardenAnalyticsStore(db, { now: () => Date.parse(LATE), cacheMs: 0 });
  const archive = room => {
    db.prepare('INSERT OR REPLACE INTO account_match_history VALUES(?,?)').run(room.id, JSON.stringify(room));
    sidecar?.syncRoom(room);
  };
  const match = (id = 'historic', at = EARLY, name = OLD) => ({ id, phase: 'finished', createdAt: at,
    players: [{ id: 'player', name }], roundNumber: 1,
    rounds: [{ number: 1, confirmedAt: at, results: [{ playerId: 'player', finalScore: 5 }] }] });
  const member = id => store.members(manager).members.find(row => row.id === id);
  return { db, accounts, seed, manager, original, community, store, sidecar, archive, match, member };
}

test('renamed accounts retain historical garden activity while a new owner of the released name starts fresh', t => {
  const f = fixture(t);
  f.archive(f.match());
  f.accounts.lifecycle.rename(f.original, NEW, CHANGE);
  f.seed('replacement', OLD);
  f.store.reconcileHistory();
  assert.equal(f.member('original').playedRounds, 1);
  assert.equal(f.member('original').name, NEW);
  assert.equal(f.member('original').joinedAt, EARLY);
  assert.equal(f.member('replacement').playedRounds, 0);
  assert.equal(f.member('replacement').visitDays, 0);
  assert.equal(f.member('replacement').joinedAt, CHANGE);
  assert.equal(f.db.prepare('SELECT 1 FROM account_garden_origins WHERE account_id=?').get('replacement'), undefined);
  f.archive(f.match('fresh', LATE));
  f.store.reconcileHistory();
  assert.equal(f.member('replacement').playedRounds, 1);
  assert.equal(f.member('replacement').visitDays, 1);
  assert.equal(f.member('replacement').joinedAt, CHANGE, 'only the new account creation and own activities determine its origin');
});

test('deleted account re-registration restores shared-content editing without copying activity or earliest visits', t => {
  const f = fixture(t);
  f.archive(f.match());
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?,?)').run('old-topic', OLD, EARLY);
  f.community.bind('topic', 'old-topic', 'author', OLD, { accountId: 'original', at: EARLY });
  f.store.reconcileHistory();
  f.accounts.lifecycle.tombstone(f.original, true, CHANGE);
  f.seed('replacement', OLD);
  f.community.inheritSignature(OLD, 'replacement');
  assert.equal(f.community.owner('topic', 'old-topic'), 'replacement');
  assert.equal(f.community.origin('topic', 'old-topic'), 'original');
  f.store.reconcileHistory();
  const member = f.member('replacement');
  assert.equal(member.playedRounds, 0);
  assert.equal(member.discussion.topics, 0);
  assert.equal(member.visitDays, 0);
  assert.equal(member.joinedAt, CHANGE);
  assert.equal(f.member('original'), undefined, 'deleted accounts leave the active member denominator');
  assert.equal(f.db.prepare('SELECT 1 FROM account_garden_origins WHERE account_id=?').get('replacement'), undefined);
});

test('lease-backed legacy activity resolves at its historical instant and never falls back to the current recycled name', t => {
  const f = fixture(t, { ledger: false });
  f.archive(f.match());
  f.accounts.lifecycle.tombstone(f.original, false, CHANGE);
  f.seed('replacement', OLD);
  // Deliberately retain legacy unbound rows: neither timestamp offsets nor old
  // discussion names may transfer activity to the newly registered account.
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?,?)').run('old-topic', OLD, '2026-10-01T18:00:00+08:00');
  f.archive(f.match('undated', 'invalid'));
  f.store.reconcileHistory();
  assert.equal(f.member('replacement').playedRounds, 0);
  assert.equal(f.member('replacement').discussion.topics, 0);
  assert.equal(f.member('replacement').visitDays, 0);
  assert.equal(f.member('replacement').joinedAt, CHANGE);
  f.archive(f.match('fresh', LATE));
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?,?)').run('new-topic', OLD, LATE);
  f.store.reconcileHistory();
  assert.equal(f.member('replacement').playedRounds, 1);
  assert.equal(f.member('replacement').discussion.topics, 1);
});

test('frozen round owners isolate transferred God seats, departed referees and recycled names', t => {
  const f = fixture(t), helper = f.seed('helper', '助手#3333');
  const room = f.match();
  room.players = [];
  room.god = { id: 'shared-god', name: NEW };
  room.judges = [{ id: 'new-judge', name: NEW }];
  room.rounds = [{ number: 1, confirmedAt: EARLY, results: [],
    godResult: { playerId: 'shared-god', judgeName: OLD, finalScore: 3 },
    referees: [{ id: 'old-judge', name: OLD, accountId: 'original' }, { id: 'departed-helper', name: helper.name, accountId: helper.id }] }];
  room.roundNumber = 2;
  f.archive(room);
  f.accounts.lifecycle.rename(f.original, NEW, CHANGE);
  f.seed('replacement', OLD);
  room.rounds.push({ number: 2, confirmedAt: LATE, results: [],
    godResult: { playerId: 'shared-god', judgeName: OLD, finalScore: 4 },
    referees: [{ id: 'replacement-judge', name: OLD, accountId: 'replacement' }] });
  f.archive(room);
  f.store.reconcileHistory();
  assert.equal(f.member('original').playedRounds, 1);
  assert.equal(f.member('replacement').playedRounds, 1);
  assert.equal(f.member('helper').playedRounds, 1);
  assert.equal(f.member('replacement').lastPlayedAt, LATE);
});
