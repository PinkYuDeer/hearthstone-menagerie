import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'website-author', name: '功能提议者#1234', role: 'player' };
const reviewer = { token: 'website-reviewer', name: '功能支持者#5678', role: 'judge' };
const developer = { token: 'website-developer', name: '开发者#9012', role: 'player', canAdoptTopics: true };
const reason = '这个功能会让我们的使用体验更加方便';
const payload = (overrides = {}) => ({
  kind: 'website', requestType: 'new', title: '加入快捷搜索功能',
  animalName: '快速找到想查看的动物和议题', body: '希望搜索栏支持键盘快捷键。', ...overrides,
});
const makeStore = () => new DiscussionStore(new DatabaseSync(':memory:'));
const invalid = fn => assert.throws(fn, error => error.status === 400);

test('website requests create and edit both subtypes without animal or skill associations', () => {
  const store = makeStore();
  const topic = store.create(author, payload({ skillName: '不应保存为技能' }));
  assert.equal(topic.kind, 'website');
  assert.equal(topic.requestType, 'new');
  assert.equal(topic.animalId, null);
  assert.equal(topic.skillName, null);
  assert.equal(topic.animalName, '快速找到想查看的动物和议题');
  assert.equal(topic.canEdit, true);
  const edited = store.update(topic.id, author, payload({ requestType: 'change', title: '调整搜索界面', revision: topic.revision }));
  assert.equal(edited.requestType, 'change');
  assert.equal(edited.title, '调整搜索界面');
  assert.equal(edited.revision, 2);
  const changedKind = store.update(topic.id, author, {
    kind: 'mechanism', title: '加赛机制', animalName: '完善加赛流程', body: '建议支持更多轮次。', revision: edited.revision,
  });
  assert.equal(changedKind.requestType, 'change');
  assert.equal(store.create(author, payload({ requestType: 'change' })).requestType, 'change');
  store.db.close();
});

test('website request validation rejects invalid subtypes, animals and overlong fields', () => {
  const store = makeStore();
  for (const requestType of [undefined, null, '', 'adjust', 'mechanism', 1]) invalid(() => store.create(author, payload({ requestType })));
  invalid(() => store.create(author, payload({ animalId: 1 })));
  invalid(() => store.create(author, payload({ title: '题'.repeat(81) })));
  invalid(() => store.create(author, payload({ animalName: '述'.repeat(161) })));
  invalid(() => store.create(author, payload({ body: '文'.repeat(5001) })));
  invalid(() => store.create(author, payload({ kind: 'new' })));
  assert.equal(store.create(author, payload({ title: '题'.repeat(80), animalName: '述'.repeat(160), body: '文'.repeat(5000) })).body.length, 5000);
  store.db.close();
});

test('website filters isolate requested subtypes and do not add animal sidebar entries', () => {
  const store = makeStore();
  store.create(author, { kind: 'new', title: '水獭', animalName: '快乐水獭', body: '水獭技能提议。' });
  store.create(author, { kind: 'change', title: '狮子', animalId: 1, animalName: '狮子', body: '动物调整提议。' });
  const before = store.list();
  const added = store.create(author, payload());
  const adjustment = store.create(author, payload({ requestType: 'change' }));
  assert.equal(store.list({ kind: 'website' }).total, 2);
  assert.deepEqual(store.list({ kind: 'website', requestType: 'new' }).items.map(topic => topic.id), [added.id]);
  assert.deepEqual(store.list({ requestType: 'change' }).items.map(topic => topic.id), [adjustment.id]);
  assert.equal(store.list().animalCount, before.animalCount);
  assert.deepEqual(store.list().animalFilters, before.animalFilters);
  invalid(() => store.list({ requestType: 'invalid' }));
  invalid(() => store.list({ kind: 'new', requestType: 'new' }));
  store.db.close();
});

test('website requests allow post-adoption participation while protecting adoption rewards', () => {
  const store = makeStore();
  const topic = store.create(author, payload());
  const comment = store.addComment(topic.id, reviewer, { body: '希望一起考虑手机端使用。' }).comments[0];
  store.addComment(topic.id, author, { body: '可以加入移动端快捷入口。', parentId: comment.id });
  for (let index = 0; index < 5; index++) store.setVote(topic.id, { ...reviewer, token: `support-${index}`, name: `支持者#${1000 + index}` }, true, reason);
  const accepted = store.adopt(topic.id, developer, { revision: topic.revision });
  assert.equal(accepted.boosts.length, 5);
  assert.equal(accepted.comments.length, 2);
  assert.ok(accepted.timeline.supportReachedAt);
  assert.ok(accepted.timeline.acceptedAt);
  const snapshot = store.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE source_id = ?').get(topic.id).recipients_json;
  const supported = store.setVote(topic.id, reviewer, true, reason);
  assert.equal(supported.status, 'accepted');
  assert.equal(supported.voteCount, 6);
  assert.equal(supported.boosts.length, 6);
  const feedback = store.addComment(topic.id, author, { body: '新增留言' });
  assert.equal(feedback.comments.length, 3);
  assert.equal(store.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE source_id = ?').get(topic.id).recipients_json, snapshot);
  store.db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topic.id);
  assert.throws(() => store.setVote(topic.id, author, true, reason), error => error.status === 409);
  assert.throws(() => store.addComment(topic.id, author, { body: '应用后留言' }), error => error.status === 409);
  store.db.close();
});

test('upgrades the three-kind schema without losing votes, boosts, replies or milestones on restart', () => {
  const db = new DatabaseSync(':memory:');
  const initial = new DiscussionStore(db);
  const topics = [
    initial.create(author, { kind: 'new', title: '水獭', animalName: '快乐水獭', body: '水獭技能提议。' }),
    initial.create(author, { kind: 'change', title: '狮子', animalId: 1, animalName: '狮子', body: '动物调整提议。' }),
    initial.create(author, { kind: 'mechanism', title: '加赛机制', animalName: '完善加赛流程', body: '机制调整提议。' }),
  ];
  for (const topic of topics) {
    const parent = initial.addComment(topic.id, author, { body: '保留原有主留言。' }).comments[0];
    initial.addComment(topic.id, reviewer, { body: '保留原有回复。', parentId: parent.id });
    initial.setCommentVote(topic.id, parent.id, reviewer, 'up');
    for (let index = 0; index < 5; index++) initial.setVote(topic.id, { ...reviewer, token: `vote-${index}`, name: `旧支持者#${2000 + index}` }, true, reason);
    initial.adopt(topic.id, developer, { revision: topic.revision });
  }
  db.prepare("UPDATE discussion_topics SET status = 'applied', applied_at = ? WHERE id = ?").run('2026-10-12T01:02:03.000Z', topics[0].id);
  const before = topics.map(topic => initial.get(topic.id, reviewer));
  // Recreate the previous three-kind parent, keeping its exact child tables
  // and foreign keys. This reproduces the deployed schema before this update.
  const currentSql = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql;
  const legacySql = currentSql.replace(/CREATE TABLE (?:"discussion_topics"|discussion_topics)/, 'CREATE TABLE discussion_topics_legacy')
    .replaceAll(", 'website'", '')
    .replaceAll(", 'achievement'", '')
    .replace(/\s*request_type TEXT,/, '')
    .replace(/,\s*CHECK \(\(kind IN \('website'[\s\S]*?request_type IS NULL\)\)/, '');
  const columns = db.prepare('PRAGMA table_info(discussion_topics)').all().map(column => column.name).filter(column => column !== 'request_type').join(', ');
  db.exec(`PRAGMA foreign_keys = OFF;
    ${legacySql};
    INSERT INTO discussion_topics_legacy (${columns}) SELECT ${columns} FROM discussion_topics;
    DROP TABLE discussion_topics;
    ALTER TABLE discussion_topics_legacy RENAME TO discussion_topics;
    PRAGMA foreign_keys = ON;`);
  assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql, /website/);
  const upgraded = new DiscussionStore(db);
  assert.deepEqual(topics.map(topic => upgraded.get(topic.id, reviewer)), before);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const website = upgraded.create(author, payload());
  const restarted = new DiscussionStore(db);
  assert.equal(restarted.get(website.id).requestType, 'new');
  assert.deepEqual(topics.map(topic => restarted.get(topic.id, reviewer)), before);
  assert.throws(() => db.prepare('UPDATE discussion_topics SET request_type = NULL WHERE id = ?').run(website.id), /CHECK constraint/);
  assert.throws(() => db.prepare("UPDATE discussion_topics SET request_type = 'new' WHERE id = ?").run(topics[0].id), /CHECK constraint/);
  db.close();
});
