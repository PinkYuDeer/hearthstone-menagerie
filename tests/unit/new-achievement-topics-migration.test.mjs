import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { NEW_ACHIEVEMENT_TOPICS, applyAcceptedAchievementTopics } from '../../lib/migrations/accepted-achievements.mjs';

const author = { token: 'original-achievement-author', name: '原作者#1017', role: 'player' };
const supporter = { token: 'achievement-supporter', name: '支持者#1017', role: 'player' };
const opponent = { token: 'achievement-opponent', name: '反对者#1017', role: 'player' };
const raw = (db, id) => ({ ...db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(id) });
const nextTimestamp = previous => new Date(Date.parse(previous) + 1).toISOString();

function proposal(store, topic, { status = topic.allowPending ? 'pending' : 'accepted', ...overrides } = {}) {
  const created = store.create(author, { kind: 'achievement', requestType: 'new', title: topic.title,
    animalName: topic.animalName, body: topic.body, ...overrides });
  store.db.prepare(`UPDATE discussion_topics SET id = ?, status = ?, revision = 7,
    accepted_at = CASE WHEN ? = 'accepted' THEN updated_at ELSE NULL END WHERE id = ?`)
    .run(topic.id, status, status, created.id);
  return raw(store.db, topic.id);
}

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, store: new DiscussionStore(db, options) };
}

test('the eight confirmed proposals are applied and renamed without changing their content or participation', t => {
  const { db, store } = fixture(t);
  assert.equal(NEW_ACHIEVEMENT_TOPICS.length, 8);
  const before = new Map();
  for (const topic of NEW_ACHIEVEMENT_TOPICS) {
    proposal(store, topic, { status: 'pending' });
    store.setVote(topic.id, supporter, true, '这项成就可以记录游戏里非常有趣的表现');
    store.setVote(topic.id, opponent, true, '这个成就触发条件仍然可以继续详细讨论', 'down');
    const comment = store.addComment(topic.id, author, { body: '原作者留下的评论也需要完整保留' });
    store.setCommentVote(topic.id, comment.comments[0].id, supporter, 'up');
    if (!topic.allowPending) db.prepare("UPDATE discussion_topics SET status = 'accepted', accepted_at = updated_at WHERE id = ?").run(topic.id);
    before.set(topic.id, raw(db, topic.id));
  }
  const tables = ['discussion_votes', 'discussion_comments', 'discussion_comment_votes', 'discussion_boosts', 'discussion_vote_events'];
  const participation = new Map(tables.map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  new DiscussionStore(db);
  for (const topic of NEW_ACHIEVEMENT_TOPICS) {
    const previous = before.get(topic.id), next = raw(db, topic.id);
    assert.deepEqual(next, { ...previous, title: topic.appliedTitle, status: 'applied',
      accepted_at: previous.accepted_at ?? next.applied_at, applied_at: next.applied_at,
      updated_at: next.applied_at, revision: previous.revision + 1 });
    assert.ok(next.applied_at > previous.updated_at);
  }
  for (const table of tables) assert.deepEqual(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), participation.get(table));
  const once = db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();
  new DiscussionStore(db);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics ORDER BY id').all(), once);
});

for (const variant of ['same-title-other-id', 'wrong-title', 'wrong-body', 'wrong-introduction', 'wrong-kind', 'wrong-request-type', 'other-pending', 'expired']) {
  test(`the new migration leaves ${variant} proposals untouched`, t => {
    const { db, store } = fixture(t);
    const topic = { ...NEW_ACHIEVEMENT_TOPICS[0], ...(variant === 'same-title-other-id' ? { id: 'unrelated-proposal' } : {}) };
    const overrides = variant === 'wrong-title' ? { title: '其他成就' }
      : variant === 'wrong-body' ? { body: '标题没变但正文已经改为无关的提案' }
        : variant === 'wrong-introduction' ? { animalName: '已经改成无关的简介' }
          : variant === 'wrong-kind' ? { kind: 'website' }
            : variant === 'wrong-request-type' ? { requestType: 'change' } : {};
    proposal(store, topic, { ...overrides, status: variant === 'other-pending' ? 'pending' : variant === 'expired' ? 'expired' : 'accepted' });
    const previous = raw(db, topic.id);
    new DiscussionStore(db);
    assert.deepEqual(raw(db, topic.id), previous);
  });
}

test('the explicitly confirmed pending proposal still requires its original identity and content', t => {
  const { db, store } = fixture(t);
  const topic = NEW_ACHIEVEMENT_TOPICS.find(topic => topic.allowPending);
  proposal(store, topic, { body: '原议题已被编辑为完全无关的请求' });
  const previous = raw(db, topic.id);
  new DiscussionStore(db);
  assert.deepEqual(raw(db, topic.id), previous);
});

test('the new migration participates in its caller transaction and can be rolled back', t => {
  const { db, store } = fixture(t);
  for (const topic of NEW_ACHIEVEMENT_TOPICS) proposal(store, topic);
  const previous = db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();
  db.exec('BEGIN IMMEDIATE');
  applyAcceptedAchievementTopics(db, nextTimestamp);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM discussion_topics WHERE status = 'applied'").get().n, 8);
  db.exec('ROLLBACK');
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics ORDER BY id').all(), previous);
});

test('applying and renaming an accepted proposal preserves its first-adoption reward snapshot', t => {
  const { db, store } = fixture(t);
  const topic = NEW_ACHIEVEMENT_TOPICS[0];
  const created = proposal(store, topic, { status: 'pending' });
  store.setVote(topic.id, supporter, true, '这项成就可以记录游戏里非常有趣的表现');
  store.adopt(topic.id, { token: 'developer', name: '开发者#1017', role: 'developer', canAdoptTopics: true }, { revision: created.revision });
  const snapshot = db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').get();
  const batches = [];
  const restarted = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
  restarted.reconcileQuotaRewards();
  assert.equal(raw(db, topic.id).title, topic.appliedTitle);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').get(), snapshot);
  assert.deepEqual(batches[0], JSON.parse(snapshot.recipients_json));
});

test('startup reward reconciliation grants the confirmed pending proposal once using its fixed snapshot', async t => {
  const { db, store } = fixture(t);
  const accounts = new AccountStore(db);
  const bootstrap = accounts.bootstrapInvite();
  const developer = await accounts.register({ name: '开发者#1017', password: '有效密码-1017-test', inviteCode: bootstrap.code });
  const register = async name => {
    const invite = accounts.createInvite(developer.account.id, { tier: 'beta' });
    return accounts.register({ name, password: '有效密码-1017-test', inviteCode: invite.code });
  };
  const ownerAccount = await register(author.name);
  const supporterAccount = await register(supporter.name);
  const topic = NEW_ACHIEVEMENT_TOPICS.find(topic => topic.allowPending);
  proposal(store, topic);
  store.setVote(topic.id, supporter, true, '这项成就可以记录游戏里非常有趣的表现');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 0);
  const added = [];
  const restart = () => new DiscussionStore(db, { onAdopt: events => added.push(...accounts.recordDiscussionRewards(events)) });
  const migrated = restart();
  assert.equal(raw(db, topic.id).status, 'applied');
  assert.equal(migrated.reconcileQuotaRewards(), 2);
  assert.deepEqual(added.map(reward => [reward.kind, reward.name, reward.amount]).sort(), [
    ['topic_author', author.name, 1], ['topic_support', supporter.name, 1],
  ].sort());
  assert.equal(accounts.profile(ownerAccount.account.id).discussionRewardQuota, 1);
  assert.equal(accounts.profile(supporterAccount.account.id).collaborationStats.supportAdoptionCount, 1);
  const snapshot = db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').get();
  db.prepare('DELETE FROM discussion_votes WHERE topic_id = ?').run(topic.id);
  restart().reconcileQuotaRewards();
  assert.equal(added.length, 2);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').get(), snapshot);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_invite_rewards WHERE source_id = ?').get(topic.id).n, 2);
});
