import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'animal-section-author', name: '动物设计#1234', role: 'player' };
const other = { token: 'animal-section-other', name: '其他设计#1234', role: 'player' };
const animal = overrides => ({ kind: 'new', title: '水獭', animalName: '有收益也有代价的新动物', ...overrides });
const combined = (positive, negative) => [positive ? `正收益部分\n${positive}` : '', negative ? `负收益部分\n${negative}` : ''].filter(Boolean).join('\n\n');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, store: new DiscussionStore(db) };
}

test('new and change animal sections round-trip separately and share canonical body with list and search', t => {
  const { db, store } = fixture(t);
  for (const kind of ['new', 'change']) {
    const topic = store.create(author, animal({
      kind, ...(kind === 'change' ? { animalId: 1 } : {}),
      positiveBody: '  捡回石头\n增加积分。  ', negativeBody: '\t失去石头\n扣除积分。\t',
      body: '这段旧正文不会覆盖结构化内容',
    }));
    assert.equal(topic.positiveBody, '捡回石头\n增加积分。');
    assert.equal(topic.negativeBody, '失去石头\n扣除积分。');
    assert.equal(topic.body, combined(topic.positiveBody, topic.negativeBody));
    assert.equal(db.prepare('SELECT body FROM discussion_topics WHERE id = ?').get(topic.id).body, topic.body);
    assert.deepEqual(store.get(topic.id, author), topic);
    const listed = store.list({ kind, query: '扣除积分' }).items;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, topic.id);
    assert.equal(listed[0].positiveBody, topic.positiveBody);
    assert.equal(listed[0].negativeBody, topic.negativeBody);
    assert.equal(listed[0].body, topic.body);
  }
});

test('either animal section may be empty, omitted or null while at least one has text', t => {
  const { store } = fixture(t);
  for (const fields of [
    { positiveBody: '积分奖励' }, { positiveBody: '积分奖励', negativeBody: '' },
    { positiveBody: '积分奖励', negativeBody: null }, { positiveBody: '积分奖励', negativeBody: ' \n\t ' },
  ]) {
    const topic = store.create(author, animal(fields));
    assert.equal(topic.positiveBody, '积分奖励');
    assert.equal(topic.negativeBody, '');
    assert.equal(topic.body, combined('积分奖励', ''));
  }
  const negativeOnly = store.create(author, animal({ positiveBody: null, negativeBody: '技能成本' }));
  assert.equal(negativeOnly.positiveBody, '');
  assert.equal(negativeOnly.negativeBody, '技能成本');
  assert.equal(negativeOnly.body, combined('', '技能成本'));
  for (const fields of [{ positiveBody: '' }, { negativeBody: ' \n ' }, { positiveBody: '', negativeBody: '' }]) {
    assert.throws(() => store.create(author, animal({ body: '不能绕过结构化空值校验', ...fields })), /至少填写一项/);
  }
});

test('animal sections validate text, controls and the existing 5000-character total using Unicode characters', t => {
  const { store } = fixture(t);
  for (const fields of [
    { positiveBody: 3 }, { positiveBody: '奖励', negativeBody: false },
    { positiveBody: '奖励\0' }, { positiveBody: '奖励', negativeBody: '代价\u200b' },
  ]) assert.throws(() => store.create(author, animal(fields)), error => error.status === 400);
  const maximum = store.create(author, animal({ positiveBody: '🦦'.repeat(4994) }));
  assert.equal([...maximum.body].length, 5000);
  assert.throws(() => store.create(author, animal({ positiveBody: '🦦'.repeat(4995) })), /正文不能超过 5000/);
  const twoSections = store.create(author, animal({ positiveBody: '正'.repeat(2500), negativeBody: '负'.repeat(2486) }));
  assert.equal([...twoSections.body].length, 5000);
  assert.throws(() => store.create(author, animal({ positiveBody: '正'.repeat(2500), negativeBody: '负'.repeat(2487) })), /正文不能超过 5000/);
});

test('legacy bodies and old rows remain unchanged when the auxiliary section table is introduced', t => {
  const { db, store } = fixture(t);
  const topic = store.create(author, animal({ body: '旧式正文\n依旧完整保留。', positiveBody: null, negativeBody: null }));
  assert.equal(topic.positiveBody, null);
  assert.equal(topic.negativeBody, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections').get().n, 0);
  const rowBefore = db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(topic.id);
  const schemaBefore = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql;
  db.exec('DROP TABLE discussion_animal_sections');
  const restarted = new DiscussionStore(db);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(topic.id), rowBefore);
  assert.equal(db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql, schemaBefore);
  assert.equal(restarted.get(topic.id).body, topic.body);
  assert.equal(restarted.list({ query: '旧式正文' }).items[0].positiveBody, null);
});

test('section edits honor ownership and revision, then body-only edits and kind changes clear old sections', t => {
  const { db, store } = fixture(t);
  const original = store.create(author, animal({ positiveBody: '初始奖励', negativeBody: '初始代价' }));
  const update = animal({ positiveBody: '', negativeBody: '新代价', revision: original.revision });
  assert.throws(() => store.update(original.id, other, update), error => error.status === 403);
  const edited = store.update(original.id, author, update);
  assert.equal(edited.revision, original.revision + 1);
  assert.equal(edited.positiveBody, '');
  assert.equal(edited.negativeBody, '新代价');
  assert.throws(() => store.update(original.id, author, update), error => error.status === 409);
  assert.deepEqual(store.get(original.id, author), edited);
  const legacy = store.update(original.id, author, animal({ body: '切回旧式正文', revision: edited.revision }));
  assert.equal(legacy.body, '切回旧式正文');
  assert.equal(legacy.positiveBody, null);
  assert.equal(legacy.negativeBody, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections WHERE topic_id = ?').get(original.id).n, 0);
  const structured = store.update(original.id, author, animal({ positiveBody: '再写奖励', revision: legacy.revision }));
  const website = store.update(original.id, author, {
    kind: 'website', requestType: 'new', title: '网站功能', animalName: '网站改进说明',
    body: '改为网站议题正文', revision: structured.revision,
  });
  assert.equal(website.positiveBody, null);
  assert.equal(website.negativeBody, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections WHERE topic_id = ?').get(original.id).n, 0);
});

test('nonanimal proposals reject animal section fields and preserve their existing body interface', t => {
  const { store } = fixture(t);
  for (const kind of ['mechanism', 'website', 'achievement']) {
    const payload = { kind, requestType: 'new', title: '新方案', animalName: '方案介绍', body: '现有正文内容' };
    const topic = store.create(author, payload);
    assert.equal(topic.positiveBody, null);
    assert.equal(topic.negativeBody, null);
    for (const fields of [{ positiveBody: '奖励' }, { negativeBody: '' }, { positiveBody: null }]) {
      assert.throws(() => store.create(author, { ...payload, ...fields }), /只有动物议题/);
      assert.throws(() => store.update(topic.id, author, { ...payload, ...fields, revision: topic.revision }), /只有动物议题/);
    }
    assert.equal(store.get(topic.id).revision, 1);
  }
});

test('section storage failures roll back creation and edits, including a create within an outer transaction', t => {
  const { db, store } = fixture(t);
  const original = store.create(author, animal({ positiveBody: '原奖励', negativeBody: '原代价' }));
  db.exec(`CREATE TRIGGER fail_animal_section BEFORE INSERT ON discussion_animal_sections
    WHEN NEW.negative_body = '触发失败' BEGIN SELECT RAISE(ABORT, '分段保存失败'); END`);
  const failed = animal({ positiveBody: '新奖励', negativeBody: '触发失败' });
  assert.throws(() => store.create(author, failed), /分段保存失败/);
  assert.equal(store.list().total, 1);
  db.exec('BEGIN IMMEDIATE');
  assert.throws(() => store.create(author, failed), /分段保存失败/);
  assert.equal(db.isTransaction, true, 'create savepoint does not roll back the caller transaction');
  db.exec('COMMIT');
  assert.throws(() => store.update(original.id, author, { ...failed, revision: original.revision }), /分段保存失败/);
  assert.deepEqual(store.get(original.id, author), original);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections').get().n, 1);
});

test('sections survive store restart and cascade away with the deleted animal topic', t => {
  const { db, store } = fixture(t);
  const topic = store.create(author, animal({ kind: 'change', animalId: 1, positiveBody: '奖励', negativeBody: '代价' }));
  const restarted = new DiscussionStore(db);
  assert.deepEqual(restarted.get(topic.id, author), topic);
  restarted.delete(topic.id, author, { revision: topic.revision });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_animal_sections').get().n, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
