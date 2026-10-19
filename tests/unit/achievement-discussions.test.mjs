import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const START = Date.parse('2026-10-13T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const author = { token: 'achievement-owner', name: '成就作者#1234', role: 'player' };
const supporter = { token: 'achievement-supporter', name: '成就支持#5678', role: 'judge' };
const developer = { token: 'achievement-developer', name: '开发者#9012', role: 'player', canAdoptTopics: true };
const REASON = '这个成就可以鼓励玩家参与策划并记录有意义的贡献';
const payload = overrides => ({
  kind: 'achievement', requestType: 'new', title: '新成就：共同策划',
  animalName: '记录参与共同策划的贡献', body: '建议在玩家的策划议题被采纳时授予这个成就。', ...overrides,
});

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = { value: START };
  const store = new DiscussionStore(db, { now: () => clock.value, ...options });
  return { db, clock, store };
}
const invalid = action => assert.throws(action, error => error.status === 400);

test('achievement proposals create and edit both request subtypes with Unicode titles and no animal or skill association', t => {
  const { store } = fixture(t);
  const created = store.create(author, payload({ title: '🏆'.repeat(80), skillName: '旧表单遗留技能' }));
  assert.equal([...created.title].length, 80);
  assert.equal(created.kind, 'achievement');
  assert.equal(created.requestType, 'new');
  assert.equal(created.animalId, null);
  assert.equal(created.skillName, null);
  assert.equal(created.animalName, '记录参与共同策划的贡献');
  const edited = store.update(created.id, author, payload({ requestType: 'change', title: '调整共同策划成就', body: '补充新的成就触发条件。', revision: created.revision }));
  assert.equal(edited.requestType, 'change');
  assert.equal(edited.title, '调整共同策划成就');
  assert.equal(edited.body, '补充新的成就触发条件。');
  assert.equal(edited.revision, created.revision + 1);
  assert.equal(store.create(author, payload({ requestType: 'change' })).requestType, 'change');
});

test('achievement metadata validation requires a subtype and a complete bounded description', t => {
  const { store } = fixture(t);
  for (const requestType of [undefined, null, '', 'adjust', 'achievement', 1]) invalid(() => store.create(author, payload({ requestType })));
  for (const overrides of [
    { animalId: 1 }, { animalId: 0 }, { title: '🏆'.repeat(81) }, { title: '' },
    { animalName: undefined }, { animalName: ' ' }, { animalName: '述'.repeat(161) },
    { body: '' }, { body: '文'.repeat(5001) }, { title: '跨\n行标题' },
  ]) invalid(() => store.create(author, payload(overrides)));
  const created = store.create(author, payload({ animalName: '述'.repeat(160), body: '文'.repeat(5000), animalId: null }));
  assert.equal(created.body.length, 5000);
  for (const kind of ['new', 'change']) invalid(() => store.create(author, payload({ kind, title: '新议题', animalId: kind === 'change' ? 1 : null })));
});

test('achievement kind and subtype filters search title description and body without changing animal sidebar aggregates', t => {
  const { store } = fixture(t);
  store.create(author, { kind: 'new', title: '水獭', animalName: '快乐水獭', body: '动物提议。' });
  store.create(author, { kind: 'change', title: '狮子', animalId: 1, animalName: '狮子', body: '动物调整。' });
  const before = store.list();
  const addition = store.create(author, payload({ title: '名片荣誉', animalName: '记录共同策划足迹', body: '提供独特的生涯纪念。' }));
  const adjustment = store.create(author, payload({ requestType: 'change', title: '荣誉改进' }));
  const website = store.create(author, { kind: 'website', requestType: 'new', title: '页面功能', animalName: '搜索功能', body: '网页功能提议。' });
  assert.equal(store.list({ kind: 'achievement' }).total, 2);
  assert.deepEqual(store.list({ kind: 'achievement', requestType: 'new' }).items.map(item => item.id), [addition.id]);
  assert.deepEqual(store.list({ kind: 'achievement', requestType: 'change' }).items.map(item => item.id), [adjustment.id]);
  assert.deepEqual(store.list({ requestType: 'new' }).items.map(item => item.id), [website.id], 'a subtype filter without a kind retains the website meaning');
  for (const query of ['名片荣誉', '共同策划足迹', '生涯纪念']) {
    assert.deepEqual(store.list({ kind: 'achievement', query }).items.map(item => item.id), [addition.id]);
  }
  assert.equal(store.list().animalCount, before.animalCount);
  assert.deepEqual(store.list().animalFilters, before.animalFilters);
  invalid(() => store.list({ kind: 'achievement', requestType: 'invalid' }));
});

test('mechanism proposals support both subtypes while legacy omitted types default to adjustment', t => {
  const { store } = fixture(t);
  const mechanism = overrides => ({ kind: 'mechanism', title: '轮次玩法', animalName: '丰富赛事流程', body: '机制议题的完整建议。', ...overrides });
  const legacy = store.create(author, mechanism());
  assert.equal(legacy.requestType, 'change');
  const addition = store.create(author, mechanism({ requestType: 'new', title: '增加加赛' }));
  const adjustment = store.create(author, mechanism({ requestType: 'change', title: '赛制调整' }));
  assert.equal(addition.requestType, 'new');
  assert.equal(adjustment.requestType, 'change');
  assert.deepEqual(store.list({ kind: 'mechanism', requestType: 'new' }).items.map(item => item.id), [addition.id]);
  assert.deepEqual(new Set(store.list({ kind: 'mechanism', requestType: 'change' }).items.map(item => item.id)), new Set([legacy.id, adjustment.id]));
  const edited = store.update(legacy.id, author, mechanism({ requestType: 'new', title: '新的轮次', body: '改为新增机制的具体说明。', revision: legacy.revision }));
  assert.equal(edited.requestType, 'new');
  assert.equal(edited.body, '改为新增机制的具体说明。');
  assert.equal(edited.revision, legacy.revision + 1);
  for (const requestType of ['', 'invalid', 1]) {
    invalid(() => store.create(author, mechanism({ requestType })));
    invalid(() => store.update(edited.id, author, mechanism({ requestType, revision: edited.revision })));
  }
  assert.equal(store.get(edited.id).requestType, 'new');
  invalid(() => store.list({ kind: 'mechanism', requestType: 'invalid' }));
});

test('achievement participation follows shared Boost comment adoption and fixed topic reward snapshots', t => {
  const awards = [];
  const { store, db } = fixture(t, { onAdopt: events => awards.push(...events) });
  const topic = store.create(author, payload());
  const comment = store.addComment(topic.id, supporter, { body: '建议补充成就的展示位置和获奖条件。' }).comments[0];
  const reply = store.addComment(topic.id, author, { body: '可以放在个人资料中。', parentId: comment.id }).comments.find(item => item.parentId);
  assert.equal(reply.parentId, comment.id);
  store.adoptComment(topic.id, comment.id, author, { revision: comment.revision });
  assert.ok(awards.some(event => event.kind === 'comment_author' && event.name === supporter.name));
  const vote = store.setVote(topic.id, supporter, true, REASON);
  assert.equal(vote.voteCount, 1);
  assert.equal(vote.boosts.length, 1);
  store.setVote(topic.id, supporter, false);
  const second = store.setVote(topic.id, supporter, true, REASON);
  assert.notEqual(second.boosts[0].id, vote.boosts[0].id);
  const accepted = store.adopt(topic.id, developer, { revision: topic.revision });
  assert.equal(accepted.status, 'accepted');
  assert.ok(awards.some(event => event.kind === 'topic_author' && event.name === author.name));
  assert.ok(awards.some(event => event.kind === 'topic_support' && event.name === supporter.name));
  const snapshot = db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json;
  const awardCount = awards.length;
  const late = { token: 'achievement-late', name: '后续支持#3456', role: 'player' };
  assert.equal(store.setVote(topic.id, late, true, REASON).voteCount, 2);
  assert.equal(store.addComment(topic.id, late, { body: '采纳以后也可继续补充意见。' }).comments.length, 3);
  assert.equal(awards.length, awardCount);
  assert.equal(db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json, snapshot);
});

test('unsupported achievement proposals expire and can be republished after meaningful editing', t => {
  const { store, clock } = fixture(t);
  const topic = store.create(author, payload());
  assert.equal(topic.expiresAt, new Date(START + 14 * DAY).toISOString());
  clock.value += 14 * DAY;
  const expired = store.get(topic.id, author);
  assert.equal(expired.status, 'expired');
  assert.equal(store.list({ kind: 'achievement' }).total, 0);
  assert.equal(store.list({ kind: 'achievement', status: 'expired' }).total, 1);
  assert.throws(() => store.setVote(topic.id, supporter, true, REASON), error => error.status === 409);
  const republished = store.update(topic.id, author, payload({ revision: expired.revision, body: '完善触发条件并补充成就展示位置。' }));
  assert.equal(republished.status, 'pending');
  assert.equal(republished.expiresAt, new Date(Date.parse(republished.publishedAt) + 14 * DAY).toISOString());
});

test('a deployed four-kind SQLite schema expands without losing topics children Boosts or reward snapshots', t => {
  const { db, store } = fixture(t);
  const oldTopics = [
    store.create(author, { kind: 'new', title: '水獭', animalName: '快乐水獭', body: '动物提议。' }),
    store.create(author, { kind: 'change', title: '狮子', animalId: 1, animalName: '狮子', body: '动物调整。' }),
    store.create(author, { kind: 'mechanism', title: '加赛机制', animalName: '完善赛制', body: '机制提议。' }),
    store.create(author, { kind: 'website', requestType: 'change', title: '页面体验', animalName: '改善页面交互', body: '网站功能调整。' }),
  ];
  for (const topic of oldTopics) {
    store.setVote(topic.id, supporter, true, REASON);
    const comment = store.addComment(topic.id, supporter, { body: '保留原有留言。' }).comments[0];
    store.addComment(topic.id, author, { body: '保留原有回复。', parentId: comment.id });
    store.setCommentVote(topic.id, comment.id, author, 'up');
    store.adoptComment(topic.id, comment.id, author, { revision: comment.revision });
    store.adopt(topic.id, developer, { revision: topic.revision });
  }
  db.prepare("UPDATE discussion_topics SET status='applied', applied_at=? WHERE id=?").run(new Date(START).toISOString(), oldTopics[0].id);
  const tables = ['discussion_topics', 'discussion_votes', 'discussion_boosts', 'discussion_comments', 'discussion_comment_votes', 'discussion_adoption_reward_snapshots', 'discussion_vote_events'];
  const dump = table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const before = new Map(tables.map(table => [table, dump(table)]));
  const columnNames = db.prepare('PRAGMA table_info(discussion_topics)').all().map(column => column.name)
    .filter(name => !['opposition_reached_at', 'voided_at', 'voided_from_status'].includes(name));
  const columns = columnNames.join(',');
  const legacySelect = columnNames.map(column => column === 'request_type' ? "CASE WHEN kind='mechanism' THEN NULL ELSE request_type END" : column).join(',');
  // The deployed parent has four kinds and website-only request_type rules.
  // Its child tables retain references to the original parent table name.
  db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE discussion_topics_legacy (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('new','change','mechanism','website')),
      request_type TEXT, title TEXT NOT NULL, animal_id INTEGER, animal_name TEXT, skill_name TEXT, body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','applied','expired')),
      author_token TEXT NOT NULL, author_name TEXT NOT NULL, author_role TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, edited_at TEXT,
      support_reached_at TEXT, accepted_at TEXT, applied_at TEXT, published_at TEXT, expires_at TEXT, expired_at TEXT,
      CHECK((kind IN ('new','mechanism','website') AND animal_id IS NULL AND animal_name IS NOT NULL)
        OR (kind='change' AND animal_id BETWEEN 1 AND ${ANIMAL_ROLE_COUNT})),
      CHECK((kind='website' AND request_type IS NOT NULL AND request_type IN ('change','new'))
        OR (kind<>'website' AND request_type IS NULL))
    );
    INSERT INTO discussion_topics_legacy(${columns}) SELECT ${legacySelect} FROM discussion_topics;
    DROP TABLE discussion_topics;
    ALTER TABLE discussion_topics_legacy RENAME TO discussion_topics;
    PRAGMA foreign_keys=ON;`);
  const upgraded = new DiscussionStore(db, { now: () => START });
  for (const table of tables) assert.deepEqual(dump(table), before.get(table), `${table} rows survive the schema migration`);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(upgraded.get(oldTopics[2].id).requestType, 'change', 'legacy mechanism proposals acquire the compatible adjustment subtype');
  const added = upgraded.create(author, payload());
  assert.equal(added.kind, 'achievement');
  assert.throws(() => db.prepare('UPDATE discussion_topics SET animal_id=1 WHERE id=?').run(added.id), /CHECK constraint/);
  assert.throws(() => db.prepare('UPDATE discussion_topics SET request_type=NULL WHERE id=?').run(added.id), /CHECK constraint/);
  assert.throws(() => db.prepare("UPDATE discussion_topics SET request_type='invalid' WHERE id=?").run(added.id), /CHECK constraint/);
  assert.throws(() => db.prepare("UPDATE discussion_topics SET request_type='new' WHERE id=?").run(oldTopics[0].id), /CHECK constraint/);
  const restarted = new DiscussionStore(db, { now: () => START });
  assert.equal(restarted.get(added.id).requestType, 'new');
  assert.equal(restarted.create(author, payload({ requestType: 'change' })).requestType, 'change');
  for (const table of tables.filter(table => table !== 'discussion_topics')) assert.deepEqual(dump(table), before.get(table), `${table} rows survive subsequent startup`);
  for (const old of before.get('discussion_topics')) assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(old.id), old);
});
