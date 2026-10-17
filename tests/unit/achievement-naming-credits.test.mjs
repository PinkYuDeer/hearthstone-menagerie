import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ACHIEVEMENT_NAMING_CREDITS, applyAchievementNamingCredits } from '../../lib/migrations/achievement-naming-credits.mjs';
import { migrateAccountIdentities } from '../../lib/migrations/account-identities.mjs';

const STAMP = '2026-10-17T12:00:00.000Z';
const PASSWORD = '有效命名测试密码-1017';
const actor = name => ({ name, token: `session:${name}`, role: 'player' });
const rows = (db, table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  const accounts = new AccountStore(db, { now: () => Date.parse(STAMP) });
  return { db, accounts };
}

function account(db, id, name, { legacy = 0 } = {}) {
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,is_legacy,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?)`).run(id, name, 'password-fixture', 'management-fixture', legacy, STAMP, STAMP);
}

function topic(store, owner, title = '保留原提案') {
  return store.create(owner, { kind: 'achievement', requestType: 'new', title,
    animalName: '保留原简介', body: '原提案正文，不因命名补记而改写' });
}

test('startup credits only the two approved naming contributors without rewriting comments or reward snapshots', t => {
  const { db, accounts } = fixture(t);
  account(db, 'sunflower', 'sunflower#52273');
  account(db, 'bob', '鲍勃救我#5339');
  account(db, 'similar', 'Sunflower#52273');
  account(db, 'other', '原评论作者#1017');
  const originalAuthor = actor('原评论作者#1017');
  const owner = actor('原议题作者#1017');
  const discussions = new DiscussionStore(db, { onAdopt: rewards => accounts.recordDiscussionRewards(rewards) });
  const proposal = topic(discussions, owner);
  const comment = discussions.addComment(proposal.id, originalAuthor, { body: '保留这条真实评论及其原作者' }).comments[0];
  discussions.adoptComment(proposal.id, comment.id, owner, { revision: comment.revision });
  const tables = ['discussion_topics', 'discussion_comments', 'discussion_adoption_reward_snapshots', 'account_invite_rewards'];
  const before = new Map(tables.map(table => [table, rows(db, table)]));

  const restarted = new AccountStore(db, { now: () => Date.parse(STAMP) });
  assert.equal(rows(db, 'account_comment_adoption_credits').length, 2);
  for (const id of ['sunflower', 'bob']) {
    const profile = restarted.profile(id);
    assert.equal(profile.collaborationStats.commentAdoptionCount, 1);
    assert.equal(profile.collaborationStats.planningAdoptionCount, 1);
    assert.equal(profile.collaborationStats.commentProgress, 1);
    assert.equal(profile.collaborationStats.planningProgress, 1);
    assert.equal(profile.discussionRewardQuota, 0);
    assert.deepEqual(profile.quotaSources, [{ id: 'comment_author', label: '留言获议题主采纳', count: 1, amount: 0 }]);
    assert.equal(profile.achievements.some(item => item.id === 'co_creator'), false);
  }
  assert.equal(restarted.profile('similar').collaborationStats.commentAdoptionCount, 0);
  assert.equal(restarted.profile('other').collaborationStats.commentAdoptionCount, 1);
  for (const table of tables) assert.deepEqual(rows(db, table), before.get(table));
  const credits = rows(db, 'account_comment_adoption_credits');
  new AccountStore(db, { now: () => Date.parse(STAMP) + 86400000 });
  assert.equal(applyAchievementNamingCredits(db, '2026-10-19T12:00:00.000Z'), 0);
  restarted.recordDiscussionRewards([]);
  discussions.reconcileQuotaRewards();
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), credits);
  for (const table of tables) assert.deepEqual(rows(db, table), before.get(table));
});

test('missing contributors collect one credit during later registration and failed registration rolls it back', async t => {
  const { db, accounts } = fixture(t);
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), []);
  const bootstrap = accounts.bootstrapInvite();
  const developer = await accounts.register({ name: '开发者#1017', password: PASSWORD, inviteCode: bootstrap.code });
  const invite = accounts.createInvite(developer.account.id);
  db.exec(`CREATE TRIGGER reject_naming_registration BEFORE UPDATE OF redeemed_by ON account_invites
    WHEN NEW.redeemed_by IS NOT NULL BEGIN SELECT RAISE(ABORT, 'registration rollback'); END`);
  await assert.rejects(accounts.register({ name: 'sunflower#52273', password: PASSWORD, inviteCode: invite.code }), /registration rollback/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE name = 'sunflower#52273'").get().n, 0);
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), []);
  db.exec('DROP TRIGGER reject_naming_registration');
  for (const name of ACHIEVEMENT_NAMING_CREDITS.map(item => item.name)) {
    const invitation = name === 'sunflower#52273' ? invite : accounts.createInvite(developer.account.id);
    const result = await accounts.register({ name, password: PASSWORD, inviteCode: invitation.code });
    assert.equal(result.account.collaborationStats.commentAdoptionCount, 1);
    assert.equal(result.account.achievements.some(item => item.id === 'co_creator'), false);
    await assert.rejects(accounts.register({ name, password: PASSWORD, inviteCode: invitation.code }), { code: 'ACCOUNT_EXISTS' });
  }
  const credits = rows(db, 'account_comment_adoption_credits');
  new AccountStore(db);
  accounts.recordDiscussionRewards([]);
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), credits);
  assert.equal(credits.length, 2);
  assert.equal(accounts.profile(developer.account.id).collaborationStats.commentAdoptionCount, 0);
});

test('naming credit combines with real comment adoption for quota and survives withdrawal and reconciliation', t => {
  const { db } = fixture(t);
  account(db, 'sunflower', 'sunflower#52273');
  const accounts = new AccountStore(db, { now: () => Date.parse(STAMP) });
  const discussions = new DiscussionStore(db, { onAdopt: rewards => accounts.recordDiscussionRewards(rewards) });
  const owner = actor('原议题作者#1017');
  const contributor = actor('sunflower#52273');
  const proposal = topic(discussions, owner);
  const accepted = [];
  for (const body of ['真实建议一', '真实建议二']) {
    const comment = discussions.addComment(proposal.id, contributor, { body }).comments.find(item => item.body === body);
    accepted.push(discussions.adoptComment(proposal.id, comment.id, owner, { revision: comment.revision }).comments.find(item => item.id === comment.id));
  }
  const profile = () => accounts.profile('sunflower');
  assert.equal(profile().collaborationStats.commentAdoptionCount, 3);
  assert.equal(profile().collaborationStats.commentQuota, 1);
  assert.equal(profile().collaborationStats.planningProgress, 0);
  assert.equal(profile().discussionRewardQuota, 1);
  assert.equal(profile().inviteLimit, 1);
  assert.deepEqual(profile().quotaSources, [{ id: 'comment_author', label: '留言获议题主采纳', count: 3, amount: 1 }]);
  assert.equal(profile().achievements.some(item => item.id === 'co_creator'), false);
  const credits = rows(db, 'account_comment_adoption_credits');
  const snapshots = rows(db, 'discussion_adoption_reward_snapshots');
  const withdrawn = discussions.withdrawCommentAdoption(proposal.id, accepted[0].id, owner, { revision: accepted[0].revision }).comments.find(item => item.id === accepted[0].id);
  assert.equal(profile().collaborationStats.commentAdoptionCount, 2);
  assert.equal(profile().collaborationStats.commentQuota, 0);
  assert.equal(profile().collaborationStats.commentProgress, 2);
  assert.equal(profile().inviteLimit, 0);
  discussions.reconcileQuotaRewards();
  assert.equal(profile().collaborationStats.commentAdoptionCount, 2);
  discussions.adoptComment(proposal.id, withdrawn.id, owner, { revision: withdrawn.revision });
  discussions.reconcileQuotaRewards();
  assert.equal(profile().collaborationStats.commentAdoptionCount, 3);
  assert.equal(profile().inviteLimit, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM account_invite_rewards WHERE kind = 'comment_author'").get().n, 2);
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), credits);
  assert.deepEqual(rows(db, 'discussion_adoption_reward_snapshots'), snapshots);
});

test('identity merges preserve distinct credits and the first record of an overlapping contribution', t => {
  const { db } = fixture(t);
  account(db, 'source', 'sunflower#52273', { legacy: 1 });
  account(db, 'target', '归并后的园长#1017');
  new AccountStore(db, { now: () => Date.parse(STAMP) });
  const { sourceKey, reason } = ACHIEVEMENT_NAMING_CREDITS[0];
  const insert = db.prepare('INSERT INTO account_comment_adoption_credits VALUES(?,?,?,?)');
  insert.run('target', sourceKey, 'later duplicate', '2026-10-18T12:00:00.000Z');
  insert.run('source', 'other-confirmed-naming', '另一笔已核准的命名贡献', STAMP);
  const mapping = { 'sunflower#52273': '归并后的园长#1017' };
  const before = rows(db, 'account_comment_adoption_credits');
  assert.equal(migrateAccountIdentities(db, mapping, { dryRun: true }).accountsMerged, 1);
  assert.deepEqual(rows(db, 'account_comment_adoption_credits'), before);
  assert.equal(migrateAccountIdentities(db, mapping).accountsMerged, 1);
  assert.deepEqual({ ...db.prepare('SELECT * FROM account_comment_adoption_credits WHERE source_key = ?').get(sourceKey) },
    { account_id: 'target', source_key: sourceKey, reason, earned_at: STAMP });
  const accounts = new AccountStore(db);
  assert.equal(accounts.profile('target').collaborationStats.commentAdoptionCount, 2);
  assert.equal(rows(db, 'account_comment_adoption_credits').length, 2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});
