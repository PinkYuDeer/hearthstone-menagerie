import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';

const PASSWORD = 'Discussion-validity!2026';
const TIME = Date.parse('2026-10-13T00:00:00.000Z');

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let accounts = new AccountStore(db, { now: () => TIME });
  const dev = await accounts.register({ name: '开发者#7100', password: PASSWORD, inviteCode: accounts.bootstrapInvite().code });
  async function ordinary(name) {
    return (await accounts.register({ name, password: PASSWORD, inviteCode: accounts.createInvite(dev.account.id).code })).account;
  }
  const owner = await ordinary('议题作者#7101');
  const writer = await ordinary('留言作者#7102');
  const actor = account => ({ accountId: account.id, name: account.name, token: `actor-${account.id}`, role: 'player' });
  const f = { db, owner, writer, actor, failReward: false };
  const onAdopt = events => {
    accounts.recordDiscussionRewards(events);
    if (f.failReward) throw new Error('reward callback failed');
  };
  let discussions = new DiscussionStore(db, { now: () => TIME, onAdopt });
  const topic = discussions.create(actor(owner), {
    kind: 'mechanism', title: '采纳校验', animalName: '留言采纳与议题采纳分别统计', body: '用于验证有效采纳才能计入邀请额度。',
  });
  Object.assign(f, {
    topic,
    profile(account = writer) { return accounts.profile(account.id); },
    comment(body = '完善这个议题的具体建议', author = writer, parentId = null) {
      return discussions.addComment(topic.id, actor(author), { body, parentId }).comments.find(item => item.body === body);
    },
    adopt(comment) {
      return discussions.adoptComment(topic.id, comment.id, actor(owner), { revision: comment.revision }).comments.find(item => item.id === comment.id);
    },
    withdraw(comment) {
      return discussions.withdrawCommentAdoption(topic.id, comment.id, actor(owner), { revision: comment.revision }).comments.find(item => item.id === comment.id);
    },
    reconcile() { return discussions.reconcileQuotaRewards(); },
    restart() {
      accounts = new AccountStore(db, { now: () => TIME });
      discussions = new DiscussionStore(db, { now: () => TIME, onAdopt });
      discussions.reconcileQuotaRewards();
    },
    issue() { return accounts.createInvite(writer.id); },
    moderateComment(comment) {
      return discussions.deleteComment(topic.id, comment.id, { ...actor(dev.account), canModerateDiscussions: true }, {
        revision: comment.revision, reason: '删除测试中的失效留言',
      });
    },
    moderateTopic() {
      return discussions.delete(topic.id, { ...actor(dev.account), canModerateDiscussions: true }, {
        revision: topic.revision, reason: '删除测试中的失效议题',
      });
    },
  });
  return f;
}

const rewardCount = f => f.db.prepare("SELECT COUNT(*) AS n FROM account_invite_rewards WHERE account_id=? AND kind='comment_author'").get(f.writer.id).n;

test('another author adopting a comment on a pending topic counts immediately, independently of topic support', async t => {
  const f = await fixture(t);
  const accepted = f.adopt(f.comment());
  assert.ok(accepted.acceptedAt);
  assert.equal(f.db.prepare('SELECT status FROM discussion_topics WHERE id=?').get(f.topic.id).status, 'pending');
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 1);
  assert.equal(f.profile().collaborationStats.supportAdoptionCount, 0);
  assert.equal(f.profile().collaborationStats.planningAdoptionCount, 1);
  assert.equal(f.profile().inviteLimit, 0);
});

test('withdrawn comment adoption removes its reward immediately and reconciliation or restart cannot revive it', async t => {
  const f = await fixture(t);
  const accepted = f.adopt(f.comment());
  const withdrawn = f.withdraw(accepted);
  assert.equal(withdrawn.acceptedAt, null);
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 0);
  assert.equal(rewardCount(f), 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(accepted.id).n, 1, 'first-adoption audit snapshot is retained');
  f.reconcile();
  f.restart();
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 0);
  assert.equal(rewardCount(f), 0);
});

test('readopting a withdrawn comment restores one reward without duplicating its original snapshot', async t => {
  const f = await fixture(t);
  const accepted = f.adopt(f.comment());
  const snapshot = f.db.prepare("SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(accepted.id).recipients_json;
  const restored = f.adopt(f.withdraw(accepted));
  f.adopt(restored);
  f.reconcile();
  f.restart();
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 1);
  assert.equal(rewardCount(f), 1);
  assert.equal(f.db.prepare("SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(accepted.id).recipients_json, snapshot);
});

test('startup migration removes legacy withdrawn rewards despite their retained first-adoption snapshots', async t => {
  const f = await fixture(t);
  const accepted = f.adopt(f.comment());
  f.db.prepare('UPDATE discussion_comments SET accepted_at=NULL WHERE id=?').run(accepted.id);
  assert.equal(rewardCount(f), 1, 'models the old withdrawal path that left the ledger untouched');
  f.restart();
  assert.equal(rewardCount(f), 0);
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 0);
  f.reconcile();
  assert.equal(rewardCount(f), 0);
});

test('authors may mark their own comments adopted but receive no planning reward, including legacy snapshots', async t => {
  const f = await fixture(t);
  const own = f.comment('作者自己的补充', f.owner);
  const accepted = f.adopt(own);
  assert.ok(accepted.acceptedAt);
  assert.equal(f.profile(f.owner).collaborationStats.commentAdoptionCount, 0);
  f.db.prepare(`INSERT OR IGNORE INTO account_invite_rewards
    (account_id,kind,source_id,topic_id,title,amount,earned_at) VALUES (?,'comment_author',?,?,?,?,?)`)
    .run(f.owner.id, own.id, f.topic.id, f.topic.title, 1, new Date(TIME).toISOString());
  f.db.prepare(`INSERT OR REPLACE INTO discussion_adoption_reward_snapshots (kind,source_id,recipients_json,created_at)
    VALUES ('comment',?,?,?)`).run(own.id, JSON.stringify([{ kind: 'comment_author', sourceId: own.id, topicId: f.topic.id, title: f.topic.title, name: f.owner.name }]), new Date(TIME).toISOString());
  f.restart();
  assert.equal(f.profile(f.owner).collaborationStats.commentAdoptionCount, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_invite_rewards WHERE account_id=? AND kind='comment_author'").get(f.owner.id).n, 0);
});

test('withdrawing earned quota preserves already issued invitations and clamps remaining quota to zero', async t => {
  const f = await fixture(t);
  const comments = [0, 1, 2].map(index => f.adopt(f.comment(`第${index}条具体建议`)));
  assert.equal(f.profile().inviteLimit, 1);
  const invite = f.issue();
  f.withdraw(comments[0]);
  const profile = f.profile();
  assert.equal(profile.inviteLimit, 0);
  assert.equal(profile.issued, 1);
  assert.equal(profile.remaining, 0);
  assert.equal(profile.canInvite, false);
  assert.equal(f.db.prepare('SELECT revoked_at FROM account_invites WHERE id=?').get(invite.id).revoked_at, null);
  assert.throws(() => f.issue(), error => error.status === 403);
  f.restart();
  assert.equal(f.profile().remaining, 0);
  assert.equal(f.db.prepare('SELECT revoked_at FROM account_invites WHERE id=?').get(invite.id).revoked_at, null);
});

test('reward callback failure rolls back both adoption and withdrawal with their ledger changes', async t => {
  const f = await fixture(t);
  const comment = f.comment();
  f.failReward = true;
  assert.throws(() => f.adopt(comment), /reward callback failed/);
  assert.equal(f.db.prepare('SELECT accepted_at,revision FROM discussion_comments WHERE id=?').get(comment.id).accepted_at, null);
  assert.equal(rewardCount(f), 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(comment.id).n, 0);
  f.failReward = false;
  const accepted = f.adopt(comment);
  f.failReward = true;
  assert.throws(() => f.withdraw(accepted), /reward callback failed/);
  const current = f.db.prepare('SELECT accepted_at,revision FROM discussion_comments WHERE id=?').get(comment.id);
  assert.equal(current.accepted_at, accepted.acceptedAt);
  assert.equal(current.revision, accepted.revision);
  assert.equal(rewardCount(f), 1);
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 1);
});

test('moderation cascades through accepted replies, revokes their rewards, and rolls back all changes on failure', async t => {
  const f = await fixture(t);
  const parent = f.comment('留言线程的起点');
  const child = f.adopt(f.comment('线程中已采纳的回复', f.writer, parent.id));
  const grandchild = f.adopt(f.comment('下一级已采纳的回复', f.writer, child.id));
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 2);
  f.failReward = true;
  assert.throws(() => f.moderateComment(parent), /reward callback failed/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_comments WHERE topic_id=?').get(f.topic.id).n, 3);
  assert.equal(rewardCount(f), 2);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
  f.failReward = false;
  f.moderateComment(parent);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_comments WHERE topic_id=?').get(f.topic.id).n, 0);
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 0);
  assert.equal(rewardCount(f), 0);
  for (const comment of [child, grandchild]) {
    assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(comment.id).n, 1);
  }
  f.reconcile();
  f.restart();
  assert.equal(rewardCount(f), 0);
});

test('moderating a topic removes accepted-comment rewards atomically without reviving deleted snapshot sources', async t => {
  const f = await fixture(t);
  const accepted = f.adopt(f.comment());
  f.failReward = true;
  assert.throws(() => f.moderateTopic(), /reward callback failed/);
  assert.ok(f.db.prepare('SELECT 1 FROM discussion_topics WHERE id=?').get(f.topic.id));
  assert.equal(f.db.prepare('SELECT accepted_at FROM discussion_comments WHERE id=?').get(accepted.id).accepted_at, accepted.acceptedAt);
  assert.equal(rewardCount(f), 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
  f.failReward = false;
  f.moderateTopic();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_topics WHERE id=?').get(f.topic.id).n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_comments WHERE id=?').get(accepted.id).n, 0);
  assert.equal(f.profile().collaborationStats.commentAdoptionCount, 0);
  assert.equal(rewardCount(f), 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots WHERE kind='comment' AND source_id=?").get(accepted.id).n, 1);
  f.reconcile();
  f.restart();
  assert.equal(rewardCount(f), 0);
});
