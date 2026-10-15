import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { migrateAccountIdentities, migrateIdentityState } from '../../lib/migrations/account-identities.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  new AccountStore(db);
  db.exec(`
    CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL);
    CREATE TABLE discussion_topics(id TEXT PRIMARY KEY,author_name TEXT NOT NULL,author_token TEXT NOT NULL,body TEXT NOT NULL,title TEXT NOT NULL);
    CREATE TABLE discussion_comments(id TEXT PRIMARY KEY,topic_id TEXT REFERENCES discussion_topics(id),author_name TEXT NOT NULL,body TEXT NOT NULL);
    CREATE TABLE discussion_boosts(id TEXT PRIMARY KEY,topic_id TEXT REFERENCES discussion_topics(id),author_name TEXT NOT NULL,body TEXT NOT NULL);
    CREATE TABLE discussion_votes(topic_id TEXT REFERENCES discussion_topics(id),voter_identity TEXT NOT NULL,voter_name TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(topic_id,voter_identity));
    CREATE TABLE discussion_comment_votes(comment_id TEXT REFERENCES discussion_comments(id),voter_identity TEXT NOT NULL,voter_name TEXT NOT NULL,direction INTEGER NOT NULL CHECK(direction IN(-1,1)),created_at TEXT NOT NULL,PRIMARY KEY(comment_id,voter_identity));
  `);
  return db;
}

function account(db, id, name, fields = {}) {
  const values = { password: 'test-password-hash', management: 'test-management-hash', setup: 1, tier: 'ordinary', issued: 0, invite: null, legacy: 1, ...fields };
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,password_setup_required,invite_tier,issued_count,redeemed_invite_id,is_legacy,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, name, values.password, values.management, values.setup, values.tier, values.issued, values.invite, values.legacy, '2026-10-01', '2026-10-01');
}

function topic(db) {
  db.prepare('INSERT INTO discussion_topics VALUES(?,?,?,?,?)').run('topic', '旧名', 'secret-token', '旧名说 VMABAW 可行。', '旧名的新动物');
  db.prepare('INSERT INTO discussion_comments VALUES(?,?,?,?)').run('comment', 'topic', '旧名', '旧名评论正文');
  db.prepare('INSERT INTO discussion_boosts VALUES(?,?,?,?)').run('boost', 'topic', '旧名', '旧名支持正文');
}

test('state identity metadata changes while free text, IDs, tokens and input remain intact', () => {
  const old = {
    title: '旧名的赛事', judgeName: '旧名', players: [{ id: '旧名', name: '旧名', sessionToken: '旧名' }],
    current: { submissions: [{ submittedBy: { name: '旧名' }, body: '旧名', summary: '旧名确认' }] },
    rounds: [{ godResult: { judgeName: '旧名', detail: '旧名的结果' } }],
    notes: '旧名', rule: '旧名', authorName: '旧名', playerName: '旧名',
  };
  const next = migrateIdentityState(old, { 旧名: '选手#1234' });
  assert.equal(next.judgeName, '选手#1234');
  assert.equal(next.players[0].name, '选手#1234');
  assert.equal(next.rounds[0].godResult.judgeName, '选手#1234');
  assert.equal(next.current.submissions[0].submittedBy.name, '选手#1234');
  assert.equal(next.authorName, '选手#1234');
  assert.equal(next.playerName, '选手#1234');
  assert.equal(next.players[0].id, '旧名');
  assert.equal(next.players[0].sessionToken, '旧名');
  assert.equal(next.title, old.title);
  assert.equal(next.notes, old.notes);
  assert.equal(next.current.submissions[0].body, '旧名');
  assert.equal(next.current.submissions[0].summary, '旧名确认');
  assert.equal(old.judgeName, '旧名');
});

test('explicit aliases are case sensitive and normalize Unicode keys and targets', () => {
  const next = migrateIdentityState({ actors: [{ name: 'vmabaw#5959' }, { name: 'VMABAW#5959' }, { name: 'VmaBAW#5959' }, { name: 'e\u0301' }] },
    new Map([['vmabaw#5959', 'VMABAW#5959'], ['é', 'e\u0301#1234']]));
  assert.deepEqual(next.actors.map(row => row.name), ['VMABAW#5959', 'VMABAW#5959', 'VmaBAW#5959', 'é#1234']);
  assert.throws(() => migrateIdentityState({}, new Map([['é', '甲#1'], ['e\u0301', '乙#2']])), { code: 'IDENTITY_MIGRATION_CONFLICT' });
});

test('migrates live rooms, sessions, archived God history and discussion ownership without changing content', t => {
  const db = fixture(t);
  const room = { judgeName: '旧名', players: [{ id: 'p1', name: '另名' }], rounds: [{ godResult: { judgeName: '旧名' } }], current: { recordedBy: { name: '旧名' } } };
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('room', JSON.stringify(room));
  db.prepare('INSERT INTO sessions VALUES(?,?)').run('unchanged-token', JSON.stringify({ name: '旧名', token: 'unchanged-token' }));
  db.prepare('INSERT INTO account_match_history VALUES(?,?)').run('archive', JSON.stringify(room));
  topic(db);
  db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)').run('topic', '旧名', '旧名', '2026-10-01');
  const result = migrateAccountIdentities(db, { 旧名: '新的#1234', 另名: '另位#1234' });
  assert.equal(result.tables.rooms, 1);
  assert.equal(result.tables.sessions, 1);
  assert.equal(result.tables.account_match_history, 1);
  assert.equal(result.tables.discussion_topics, 1);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM account_match_history').get().state).rounds[0].godResult.judgeName, '新的#1234');
  assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM sessions').get().state), { name: '新的#1234', token: 'unchanged-token' });
  assert.equal(db.prepare('SELECT author_name FROM discussion_comments').get().author_name, '新的#1234');
  assert.equal(db.prepare('SELECT author_name FROM discussion_boosts').get().author_name, '新的#1234');
  assert.equal(db.prepare('SELECT body FROM discussion_topics').get().body, '旧名说 VMABAW 可行。');
  assert.equal(db.prepare('SELECT title FROM discussion_topics').get().title, '旧名的新动物');
  assert.equal(db.prepare('SELECT author_token FROM discussion_topics').get().author_token, 'secret-token');
  assert.equal(migrateAccountIdentities(db, { 旧名: '新的#1234', 另名: '另位#1234' }).changedRows, 0);
});

test('merges unbound legacy accounts into the existing BattleTag and preserves target credentials and valid sessions', t => {
  const db = fixture(t);
  account(db, 'source', 'vmabaw#5959', { setup: 0, tier: 'beta', issued: 1, password: 'legacy-source-password' });
  account(db, 'target', 'VMABAW#5959', { setup: 0, tier: 'sponsor', issued: 2, invite: 'bound', legacy: 0, password: 'target-authenticated-password' });
  const insertInvite = db.prepare('INSERT INTO account_invites(id,code,code_digest,tier,issuer_id,expires_at,created_at,redeemed_by,redeemed_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
  insertInvite.run('bound', 'BOUND', 'hash-bound', 'sponsor', null, null, '2026-10-01', 'target', '2026-10-01', null);
  insertInvite.run('issued', 'ISSUED', 'hash-issued', 'ordinary', 'source', null, '2026-10-01', 'source', '2026-10-01', null);
  db.prepare("UPDATE account_invites SET grant_tier = 'friendship' WHERE id = 'issued'").run();
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run('source-token-hash', 'source', '2026-10-01', '2099-01-01');
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run('target-token-hash', 'target', '2026-10-01', '2099-01-01');
  db.prepare('INSERT INTO account_legacy_tokens VALUES(?,?)').run('legacy-token-hash', 'source');
  db.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('source', 'beta', '2026-10-01');
  db.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('source', 'sponsor', '2026-09-01');
  db.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('target', 'sponsor', '2026-10-01');
  db.prepare('INSERT INTO account_meta VALUES(?,?)').run('developer_bootstrap', 'issued');
  const result = migrateAccountIdentities(db, { 'vmabaw#5959': 'VMABAW#5959' });
  assert.equal(result.accountsMerged, 1);
  assert.equal(result.revokedSessions, 1);
  assert.equal(result.revokedLegacyTokens, 1);
  const target = db.prepare('SELECT * FROM accounts').get();
  assert.equal(target.id, 'target');
  assert.equal(target.name, 'VMABAW#5959');
  assert.equal(target.password_hash, 'target-authenticated-password');
  assert.equal(target.redeemed_invite_id, 'bound');
  assert.equal(target.issued_count, 3);
  assert.equal(target.invite_tier, 'sponsor');
  assert.equal(db.prepare('SELECT account_id FROM account_sessions').get().account_id, 'target');
  assert.equal(db.prepare("SELECT issuer_id,redeemed_by FROM account_invites WHERE id='issued'").get().issuer_id, 'target');
  assert.equal(db.prepare("SELECT issuer_id,redeemed_by FROM account_invites WHERE id='issued'").get().redeemed_by, 'target');
  assert.equal(db.prepare("SELECT earned_at FROM account_achievements WHERE tier='sponsor'").get().earned_at, '2026-09-01');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_achievements').get().n, 2);
  const profile = new AccountStore(db).profile('target');
  assert.equal(profile.hasFriendshipInvite, true);
  assert.equal(profile.inviteLimit, 12);
  assert.equal(profile.remaining, 9);
  assert.equal(db.prepare('SELECT value FROM account_meta').get().value, 'issued');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(migrateAccountIdentities(db, { 'vmabaw#5959': 'VMABAW#5959' }).changedRows, 0);
  assert.equal(Object.hasOwn(result, 'password_hash'), false);
});

test('identity merging preserves planning quota and rewrites adoption recipients without duplicating rewards on replay', t => {
  const db = fixture(t);
  account(db, 'source', '旧策划', { issued: 0 });
  account(db, 'target', '策划#1234', { setup: 0, invite: 'bound', legacy: 0 });
  const reward = db.prepare('INSERT INTO account_invite_rewards(account_id,kind,source_id,topic_id,title,amount,earned_at) VALUES(?,?,?,?,?,?,?)');
  reward.run('source', 'topic_author', 'topic-1', 'topic-1', '旧策划的原文标题', 3, '2026-10-01');
  reward.run('source', 'topic_support', 'topic-2', 'topic-2', '第二条议题', 1, '2026-10-01');
  reward.run('target', 'topic_support', 'topic-2', 'topic-2', '第二条议题', 1, '2026-10-02');
  reward.run('source', 'comment_author', 'comment-1', 'topic-2', '第二条议题', 1, '2026-10-01');
  reward.run('target', 'topic_support', 'topic-3', 'topic-3', '第三条议题', 1, '2026-10-02');
  db.exec(`CREATE TABLE discussion_adoption_reward_snapshots(kind TEXT,source_id TEXT,recipients_json TEXT,created_at TEXT,PRIMARY KEY(kind,source_id))`);
  const recipients = [{kind:'topic_author',sourceId:'topic-1',topicId:'topic-1',title:'旧策划的原文标题',name:'旧策划'}];
  db.prepare('INSERT INTO discussion_adoption_reward_snapshots VALUES(?,?,?,?)').run('topic', 'topic-1', JSON.stringify(recipients), '2026-10-01');
  migrateAccountIdentities(db, {'旧策划':'策划#1234'});
  const accounts = new AccountStore(db);
  const profile = accounts.profile('target');
  assert.equal(profile.discussionRewardQuota, 1);
  assert.equal(profile.inviteLimit, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_invite_rewards').get().count, 4);
  const rewritten = JSON.parse(db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots').get().recipients_json);
  assert.equal(rewritten[0].name, '策划#1234');
  assert.equal(rewritten[0].title, '旧策划的原文标题');
  accounts.recordDiscussionRewards(rewritten);
  assert.equal(accounts.profile('target').discussionRewardQuota, 1);
  assert.equal(migrateAccountIdentities(db, {'旧策划':'策划#1234'}).changedRows, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('renames a single account while keeping its ID, invitation, and password and revoking old authentication', t => {
  const db = fixture(t);
  account(db, 'source', '旧名', { setup: 0, invite: 'bound', legacy: 0 });
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run('source-session', 'source', '2026-10-01', '2099-01-01');
  const result = migrateAccountIdentities(db, { 旧名: '新的#1234' });
  assert.equal(result.accountsRenamed, 1);
  assert.equal(result.accountsMerged, 0);
  assert.equal(result.revokedSessions, 1);
  assert.equal(db.prepare('SELECT name FROM accounts').get().name, '新的#1234');
  assert.equal(db.prepare('SELECT id FROM accounts').get().id, 'source');
  assert.equal(db.prepare('SELECT redeemed_invite_id FROM accounts').get().redeemed_invite_id, 'bound');
});

test('aliases casting duplicate topic votes become one vote; newest conflicting comment vote wins', t => {
  const db = fixture(t);
  topic(db);
  const topicVote = db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)');
  topicVote.run('topic', '旧名', '旧名', '2026-10-01');
  topicVote.run('topic', '别名', '别名', '2026-10-03');
  topicVote.run('topic', '新的#1234', '新的#1234', '2026-10-02');
  const commentVote = db.prepare('INSERT INTO discussion_comment_votes VALUES(?,?,?,?,?)');
  commentVote.run('comment', '旧名', '旧名', 1, '2026-10-01');
  commentVote.run('comment', '别名', '别名', -1, '2026-10-03');
  commentVote.run('comment', '新的#1234', '新的#1234', 1, '2026-10-02');
  const mapping = { 旧名: '新的#1234', 别名: '新的#1234' };
  const result = migrateAccountIdentities(db, mapping);
  assert.equal(result.votesMerged, 4);
  assert.deepEqual({ ...db.prepare('SELECT * FROM discussion_votes').get() }, { topic_id: 'topic', voter_identity: '新的#1234', voter_name: '新的#1234', created_at: '2026-10-03' });
  assert.equal(db.prepare('SELECT direction FROM discussion_comment_votes').get().direction, -1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_comment_votes').get().n, 1);
  assert.equal(db.prepare('SELECT body FROM discussion_boosts').get().body, '旧名支持正文');
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

test('merging identities with unique Boost rows retains the latest active reason and removes withdrawn reasons', t => {
  const db = fixture(t);
  account(db, 'source', '旧名');
  account(db, 'target', '新的#1234', { setup: 0, invite: 'bound', legacy: 0 });
  topic(db);
  db.exec(`ALTER TABLE discussion_boosts ADD COLUMN created_at TEXT NOT NULL DEFAULT '2026-10-01';
    CREATE UNIQUE INDEX discussion_boosts_author_idx ON discussion_boosts(topic_id,author_name)`);
  const addBoost = db.prepare('INSERT INTO discussion_boosts(id,topic_id,author_name,body,created_at) VALUES(?,?,?,?,?)');
  addBoost.run('z-old-id', 'topic', '新的#1234', '较旧的支持理由', '2026-10-02');
  addBoost.run('a-latest-id', 'topic', '别名', '别名的最新支持理由保留全文', '2026-10-03');
  addBoost.run('withdrawn', 'topic', '已撤回#3456', '已经撤回的支持理由', '2026-10-04');
  const addVote = db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)');
  addVote.run('topic', '旧名', '旧名', '2026-10-01');
  addVote.run('topic', '新的#1234', '新的#1234', '2026-10-02');
  addVote.run('topic', '别名', '别名', '2026-10-03');
  const mapping = { 旧名: '新的#1234', 别名: '新的#1234' };

  const result = migrateAccountIdentities(db, mapping);
  assert.equal(result.accountsMerged, 1);
  assert.equal(result.votesMerged, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM discussion_votes').get().count, 1);
  assert.deepEqual({ ...db.prepare('SELECT * FROM discussion_boosts').get() }, {
    id: 'a-latest-id', topic_id: 'topic', author_name: '新的#1234',
    body: '别名的最新支持理由保留全文', created_at: '2026-10-03',
  });
  assert.equal(result.tables.discussion_boosts, 4);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('legacy Boost rows without timestamps merge deterministically under a uniqueness constraint', t => {
  const db = fixture(t);
  topic(db);
  db.prepare('INSERT INTO discussion_boosts VALUES(?,?,?,?)').run('z-boost', 'topic', '别名', '无时间戳的另一支持理由');
  db.exec('CREATE UNIQUE INDEX discussion_boosts_author_idx ON discussion_boosts(topic_id,author_name)');
  const addVote = db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)');
  addVote.run('topic', '旧名', '旧名', '2026-10-01');
  addVote.run('topic', '别名', '别名', '2026-10-02');
  const mapping = { 旧名: '新的#1234', 别名: '新的#1234' };

  migrateAccountIdentities(db, mapping);
  assert.deepEqual({ ...db.prepare('SELECT * FROM discussion_boosts').get() }, {
    id: 'z-boost', topic_id: 'topic', author_name: '新的#1234', body: '无时间戳的另一支持理由',
  });
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

test('dry run returns actual counts while rolling back account, room and vote changes', t => {
  const db = fixture(t);
  account(db, 'legacy', '旧名');
  topic(db);
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('r', JSON.stringify({ players: [{ name: '旧名' }] }));
  const mapping = { 旧名: '新的#1234' };
  const trial = migrateAccountIdentities(db, mapping, { dryRun: true });
  assert.equal(trial.dryRun, true);
  assert.ok(trial.changedRows > 0);
  assert.equal(db.prepare('SELECT name FROM accounts').get().name, '旧名');
  assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms').get().state).players[0].name, '旧名');
  assert.equal(db.prepare('SELECT author_name FROM discussion_topics').get().author_name, '旧名');
  const applied = migrateAccountIdentities(db, mapping);
  assert.equal(applied.changedRows, trial.changedRows);
});

test('two occupied room seats mapping to one BattleTag reject the entire migration', t => {
  const db = fixture(t);
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('ok-first', JSON.stringify({ judgeName: '旧名', players: [] }));
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('conflict', JSON.stringify({ players: [{ id: 'a', name: '旧名' }, { id: 'b', name: '别名' }] }));
  assert.throws(() => migrateAccountIdentities(db, { 旧名: '同人#1234', 别名: '同人#1234' }), error => error.code === 'IDENTITY_MIGRATION_CONFLICT' && error.details.roomId === 'conflict');
  assert.equal(JSON.parse(db.prepare("SELECT state FROM rooms WHERE id='ok-first'").get().state).judgeName, '旧名');
});

test('bound source account conflict rolls back earlier state migration and keeps both authenticated credentials', t => {
  const db = fixture(t);
  account(db, 'source', '旧名', { setup: 0, invite: 'invite-source', password: 'source-authenticated', legacy: 0 });
  account(db, 'target', '新的#1234', { setup: 0, invite: 'invite-target', password: 'target-authenticated', legacy: 0 });
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('room', JSON.stringify({ judgeName: '旧名' }));
  assert.throws(() => migrateAccountIdentities(db, { 旧名: '新的#1234' }), { code: 'IDENTITY_MIGRATION_CONFLICT' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 2);
  assert.equal(db.prepare("SELECT password_hash FROM accounts WHERE id='source'").get().password_hash, 'source-authenticated');
  assert.equal(JSON.parse(db.prepare('SELECT state FROM rooms').get().state).judgeName, '旧名');
});

test('invalid JSON and invalid BattleTags leave all data unchanged', t => {
  const db = fixture(t);
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('first', JSON.stringify({ judgeName: '旧名' }));
  db.prepare('INSERT INTO rooms VALUES(?,?)').run('invalid', '{bad json');
  assert.throws(() => migrateAccountIdentities(db, { 旧名: '新的#1234' }), /无效 JSON/);
  assert.equal(JSON.parse(db.prepare("SELECT state FROM rooms WHERE id='first'").get().state).judgeName, '旧名');
  assert.throws(() => migrateAccountIdentities(db, { 旧名: '未附编号' }), { code: 'BATTLETAG_INVALID' });
});

test('chain and cyclic identity mappings are rejected before writing, preserving repeatability', t => {
  const db = fixture(t);
  account(db, 'a', '甲#1');
  account(db, 'b', '乙#2');
  topic(db);
  db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)').run('topic', '甲#1', '甲#1', '2026-10-01');
  db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?)').run('topic', '乙#2', '乙#2', '2026-10-02');
  assert.throws(() => migrateAccountIdentities(db, { '甲#1': '乙#2', '乙#2': '甲#1' }), { code: 'IDENTITY_MIGRATION_CONFLICT' });
  assert.throws(() => migrateAccountIdentities(db, { '甲#1': '乙#2', '乙#2': '丙#3' }), { code: 'IDENTITY_MIGRATION_CONFLICT' });
  assert.equal(db.prepare("SELECT name FROM accounts WHERE id='a'").get().name, '甲#1');
  assert.equal(db.prepare("SELECT created_at FROM discussion_votes WHERE voter_identity='甲#1'").get().created_at, '2026-10-01');
  migrateAccountIdentities(db, { '甲#1': '甲#1', '乙#2': '乙#2' });
  assert.equal(db.prepare("SELECT created_at FROM discussion_votes WHERE voter_identity='乙#2'").get().created_at, '2026-10-02');
});

test('standalone old rooms.json state also rejects alias collisions across seats', () => {
  const state = { rooms: { room: { players: [{ id: 'a', name: '旧名' }, { id: 'b', name: '别名' }] } } };
  assert.throws(() => migrateIdentityState(state, { 旧名: '同人#1234', 别名: '同人#1234' }), error => error.code === 'IDENTITY_MIGRATION_CONFLICT' && error.details.roomId === 'room');
});

test('unbound legacy merging keeps the strongest distribution tier and adds consumed quotas', t => {
  const db = fixture(t);
  account(db, 'source', '旧名', { tier: 'management', issued: 5 });
  account(db, 'target', '新的#1234', { tier: 'beta', issued: 1 });
  const result = migrateAccountIdentities(db, { 旧名: '新的#1234' });
  assert.equal(result.accountsMerged, 1);
  const target = db.prepare('SELECT * FROM accounts').get();
  assert.equal(target.invite_tier, 'management');
  assert.equal(target.issued_count, 6);
  assert.equal(target.id, 'target');
});

test('empty mapping leaves unrelated Unicode account aliases unchanged', t => {
  const db = fixture(t);
  account(db, 'nfc', 'é#1234');
  account(db, 'nfd', 'e\u0301#1234');
  assert.equal(migrateAccountIdentities(db, {}).changedRows, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 2);
});

test('identity merges transfer distinct achievement events, dedupe shared events and roll back dry runs', t => {
  const db = fixture(t);
  account(db, 'source', '旧成就', { setup: 0 });
  account(db, 'target', '成就#1234', { setup: 0, invite: 'bound', legacy: 0 });
  const unlock = db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
  unlock.run('source', 'great_sage_monkey', '2026-10-01');
  unlock.run('target', 'great_sage_monkey', '2026-10-02');
  const event = db.prepare('INSERT INTO account_achievement_events(account_id,tier,event_key,earned_at) VALUES(?,?,?,?)');
  event.run('source', 'great_sage_monkey', 'shared-round', '2026-10-01');
  event.run('target', 'great_sage_monkey', 'shared-round', '2026-10-02');
  event.run('source', 'great_sage_monkey', 'source-round', '2026-10-03');
  event.run('target', 'great_sage_monkey', 'target-round', '2026-10-04');
  const mapping = { '旧成就': '成就#1234' };
  const before = db.prepare('SELECT * FROM account_achievement_events ORDER BY account_id,event_key').all();
  assert.equal(migrateAccountIdentities(db, mapping, { dryRun: true }).accountsMerged, 1);
  assert.deepEqual(db.prepare('SELECT * FROM account_achievement_events ORDER BY account_id,event_key').all(), before);
  assert.equal(migrateAccountIdentities(db, mapping).accountsMerged, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_achievement_events').get().count, 3);
  assert.equal(db.prepare("SELECT earned_at FROM account_achievement_events WHERE event_key = 'shared-round'").get().earned_at, '2026-10-01');
  const achievement = new AccountStore(db).profile('target').achievements.find(item => item.id === 'great_sage_monkey');
  assert.equal(achievement.count, 3);
  assert.equal(achievement.earnedAt, '2026-10-01');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

test('identity merges preserve hidden achievements from either account without duplicates and keep certifications public', t => {
  const db = fixture(t);
  account(db, 'source', '旧隐私');
  account(db, 'target', '隐私#1234', { setup: 0, legacy: 0 });
  const unlock = db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)');
  for (const id of ['great_sage_monkey', 'golden_miner', 'deer_spirit_guardian', 'player_tutorial']) unlock.run('source', id, '2026-10-01');
  for (const id of ['stone_monkey', 'golden_miner', 'deer_spirit_guardian', 'judge_tutorial', 'being_targeted']) unlock.run('target', id, '2026-10-02');
  const hide = db.prepare('INSERT INTO account_achievement_privacy(account_id,achievement_id,hidden_at) VALUES(?,?,?)');
  hide.run('source', 'great_sage_monkey', '2026-10-02');
  hide.run('source', 'golden_miner', '2026-10-01');
  hide.run('target', 'golden_miner', '2026-10-03');
  hide.run('source', 'deer_spirit_guardian', '2026-10-04');
  hide.run('target', 'deer_spirit_guardian', '2026-10-02');
  hide.run('target', 'stone_monkey', '2026-10-03');
  // Historical certification preferences must remain ineffective after merging.
  hide.run('source', 'player_tutorial', '2026-10-01');
  hide.run('target', 'judge_tutorial', '2026-10-02');
  const mapping = { '旧隐私': '隐私#1234' };
  const preferences = () => db.prepare('SELECT * FROM account_achievement_privacy ORDER BY account_id,achievement_id').all().map(row => ({ ...row }));
  const before = preferences();
  const trial = migrateAccountIdentities(db, mapping, { dryRun: true });
  assert.equal(trial.accountsMerged, 1);
  assert.deepEqual(preferences(), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 2);

  const result = migrateAccountIdentities(db, mapping);
  assert.equal(result.accountsMerged, 1);
  assert.equal(result.tables.account_achievement_privacy, 7);
  assert.equal(result.changedRows, trial.changedRows);
  const merged = [
    ['deer_spirit_guardian', '2026-10-02'], ['golden_miner', '2026-10-01'],
    ['great_sage_monkey', '2026-10-02'], ['judge_tutorial', '2026-10-02'],
    ['player_tutorial', '2026-10-01'], ['stone_monkey', '2026-10-03'],
  ].map(([achievement_id, hidden_at]) => ({ account_id: 'target', achievement_id, hidden_at }));
  assert.deepEqual(preferences(), merged);
  const accounts = new AccountStore(db);
  const hiddenIds = ['deer_spirit_guardian', 'golden_miner', 'great_sage_monkey', 'stone_monkey'];
  assert.deepEqual(accounts.profile('target').privacy.hiddenAchievementIds, hiddenIds);
  assert.deepEqual(accounts.publicProfile('隐私#1234').achievements.map(item => item.id).sort(), ['being_targeted', 'judge_tutorial', 'player_tutorial']);
  accounts.updatePrivacy('target', { hideStats: false, hideAchievements: true });
  assert.deepEqual(accounts.publicProfile('隐私#1234').achievements.map(item => item.id).sort(), ['judge_tutorial', 'player_tutorial']);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
  assert.deepEqual(preferences(), merged);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('identity merges support older databases without per-achievement privacy', t => {
  const db = fixture(t);
  db.exec('DROP TABLE account_achievement_privacy');
  account(db, 'source', '旧版隐私');
  account(db, 'target', '旧版隐私#1234', { setup: 0, legacy: 0 });
  db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('source', 'great_sage_monkey', '2026-10-01');
  const mapping = { '旧版隐私': '旧版隐私#1234' };
  const result = migrateAccountIdentities(db, mapping);
  assert.equal(result.accountsMerged, 1);
  assert.equal(result.tables.account_achievement_privacy, undefined);
  assert.deepEqual({ ...db.prepare('SELECT * FROM account_achievements').get() }, { account_id: 'target', tier: 'great_sage_monkey', earned_at: '2026-10-01' });
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
