import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const START = Date.parse('2026-10-12T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const author = { token: 'author-session', name: '作者#1234', role: 'player' };
const developer = { token: 'developer-session', name: '开发者#1234', role: 'judge', canAdoptTopics: true };
const payload = { kind: 'new', title: '新动物', animalName: '一句话介绍', body: '这是技能的具体效果。' };
const reason = '支持这个议题，因为它能够丰富比赛中的玩法';
const supporter = index => ({ token: `supporter-${index}`, name: `支持者${index}#1234`, role: 'player' });

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = { value: START };
  const events = [];
  const store = new DiscussionStore(db, { now: () => clock.value, onAdopt: rewards => events.push(...rewards), ...options });
  return { db, store, clock, events };
}

test('author votes stay out of support counts while their single boost follows support and withdrawal across sessions and roles', t => {
  const { db, store, clock } = fixture(t);
  const owner = { ...author, name: ' Cafe\u0301#1234 ' };
  const topic = store.create(owner, payload);
  const rotated = { token: 'new-judge-session', name: 'Café#1234', role: 'judge', allowNameOwnership: true };
  const voted = store.setVote(topic.id, rotated, true, reason);
  assert.equal(voted.voteCount, 0);
  assert.equal(voted.votedByMe, true);
  assert.equal(voted.voted, true);
  assert.equal(voted.timeline.supportReachedAt, null);
  assert.equal(voted.author.name, owner.name, 'author display text remains unchanged');
  assert.equal(voted.boosts.length, 1);
  assert.equal(voted.boosts[0].author.name, rotated.name);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_votes WHERE topic_id = ?').get(topic.id).n, 1);
  const listed = store.list({}, rotated).items[0];
  assert.equal(listed.voteCount, 0);
  assert.equal(listed.votedByMe, true);
  const cancelled = store.toggleVote(topic.id, { ...rotated, token: 'another-session', role: 'player' });
  assert.equal(cancelled.voteCount, 0);
  assert.equal(cancelled.votedByMe, false);
  assert.deepEqual(cancelled.boosts, [], 'withdrawing a self-vote removes its public reason too');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id = ?').get(topic.id).n, 0);
  assert.throws(() => store.setVote(topic.id, rotated, true), error => error.status === 400);
  clock.value += 1000;
  const newReason = '重新考虑后这个技能可以带来不同的比赛体验';
  const renewed = store.setVote(topic.id, { ...rotated, token: 'renewed-session', role: 'player' }, true, newReason);
  assert.equal(renewed.voteCount, 0);
  assert.equal(renewed.votedByMe, true);
  assert.equal(renewed.boosts.length, 1);
  assert.equal(renewed.boosts[0].body, newReason);
  assert.notEqual(renewed.boosts[0].id, voted.boosts[0].id);
  assert.ok(renewed.boosts[0].createdAt > voted.boosts[0].createdAt);
  assert.deepEqual(store.setVote(topic.id, rotated, true, reason).boosts, renewed.boosts);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id = ?').get(topic.id).n, 1);
});

test('an author plus four others does not reach five supports or prevent fourteen-day expiry', t => {
  const { store, clock } = fixture(t);
  const topic = store.create(author, payload);
  store.setVote(topic.id, author, true, reason);
  for (let i = 0; i < 4; i++) store.setVote(topic.id, supporter(i), true, reason);
  const detail = store.get(topic.id, author);
  assert.equal(detail.voteCount, 4);
  assert.equal(detail.timeline.supportReachedAt, null);
  assert.equal(detail.expiresAt, topic.expiresAt);
  clock.value = START + 14 * DAY;
  assert.equal(store.get(topic.id, author).status, 'expired');
});

test('five external supporters reach the permanent milestone while later self votes and withdrawals leave it intact', t => {
  const { db, store, clock } = fixture(t);
  const topic = store.create(author, payload);
  for (let i = 0; i < 5; i++) store.setVote(topic.id, supporter(i), true, reason);
  const milestone = store.get(topic.id).timeline.supportReachedAt;
  assert.ok(milestone);
  assert.equal(store.setVote(topic.id, author, true, reason).voteCount, 5);
  assert.equal(store.setVote(topic.id, supporter(0), false).voteCount, 4);
  clock.value = START + 20 * DAY;
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id, author).status, 'pending');
  assert.equal(restarted.get(topic.id, author).timeline.supportReachedAt, milestone);
  assert.equal(restarted.get(topic.id, author).expiresAt, null);
});

test('topic sorting and both new-animal and adjustment filter totals use only external support', t => {
  const { store, clock } = fixture(t);
  const externalTopic = store.create(author, { ...payload, title: '有外部支持' });
  store.setVote(externalTopic.id, supporter(0), true, reason);
  clock.value++;
  const selfTopic = store.create(author, { ...payload, title: '只有自投' });
  store.setVote(selfTopic.id, author, true, reason);
  assert.deepEqual(store.list({ kind: 'new' }).items.map(topic => [topic.id, topic.voteCount]), [
    [externalTopic.id, 1], [selfTopic.id, 0],
  ]);
  const newFilters = store.list().animalFilters.filter(filter => filter.kind === 'new');
  assert.deepEqual(newFilters.map(filter => [filter.topicId, filter.voteCount]), [[externalTopic.id, 1], [selfTopic.id, 0]]);
  const changePayload = { kind: 'change', title: '调整狮子', animalId: 1, animalName: '狮子', body: '调整技能效果。' };
  const changes = [store.create(author, changePayload), store.create(author, changePayload)];
  for (const topic of changes) store.setVote(topic.id, author, true, reason);
  store.setVote(changes[0].id, supporter(1), true, reason);
  store.setVote(changes[1].id, supporter(2), true, reason);
  const filter = store.list().animalFilters.find(item => item.kind === 'change' && item.animalId === 1);
  assert.equal(filter.topicCount, 2);
  assert.equal(filter.voteCount, 2);
});

test('startup backfills the fifth external supporter rather than counting the author or using their timestamp', t => {
  const { db, store, clock } = fixture(t);
  const topic = store.create(author, payload);
  store.setVote(topic.id, author, true, reason);
  for (let i = 0; i < 4; i++) store.setVote(topic.id, supporter(i), true, reason);
  let restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id).timeline.supportReachedAt, null);
  restarted.setVote(topic.id, supporter(4), true, reason);
  const fifthTime = db.prepare('SELECT created_at FROM discussion_votes WHERE topic_id = ? AND voter_identity = ?').get(topic.id, supporter(4).name).created_at;
  db.prepare('UPDATE discussion_topics SET support_reached_at = NULL WHERE id = ?').run(topic.id);
  restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id).voteCount, 5);
  assert.equal(restarted.get(topic.id).timeline.supportReachedAt, fifthTime);
});

test('adoption rewards give the topic author their author reward without also granting a self-support reward', t => {
  const { db, store, events } = fixture(t);
  const topic = store.create({ ...author, name: ' Cafe\u0301#1234 ' }, payload);
  store.setVote(topic.id, { ...author, token: 'rotated-token', name: 'Café#1234', role: 'judge' }, true, reason);
  store.setVote(topic.id, supporter(0), true, reason);
  const adopted = store.adopt(topic.id, developer, { revision: topic.revision });
  assert.equal(adopted.voteCount, 1);
  assert.deepEqual(events.map(event => [event.kind, event.name]), [
    ['topic_author', ' Cafe\u0301#1234 '], ['topic_support', supporter(0).name],
  ]);
  const snapshot = JSON.parse(db.prepare("SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind = 'topic' AND source_id = ?").get(topic.id).recipients_json);
  assert.equal(snapshot.length, 2);
});

test('saved adoption snapshots retain their audit JSON while replay filters self-support, including deleted topics', t => {
  const { db, store, events } = fixture(t);
  const topic = store.create({ ...author, name: 'Café#1234' }, payload);
  store.adopt(topic.id, developer, { revision: 1 });
  const snapshot = [
    { kind: 'topic_author', sourceId: topic.id, topicId: topic.id, title: topic.title, name: 'Café#1234' },
    { kind: 'topic_support', sourceId: topic.id, topicId: topic.id, title: topic.title, name: ' Cafe\u0301#1234 ' },
    { kind: 'topic_support', sourceId: topic.id, topicId: topic.id, title: topic.title, name: supporter(0).name },
  ];
  const raw = JSON.stringify(snapshot);
  db.prepare("UPDATE discussion_adoption_reward_snapshots SET recipients_json = ? WHERE kind = 'topic' AND source_id = ?").run(raw, topic.id);
  events.length = 0;
  assert.equal(store.reconcileQuotaRewards(), 2);
  assert.deepEqual(events.map(event => event.kind), ['topic_author', 'topic_support']);
  assert.equal(events[1].name, supporter(0).name);
  assert.equal(db.prepare("SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE source_id = ?").get(topic.id).recipients_json, raw);
  db.prepare('DELETE FROM discussion_topics WHERE id = ?').run(topic.id);
  events.length = 0;
  assert.equal(store.reconcileQuotaRewards(), 2);
  assert.equal(events[1].name, supporter(0).name);
});

test('startup preserves existing milestones because retained votes and Boosts cannot prove that historical withdrawals were fully logged', t => {
  const { db, store, clock } = fixture(t);
  const topic = store.create(author, payload);
  store.setVote(topic.id, author, true, reason);
  for (let i = 0; i < 4; i++) store.setVote(topic.id, supporter(i), true, reason);
  const oldMilestone = db.prepare('SELECT MAX(created_at) AS at FROM discussion_votes WHERE topic_id = ?').get(topic.id).at;
  db.prepare('UPDATE discussion_topics SET support_reached_at = ? WHERE id = ?').run(oldMilestone, topic.id);
  clock.value = START + 15 * DAY;
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  const migrated = restarted.get(topic.id, author);
  assert.equal(migrated.timeline.supportReachedAt, oldMilestone);
  assert.equal(migrated.status, 'pending');
  assert.equal(migrated.voteCount, 4);
  assert.equal(migrated.boosts.length, 5);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_votes WHERE topic_id = ?').get(topic.id).n, 5);
  const secondStartup = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(secondStartup.get(topic.id).revision, migrated.revision);
});

test('migration preserves legitimate milestones after supporters withdraw and preserves ambiguous history with missing records', t => {
  const { db, store, clock } = fixture(t);
  const legitimate = store.create(author, payload);
  store.setVote(legitimate.id, author, true, reason);
  for (let i = 0; i < 5; i++) store.setVote(legitimate.id, supporter(i), true, reason);
  const milestone = store.get(legitimate.id).timeline.supportReachedAt;
  store.setVote(legitimate.id, supporter(4), false);
  const ambiguous = store.create(author, { ...payload, title: '记录不完整' });
  store.setVote(ambiguous.id, author, true, reason);
  for (let i = 0; i < 4; i++) store.setVote(ambiguous.id, supporter(i), true, reason);
  db.prepare('DELETE FROM discussion_boosts WHERE topic_id = ?').run(ambiguous.id);
  db.prepare('UPDATE discussion_topics SET support_reached_at = ? WHERE id = ?').run(new Date(START - DAY).toISOString(), ambiguous.id);
  clock.value = START + 30 * DAY;
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(legitimate.id).status, 'pending');
  assert.equal(restarted.get(legitimate.id).timeline.supportReachedAt, milestone);
  assert.equal(restarted.get(ambiguous.id).status, 'pending');
  assert.equal(restarted.get(ambiguous.id).timeline.supportReachedAt, new Date(START - DAY).toISOString());
});

for (const boostHistory of ['none', 'partial']) {
  test(`old five-external-support milestones survive a withdrawal with ${boostHistory} Boost history`, t => {
    const { db, store, clock } = fixture(t);
    const topic = store.create(author, payload);
    store.setVote(topic.id, author, true, reason);
    for (let i = 0; i < 5; i++) store.setVote(topic.id, supporter(i), true, reason);
    const milestone = store.get(topic.id).timeline.supportReachedAt;
    // Older votes predate mandatory support reasons. Retaining a few newer
    // reasons does not prove that withdrawn historical voters were logged.
    if (boostHistory === 'none') db.prepare('DELETE FROM discussion_boosts WHERE topic_id = ?').run(topic.id);
    else db.prepare('DELETE FROM discussion_boosts WHERE topic_id = ? AND author_name <> ?').run(topic.id, author.name);
    store.setVote(topic.id, supporter(4), false);
    clock.value = START + 15 * DAY;
    const upgraded = new DiscussionStore(db, { now: () => clock.value });
    const detail = upgraded.get(topic.id, author);
    assert.equal(detail.voteCount, 4);
    assert.equal(detail.timeline.supportReachedAt, milestone);
    assert.equal(detail.status, 'pending');
    assert.equal(detail.expiresAt, null);
  });
}

test('excluding topic self-support does not change the existing comment self-vote behavior', t => {
  const { store } = fixture(t);
  const topic = store.create(author, payload);
  const comment = store.addComment(topic.id, author, { body: '作者自己的留言。' }).comments[0];
  const voted = store.setCommentVote(topic.id, comment.id, author, 'up');
  assert.equal(voted.comments[0].upVoteCount, 1);
  assert.equal(voted.comments[0].votedDirection, 'up');
});
