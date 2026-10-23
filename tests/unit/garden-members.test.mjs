import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { gardenMembers } from '../../lib/garden-members.mjs';

const AS_OF = Date.parse('2026-10-22T08:00:00Z');
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT,redeemed_invite_id TEXT,created_at TEXT,password_hash TEXT,email TEXT);
    CREATE TABLE account_website_activity(account_id TEXT,last_seen_at TEXT);
    CREATE TABLE account_website_visit_days(account_id TEXT,business_day TEXT);
    CREATE TABLE account_refresh_coin_ledger(account_id TEXT,kind TEXT,amount REAL,business_day TEXT,created_at TEXT);`);
  const account = (id, name = id, verified = true) => db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)')
    .run(id, name, verified ? `invite-${id}` : null, '2026-01-01', 'secret', 'private@example.com');
  return { db, account, run: rooms => gardenMembers(db, { rooms: new Map(rooms ?? []), asOf: AS_OF }) };
}
function entry(id, rounds, extra = {}) {
  return [id, { room: { id, phase: 'finished', players: [{ id: 'p', name: '甲' }], ...extra },
    players: new Map((extra.players ?? [{ id: 'p', name: '甲' }]).map(player => [player.id, player.name])), rounds: new Map(rounds.map(round => [round.number, round])) }];
}
const round = (number, confirmedAt, extra = {}) => ({ number, confirmedAt, results: [{ playerId: 'p', finalScore: 0 }], ...extra });

test('members count verified accounts, settled participation and Beijing days without disbanded or future plays', t => {
  const f = fixture(t);
  f.account('a', '甲'); f.account('b', '乙'); f.account('c', '旁观'); f.account('u', '游客', false);
  f.db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)').run('empty', '空邀请', '', '2026-01-01', '', '');
  const result = f.run([
    entry('one', [
      round(1, '2026-10-21T15:59:59.999Z', { referees: [{ accountId: 'a', name: '甲' }, { name: '乙' }], godResult: { judgeName: '甲', finalScore: 2 } }),
      round(2, '2026-10-21T16:00:00Z', { referees: [{ name: '乙' }] }),
      round(3, '2026-10-22T08:00:00.001Z'),
      round(4, 'bad-date'),
    ]),
    entry('empty', [round(1, '2026-10-22', { results: [{ playerId: 'p', finalScore: null }], referees: [{ name: '旁观' }] })], { phase: 'disbanded' }),
    entry('demo', [round(1, '2026-10-22')]),
  ].map(item => item[0] === 'demo' ? [item[0], { ...item[1], excluded: true }] : item));
  assert.deepEqual(result.summary, { registeredAccounts: 3, playedAccounts: 2, multiDayVisitors: 2, multiDayPlayers: 2,
    playRate: 2 / 3 * 100, multiDayVisitRate: 2 / 3 * 100, multiDayPlayRate: 2 / 3 * 100 });
  const a = result.members.find(member => member.id === 'a');
  assert.equal(a.playedRounds, 3); assert.equal(a.playedTournaments, 1); assert.equal(a.playDays, 2);
  assert.equal(a.played7dRounds, 2); assert.equal(a.lastPlayedAt, '2026-10-21T16:00:00.000Z');
  assert.equal(result.coverage.undatedPlayedRounds, 1);
  assert.equal(result.members.find(member => member.id === 'c').playedRounds, 0);
  assert.ok(!JSON.stringify(result).includes('secret')); assert.ok(!JSON.stringify(result).includes('private@example.com'));
});

test('visit days require real visit rows or valid positive check-ins, never account creation or last-seen seeds', t => {
  const f = fixture(t); f.account('a'); f.account('b'); f.account('c');
  for (const day of ['2026-10-21', '2026-10-21', '2026-10-22', '2026-10-23', '2026-02-30']) {
    f.db.prepare('INSERT INTO account_website_visit_days VALUES(?,?)').run('a', day);
  }
  const check = (id, kind, amount, day, time) => f.db.prepare('INSERT INTO account_refresh_coin_ledger VALUES(?,?,?,?,?)').run(id, kind, amount, day, time);
  check('b', 'check_in', 1, '2026-10-21', '2026-10-21 23:59:59');
  check('b', 'check_in', 1, '2026-10-22', '2026-10-22T00:00:00+08:00');
  check('b', 'check_in', 1, '2026-10-20', '2026-10-21'); // mismatched day
  check('b', 'check_in', 1, '2026-10-22', '2026-10-22T08:00:00.001Z');
  check('c', 'consume', 1, '2026-10-21', '2026-10-21');
  check('c', 'check_in', 0, '2026-10-21', '2026-10-21');
  check('c', 'check_in', 1, '2026-10-22', 'invalid');
  f.db.prepare('INSERT INTO account_website_activity VALUES(?,?)').run('c', '2026-10-22T08:00:00Z');
  const output = f.run();
  assert.equal(output.summary.multiDayVisitors, 2);
  assert.equal(output.members.find(member => member.id === 'b').discussion.checkIns, 2);
  assert.equal(output.members.find(member => member.id === 'c').visitDays, 0);
  assert.equal(output.members.find(member => member.id === 'c').lastSeenAt, '2026-10-22T08:00:00.000Z');
  assert.equal(output.summary.playedAccounts, 0);
});

test('historical referees and God attribution prevent assigning later room judges to earlier rounds', t => {
  const f = fixture(t); f.account('p', '甲'); f.account('old', '旧上帝'); f.account('new', '新上帝'); f.account('aux', '后来裁判');
  const result = f.run([entry('room', [
    round(1, '2026-10-20', { referees: [{ name: '旧上帝' }], godResult: { judgeName: '旧上帝', finalScore: 0 } }),
    round(2, '2026-10-21', { referees: [{ name: '新上帝' }, { name: '后来裁判' }], godResult: { judgeName: '新上帝', finalScore: 1 } }),
    round(3, '2026-10-22', { referees: [], godResult: null }),
  ], { god: { name: '新上帝' }, judges: [{ name: '后来裁判' }] })]);
  assert.equal(result.members.find(member => member.id === 'old').playedRounds, 1);
  assert.equal(result.members.find(member => member.id === 'new').playedRounds, 1);
  assert.equal(result.members.find(member => member.id === 'aux').playedRounds, 1);
});

test('identity matching uses NFC, explicit IDs and suppresses ambiguous names and future discussion rows', t => {
  const f = fixture(t); f.account('a', 'é'); f.account('b', '同名'); f.account('c', '同名');
  f.db.exec(`CREATE TABLE discussion_topics(author_name TEXT,created_at TEXT);
    CREATE TABLE discussion_comments(author_name TEXT,account_id TEXT,created_at TEXT);
    CREATE TABLE discussion_votes(voter_identity TEXT,created_at TEXT);
    CREATE TABLE discussion_comment_votes(voter_name TEXT,voter_account_id TEXT,created_at TEXT);
    CREATE TABLE discussion_boosts(author_name TEXT,created_at TEXT);`);
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?)').run(' e\u0301 ', '2026-10-21');
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?)').run('é', '2026-10-23');
  f.db.prepare('INSERT INTO discussion_comments VALUES(?,?,?)').run('é', 'b', '2026-10-21');
  f.db.prepare('INSERT INTO discussion_comments VALUES(?,?,?)').run('é', 'unknown', '2026-10-21');
  f.db.prepare('INSERT INTO discussion_votes VALUES(?,?)').run('e\u0301', null);
  f.db.prepare('INSERT INTO discussion_comment_votes VALUES(?,?,?)').run('同名', 'c', '2026-10-21');
  f.db.prepare('INSERT INTO discussion_boosts VALUES(?,?)').run('同名', '2026-10-21');
  const output = f.run();
  assert.deepEqual(output.members.find(member => member.id === 'a').discussion,
    { topics: 1, comments: 0, topicVotes: 1, commentVotes: 0, boosts: 0, checkIns: 0 });
  assert.equal(output.members.find(member => member.id === 'b').discussion.comments, 1);
  assert.equal(output.members.find(member => member.id === 'c').discussion.commentVotes, 1);
  assert.equal(output.coverage.ambiguousNames, 1);
  assert.equal(output.coverage.discussionTables.length, 5);
});

test('recent rounds use seven Beijing calendar days and the exact as-of cutoff', t => {
  const f = fixture(t); f.account('a', '甲');
  const output = f.run([entry('r', [round(1, '2026-10-15T15:59:59.999Z'), round(2, '2026-10-15T16:00:00Z'), round(3, AS_OF), round(4, AS_OF + 1)])]);
  assert.equal(output.members[0].playedRounds, 3);
  assert.equal(output.members[0].played7dRounds, 2);
  assert.equal(output.members[0].lastPlayedAt, new Date(AS_OF).toISOString());
});

test('explicit participant accounts resolve same-name players and valid scored legacy God rounds', t => {
  const f = fixture(t); f.account('a', '同名'); f.account('b', '同名'); f.account('god', '上帝');
  const output = f.run([entry('r', [
    round(1, '2026-10-21', { results: [
      { playerId: 'p', accountId: 'a', name: '同名', finalScore: -3 },
      { playerId: 'p', accountId: 'a', name: '同名', finalScore: -3 },
    ], referees: [{ account_id: 'a', name: '同名' }] }),
    round(2, undefined, { results: [], godResult: { judgeName: '上帝', finalScore: 0 } }),
    round(3, '2026-10-22', { results: [{ playerId: 'p', name: '同名', finalScore: 0 }], referees: [] }),
  ], { players: [{ id: 'p', name: '同名' }] })]);
  assert.equal(output.members.find(member => member.id === 'a').playedRounds, 1);
  assert.equal(output.members.find(member => member.id === 'b').playedRounds, 0);
  assert.equal(output.members.find(member => member.id === 'god').playedRounds, 1);
  assert.equal(output.members.find(member => member.id === 'god').playDays, 0);
});

test('missing legacy tables are compatible and aggregation does not write the database', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const empty = gardenMembers(db, { asOf: AS_OF });
  assert.equal(empty.summary.registeredAccounts, 0); assert.equal(empty.summary.playRate, 0);
  assert.equal(empty.coverage.available, false);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all(), []);
  db.exec('CREATE TABLE accounts(id TEXT,name TEXT,redeemed_invite_id TEXT); INSERT INTO accounts VALUES(\'a\',\'甲\',\'invite\')');
  const legacy = gardenMembers(db, { asOf: AS_OF, rooms: new Map([entry('old', [round(1, undefined)], { phase: 'finished' })]) });
  assert.equal(legacy.members[0].playedRounds, 1); assert.equal(legacy.members[0].playDays, 0); assert.equal(legacy.members[0].joinedAt, null);
  assert.equal(legacy.coverage.visitDaysAvailable, false);
  assert.throws(() => gardenMembers(db, { asOf: 'invalid' }), /时间无效/);
});

test('minimal account schema keeps the verified denominator without inventing names or dates', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec("CREATE TABLE accounts(id TEXT,redeemed_invite_id TEXT); INSERT INTO accounts VALUES('a','invite'),('u',NULL)");
  const result = gardenMembers(db, { asOf: AS_OF });
  assert.equal(result.summary.registeredAccounts, 1);
  assert.equal(result.members[0].name, ''); assert.equal(result.members[0].joinedAt, null);
  assert.equal(result.coverage.available, true);
});
