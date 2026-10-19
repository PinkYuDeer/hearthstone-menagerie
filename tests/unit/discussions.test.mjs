import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const alice = { token: 'token-alice', name: '爱丽丝', role: 'player' };
const bob = { token: 'token-bob', name: '鲍勃', role: 'judge' };
const mallory = { token: 'token-mallory', name: '马洛里', role: 'player' };
const developer = { token: 'token-developer', name: '网站开发者', role: 'player', canAdoptTopics: true };

function store() { return new DiscussionStore(new DatabaseSync(':memory:')); }
function topicPayload(overrides = {}) { return { kind: 'new', title: '建议长颈鹿', animalName: '长颈鹿', body: '希望加入长颈鹿。', ...overrides }; }
function status(error, expected) { assert.equal(error?.status, expected, error?.message); return true; }
function throws(fn, expected) { assert.throws(fn, (error) => status(error, expected)); }

function notificationProbe(db, registered = null) {
  db.exec(`CREATE TABLE adoption_notifications (
    recipient_name TEXT, event_key TEXT, kind TEXT, title TEXT, url TEXT,
    UNIQUE (recipient_name, event_key)
  )`);
  const probe = {
    registered, failAfter: 0, written: 0,
    create(event) {
      if (this.registered && !this.registered.has(event.recipientName)) return;
      if (event.dedupePrefix && db.prepare(`SELECT 1 FROM adoption_notifications
        WHERE recipient_name = ? AND substr(event_key, 1, length(?)) = ?`).get(event.recipientName, event.dedupePrefix, event.dedupePrefix)) return;
      const result = db.prepare(`INSERT INTO adoption_notifications (recipient_name, event_key, kind, title, url)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(event.recipientName, event.eventKey, event.kind, event.title, event.url);
      if (result.changes && this.failAfter && ++this.written === this.failAfter) throw new Error('历史通知写入失败');
    },
    list() { return db.prepare('SELECT * FROM adoption_notifications ORDER BY rowid').all(); },
  };
  return probe;
}

test('new comments notify the topic owner and replies notify both authors without self-notifications or duplicates', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const topic = s.create(alice, topicPayload());
  s.addComment(topic.id, alice, { body: '自己的补充' });
  assert.equal(events.length, 0);
  const parent = s.addComment(topic.id, bob, { body: '第三方留言' }).comments.find(comment => comment.author.name === bob.name);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    kind: 'discussion_comment', recipientName: alice.name, title: '议题有新留言',
    body: `${bob.name}在「${topic.title}」留言：第三方留言`,
    url: `/discussions?topic=${topic.id}#comment-${parent.id}`, eventKey: `comment:${parent.id}:${alice.name}`,
  });
  const reply = s.addComment(topic.id, mallory, { body: '第三方回复', parentId: parent.id }).comments.find(comment => comment.parentId === parent.id);
  assert.deepEqual(events.slice(1).map(event => [event.kind, event.recipientName, event.eventKey]), [
    ['discussion_reply', alice.name, `comment:${reply.id}:${alice.name}`],
    ['discussion_reply', bob.name, `comment:${reply.id}:${bob.name}`],
  ]);
  const ownParent = s.addComment(topic.id, alice, { body: '另一条自述' }).comments.find(comment => comment.body === '另一条自述');
  s.addComment(topic.id, bob, { body: '回复作者自己的留言', parentId: ownParent.id });
  assert.equal(events.length, 4, 'the topic owner and parent author are the same recipient');
  s.addComment(topic.id, bob, { body: '回复自己的留言', parentId: parent.id });
  assert.equal(events.length, 5, 'the replier receives no notification for their own parent comment');
  assert.equal(events.at(-1).recipientName, alice.name);
});

test('reply recipient identities normalize Unicode and notification previews remain bounded', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const topic = s.create({ ...alice, name: 'Café#1234' }, topicPayload());
  const parent = s.addComment(topic.id, { ...bob, name: 'Cafe\u0301#1234' }, { body: '同一个人的旧格式' }).comments[0];
  assert.equal(events.length, 0);
  s.addComment(topic.id, mallory, { body: '🦚'.repeat(1000), parentId: parent.id });
  assert.equal(events.length, 1);
  assert.equal(events[0].recipientName, 'Café#1234');
  assert.equal([...events[0].body].length, 500);
  assert.ok(events[0].body.endsWith('🦚…'));
});

test('topic adoption status changes and comment adoption notify authors once per actual transition', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const topic = s.create(alice, topicPayload());
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `notify-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  const comment = s.addComment(topic.id, bob, { body: '更具体的方案' }).comments[0];
  events.length = 0;
  const acceptedComment = s.adoptComment(topic.id, comment.id, alice, { revision: comment.revision }).comments[0];
  s.adoptComment(topic.id, comment.id, alice, { revision: acceptedComment.revision });
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'system');
  assert.equal(events[0].recipientName, bob.name);
  assert.equal(events[0].url, `/discussions?topic=${topic.id}#comment-${comment.id}`);
  const accepted = s.adopt(topic.id, developer, { revision: 1 });
  s.adopt(topic.id, developer, { revision: accepted.revision });
  const pending = s.withdrawAdoption(topic.id, developer, { revision: accepted.revision });
  s.withdrawAdoption(topic.id, developer, { revision: pending.revision });
  s.adopt(topic.id, developer, { revision: pending.revision });
  assert.deepEqual(events.slice(1).map(event => [event.kind, event.recipientName]), [
    ['system', alice.name], ['system', bob.name],
    ['discussion_adoption_withdrawn', alice.name],
    ['system', alice.name], ['system', bob.name],
  ]);
  assert.equal(new Set(events.map(event => event.eventKey)).size, 6);
});

test('topic adoption notifies each normalized participant at their first comment or reply and avoids duplicating the author', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const author = { ...alice, name: 'Café#1234' };
  const participant = { ...bob, name: 'Léon#4321' };
  const topic = s.create(author, topicPayload());
  s.addComment(topic.id, { ...author, name: 'Cafe\u0301#1234' }, { body: '作者自己的补充' });
  const first = s.addComment(topic.id, participant, { body: '参与者第一次留言' }).comments.find(item => item.body === '参与者第一次留言');
  s.addComment(topic.id, { ...participant, name: 'Le\u0301on#4321' }, { body: '同一个参与者的另一条留言' });
  const reply = s.addComment(topic.id, mallory, { body: '只参与回复的人', parentId: first.id }).comments.find(item => item.body === '只参与回复的人');
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `participant-vote-${i}`, name: `未留言的支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  events.length = 0;
  const accepted = s.adopt(topic.id, developer, { revision: 1 });
  s.adopt(topic.id, developer, { revision: accepted.revision });
  assert.deepEqual(events.map(event => [event.kind, event.recipientName, event.url]), [
    ['system', author.name, `/discussions?topic=${topic.id}`],
    ['system', participant.name, `/discussions?topic=${topic.id}#comment-${first.id}`],
    ['system', mallory.name, `/discussions?topic=${topic.id}#comment-${reply.id}`],
  ]);
  assert.equal(events[0].title, '议题已被采纳');
  assert.ok(events.slice(1).every(event => event.title === '你参与留言的议题已被采纳'));
});

test('self-adopted topics and comments still notify their author and an adopting participant receives a milestone', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const topic = s.create(developer, topicPayload());
  const ownComment = s.addComment(topic.id, developer, { body: '自己的可采纳方案' }).comments[0];
  const acceptedComment = s.adoptComment(topic.id, ownComment.id, developer, { revision: 1 }).comments[0];
  s.adoptComment(topic.id, ownComment.id, developer, { revision: acceptedComment.revision });
  assert.equal(events.length, 1);
  assert.equal(events[0].recipientName, developer.name);
  assert.equal(events[0].kind, 'system');
  assert.equal(events[0].title, '留言已被采纳');
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `self-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  s.adopt(topic.id, developer, { revision: 1 });
  assert.equal(events.length, 2, '作者自己的留言不会额外产生参与者通知');
  assert.equal(events[1].recipientName, developer.name);
  assert.equal(events[1].title, '议题已被采纳');
  const other = s.create(alice, topicPayload({ title: '另一个议题' }));
  const participantComment = s.addComment(other.id, developer, { body: '开发者也参与留言' }).comments[0];
  for (let i = 0; i < 5; i++) s.setVote(other.id, { token: `adopter-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  events.length = 0;
  s.adopt(other.id, developer, { revision: 1 });
  assert.deepEqual(events.map(event => event.recipientName), [alice.name, developer.name]);
  assert.equal(events[1].url, `/discussions?topic=${other.id}#comment-${participantComment.id}`);
});

test('failed adoption notification writes roll back status, reward snapshot and already-written notifications', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE adoption_notify_probe (event_key TEXT)');
  let failing = false;
  let count = 0;
  const s = new DiscussionStore(db, { onNotify: event => {
    if (!failing) return;
    db.prepare('INSERT INTO adoption_notify_probe (event_key) VALUES (?)').run(event.eventKey);
    if (++count === 2) throw new Error('采纳通知写入失败');
  } });
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '会收到参与通知' }).comments[0];
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `rollback-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  const before = s.get(topic.id);
  failing = true;
  assert.throws(() => s.adopt(topic.id, developer, { revision: 1 }), /采纳通知写入失败/);
  assert.deepEqual(s.get(topic.id), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM adoption_notify_probe').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 0);
  count = 1;
  assert.throws(() => s.adoptComment(topic.id, comment.id, alice, { revision: 1 }), /采纳通知写入失败/);
  assert.deepEqual(s.get(topic.id), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM adoption_notify_probe').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 0);
});

test('historical adoption notifications cover accepted and applied topics and accepted comments on withdrawn topics once', () => {
  const db = new DatabaseSync(':memory:');
  const probe = notificationProbe(db);
  const s = new DiscussionStore(db, { onNotify: event => probe.create(event) });
  const accepted = s.create(alice, topicPayload());
  s.addComment(accepted.id, alice, { body: '作者补充，不重复通知' });
  const first = s.addComment(accepted.id, bob, { body: '第一条参与留言' }).comments.find(item => item.body === '第一条参与留言');
  s.addComment(accepted.id, bob, { body: '第二条参与留言' });
  const reply = s.addComment(accepted.id, mallory, { body: '只留下回复', parentId: first.id }).comments.find(item => item.body === '只留下回复');
  const applied = s.create(bob, topicPayload({ title: '已应用议题' }));
  s.addComment(applied.id, mallory, { body: '参与已应用议题' });
  const withdrawn = s.create(mallory, topicPayload({ title: '已撤回采纳的议题' }));
  const adoptedComment = s.addComment(withdrawn.id, alice, { body: '此前已采纳留言' }).comments[0];
  const pending = s.create(developer, topicPayload({ title: '未采纳议题' }));
  s.addComment(pending.id, alice, { body: '未采纳议题的留言' });
  db.prepare("UPDATE discussion_topics SET status = 'accepted', accepted_at = ?, revision = 2 WHERE id = ?").run('2026-10-10T00:00:00.000Z', accepted.id);
  db.prepare("UPDATE discussion_topics SET status = 'applied', accepted_at = ?, applied_at = ?, revision = 9 WHERE id = ?").run('2026-10-10T00:00:00.000Z', '2026-10-11T00:00:00.000Z', applied.id);
  db.prepare('UPDATE discussion_topics SET accepted_at = ? WHERE id = ?').run('2026-10-10T00:00:00.000Z', withdrawn.id);
  for (const id of [first.id, adoptedComment.id]) db.prepare('UPDATE discussion_comments SET accepted_at = ?, revision = 2 WHERE id = ?').run('2026-10-10T00:00:00.000Z', id);
  db.exec('DELETE FROM adoption_notifications');
  assert.equal(s.reconcileAdoptionNotifications(), 7);
  const events = probe.list();
  assert.equal(events.length, 7);
  assert.ok(events.every(event => event.kind === 'system'));
  assert.equal(events.filter(event => event.url === `/discussions?topic=${accepted.id}` && event.recipient_name === alice.name).length, 1);
  assert.equal(events.filter(event => event.url === `/discussions?topic=${accepted.id}#comment-${first.id}` && event.recipient_name === bob.name).length, 2, '采纳留言与参与议题采纳分别通知');
  assert.equal(events.filter(event => event.url === `/discussions?topic=${accepted.id}#comment-${reply.id}` && event.recipient_name === mallory.name).length, 1);
  assert.equal(events.filter(event => event.url === `/discussions?topic=${applied.id}` && event.recipient_name === bob.name).length, 1);
  assert.equal(events.filter(event => event.url === `/discussions?topic=${withdrawn.id}#comment-${adoptedComment.id}` && event.recipient_name === alice.name).length, 1);
  assert.ok(events.every(event => event.url !== `/discussions?topic=${withdrawn.id}` && !event.url.includes(pending.id)));
  s.reconcileAdoptionNotifications();
  assert.equal(probe.list().length, 7);
  db.prepare("UPDATE discussion_topics SET status = 'applied', revision = revision + 3 WHERE id = ?").run(accepted.id);
  s.reconcileAdoptionNotifications();
  assert.equal(probe.list().length, 7, '应用导致版本变更不重复补发采纳通知');
});

test('reconciliation keeps live adoption notifications and filters later-bound recipients by NFC name', () => {
  const db = new DatabaseSync(':memory:');
  const laterName = 'Café#1234';
  const later = { ...mallory, name: 'Cafe\u0301#1234' };
  const registered = new Set([alice.name, bob.name]);
  const probe = notificationProbe(db, registered);
  const s = new DiscussionStore(db, { onNotify: event => probe.create(event) });
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '已经注册的参与人' }).comments[0];
  const reply = s.addComment(topic.id, later, { body: '以后绑定的回复人', parentId: comment.id }).comments.find(item => item.body === '以后绑定的回复人');
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `reconcile-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  s.adoptComment(topic.id, reply.id, alice, { revision: 1 });
  s.adopt(topic.id, developer, { revision: 1 });
  const before = probe.list();
  s.reconcileAdoptionNotifications();
  assert.deepEqual(probe.list(), before, '已发送实时采纳通知不重复补发');
  registered.add(laterName);
  assert.equal(s.reconcileAdoptionNotifications(later.name), 2);
  const added = probe.list().slice(before.length);
  assert.equal(added.length, 2);
  assert.ok(added.every(event => event.recipient_name === laterName && event.url === `/discussions?topic=${topic.id}#comment-${reply.id}`));
  assert.deepEqual(added.map(event => event.title).sort(), ['你参与留言的议题已被采纳', '留言已被采纳'].sort());
  s.reconcileAdoptionNotifications(laterName);
  s.reconcileAdoptionNotifications();
  assert.equal(probe.list().length, before.length + 2);
  assert.equal(s.reconcileAdoptionNotifications('没有参与#1234'), 0);
});

test('a failed historical notification rolls back every earlier backfill write and can be retried', () => {
  const db = new DatabaseSync(':memory:');
  const probe = notificationProbe(db);
  const s = new DiscussionStore(db, { onNotify: event => probe.create(event) });
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '参与回复' }).comments[0];
  db.prepare("UPDATE discussion_topics SET status = 'accepted', revision = 2 WHERE id = ?").run(topic.id);
  db.prepare('UPDATE discussion_comments SET accepted_at = ?, revision = 2 WHERE id = ?').run('2026-10-10T00:00:00.000Z', comment.id);
  db.exec('DELETE FROM adoption_notifications');
  const before = s.get(topic.id);
  probe.failAfter = 2;
  assert.throws(() => s.reconcileAdoptionNotifications(), /历史通知写入失败/);
  assert.equal(probe.list().length, 0);
  assert.deepEqual(s.get(topic.id), before);
  probe.failAfter = 0;
  s.reconcileAdoptionNotifications();
  assert.equal(probe.list().length, 3);
});

test('real notification storage preserves live milestone identities and lets newly invited participants collect historical adoption notices', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT UNIQUE, redeemed_invite_id TEXT)`);
  const author = { ...alice, name: '爱丽丝#1001' };
  const participant = { ...bob, name: '鲍勃#1002' };
  const later = { ...mallory, name: 'Cafe\u0301#1003' };
  const insert = db.prepare('INSERT INTO accounts VALUES (?, ?, ?)');
  insert.run('author', author.name, 'invite-author');
  insert.run('participant', participant.name, 'invite-participant');
  insert.run('later', 'Café#1003', null);
  const notifications = new NotificationStore(db);
  const s = new DiscussionStore(db, { onNotify: event => notifications.create(event) });
  const topic = s.create(author, topicPayload());
  const parent = s.addComment(topic.id, participant, { body: '已登录的参与者' }).comments[0];
  const reply = s.addComment(topic.id, later, { body: '未绑定邀请码的参与者', parentId: parent.id }).comments.find(item => item.body === '未绑定邀请码的参与者');
  db.exec('DELETE FROM account_notifications');
  s.adoptComment(topic.id, reply.id, author, { revision: 1 });
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `storage-vote-${i}`, name: `支持者${i}`, role: 'player' }, true, '支持这个议题，能使玩法更有趣');
  s.adopt(topic.id, developer, { revision: 1 });
  const before = db.prepare('SELECT * FROM account_notifications ORDER BY id').all();
  assert.equal(before.length, 2);
  notifications.markRead('author', { all: true });
  db.prepare("UPDATE discussion_topics SET status = 'applied', revision = revision + 3 WHERE id = ?").run(topic.id);
  s.reconcileAdoptionNotifications();
  assert.deepEqual(db.prepare('SELECT id FROM account_notifications ORDER BY id').all().map(row => row.id), before.map(row => row.id));
  assert.equal(notifications.summary('author').unreadCount, 0, '已经读过的实时通知不变为新未读通知');
  db.prepare('UPDATE accounts SET redeemed_invite_id = ? WHERE id = ?').run('invite-later', 'later');
  s.reconcileAdoptionNotifications(later.name);
  const added = notifications.list('later').items;
  assert.equal(added.length, 2);
  assert.ok(added.every(event => event.kind === 'system' && event.url === `/discussions?topic=${topic.id}#comment-${reply.id}`));
  s.reconcileAdoptionNotifications();
  assert.equal(notifications.list('later').items.length, 2);
  db.close();
});

test('failed notification persistence rolls back the comment, parent update and partial notification writes', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE notify_probe (name TEXT)');
  const s = new DiscussionStore(db, { onNotify: event => {
    db.prepare('INSERT INTO notify_probe (name) VALUES (?)').run(event.recipientName);
    throw new Error('通知写入失败');
  } });
  const topic = s.create(alice, topicPayload());
  assert.throws(() => s.addComment(topic.id, bob, { body: '未保存的留言' }), /通知写入失败/);
  assert.equal(s.get(topic.id).commentCount, 0);
  assert.equal(s.get(topic.id).updatedAt, topic.updatedAt);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notify_probe').get().n, 0);
});

test('moderation requires a server-granted capability and a nonempty bounded deletion reason', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, alice, { body: '待处理留言' }).comments[0];
  for (const actor of [bob, { ...bob, role: 'developer' }, { ...bob, inviteTier: 'management' }, { ...bob, canModerateDiscussions: 'true' }]) {
    assert.equal(s.get(topic.id, actor).canModerate, false);
    assert.equal(s.get(topic.id, actor).comments[0].canModerate, false);
    throws(() => s.delete(topic.id, actor, { revision: 1, canModerateDiscussions: true, reason: '伪造管理删除' }), 403);
    throws(() => s.deleteComment(topic.id, comment.id, actor, { revision: 1, reason: '伪造管理删除' }), 403);
  }
  const manager = { ...bob, canModerateDiscussions: true };
  assert.equal(s.list({}, manager).items[0].canModerate, true);
  assert.equal(s.get(topic.id, manager).comments[0].canModerate, true);
  for (const reason of [undefined, '', ' \n ', 123, '字'.repeat(1001), '隐藏\u0000字符']) {
    throws(() => s.delete(topic.id, manager, { revision: 1, reason }), 400);
    throws(() => s.deleteComment(topic.id, comment.id, manager, { revision: 1, reason }), 400);
  }
  throws(() => s.delete(topic.id, { ...alice, canModerateDiscussions: true }, { revision: 1 }), 400);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
});

test('moderators can remove applied topics and all replies while retaining audit and fixed reward snapshots', () => {
  const events = [];
  const db = new DatabaseSync(':memory:');
  const s = new DiscussionStore(db, { onNotify: event => events.push(event) });
  const topic = s.create(alice, topicPayload());
  const parent = s.addComment(topic.id, bob, { body: '原始留言正文' }).comments[0];
  s.addComment(topic.id, bob, { body: '同一作者回复', parentId: parent.id });
  s.addComment(topic.id, mallory, { body: '第三人回复', parentId: parent.id });
  s.adoptComment(topic.id, parent.id, alice, { revision: 1 });
  db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topic.id);
  events.length = 0;
  const manager = { ...bob, canModerateDiscussions: true };
  assert.deepEqual(s.delete(topic.id, manager, { revision: 1, reason: ' 含不当内容，移除处理 ' }), { id: topic.id, deleted: true });
  throws(() => s.get(topic.id), 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_comments').get().n, 0);
  const logs = db.prepare('SELECT * FROM discussion_moderation_logs ORDER BY object_type DESC').all();
  assert.equal(logs.length, 4);
  assert.equal(new Set(logs.map(row => row.action_id)).size, 1);
  assert.ok(logs.every(row => row.actor_name === bob.name && row.original_title === topic.title && row.reason === '含不当内容，移除处理' && row.created_at));
  assert.equal(logs[0].object_type, 'topic');
  assert.equal(logs[0].original_body, topic.body);
  assert.equal(logs[0].original_author, alice.name);
  assert.equal(logs.find(row => row.object_id === parent.id).original_body, '原始留言正文');
  assert.deepEqual(events.map(event => event.recipientName).sort(), [alice.name, mallory.name].sort());
  assert.ok(events.every(event => event.kind === 'moderation' && event.body.includes('含不当内容，移除处理') && event.url === '/discussions'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 1);
  new DiscussionStore(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 4, 'audit records survive restart and deleted-topic foreign keys');
});

test('moderated comment deletion cascades accepted replies and preserves other comments', () => {
  const events = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
  const topic = s.create(alice, topicPayload());
  const parent = s.addComment(topic.id, bob, { body: '删除这一串' }).comments[0];
  const reply = s.addComment(topic.id, mallory, { body: '回复', parentId: parent.id }).comments.find(comment => comment.parentId);
  const other = s.addComment(topic.id, alice, { body: '保留这一条' }).comments.find(comment => comment.body === '保留这一条');
  s.adoptComment(topic.id, reply.id, alice, { revision: 1 });
  s.db.prepare("UPDATE discussion_topics SET status = 'accepted' WHERE id = ?").run(topic.id);
  events.length = 0;
  const manager = { ...developer, canModerateDiscussions: true };
  throws(() => s.deleteComment(topic.id, parent.id, manager, { revision: 99, reason: '管理员理由' }), 409);
  assert.equal(events.length, 0);
  const result = s.deleteComment(topic.id, parent.id, manager, { revision: 1, reason: '管理员理由' });
  assert.deepEqual(result.comments.map(comment => comment.id), [other.id]);
  assert.equal(result.status, 'accepted');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 2);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 1);
  assert.deepEqual(events.map(event => event.recipientName).sort(), [bob.name, mallory.name].sort());
  assert.ok(events.every(event => event.url === `/discussions?topic=${topic.id}`));
});

test('failed moderation notifications atomically restore deleted content, audit logs and partial notification writes', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE notify_probe (name TEXT)');
  let failing = false;
  const s = new DiscussionStore(db, { onNotify: event => {
    if (!failing) return;
    db.prepare('INSERT INTO notify_probe (name) VALUES (?)').run(event.recipientName);
    throw new Error('通知写入失败');
  } });
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '不能丢失的留言' }).comments[0];
  const before = s.get(topic.id);
  failing = true;
  const manager = { ...developer, canModerateDiscussions: true };
  assert.throws(() => s.deleteComment(topic.id, comment.id, manager, { revision: 1, reason: '管理员理由' }), /通知写入失败/);
  assert.deepEqual(s.get(topic.id), before);
  assert.throws(() => s.delete(topic.id, manager, { revision: 1, reason: '管理员理由' }), /通知写入失败/);
  assert.deepEqual(s.get(topic.id), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notify_probe').get().n, 0);
});

test('only the server-granted developer capability may adopt or withdraw topics, independently of role or author', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  for (let index = 0; index < 5; index++) s.setVote(topic.id, { token: `permission-${index}`, name: `支持者${index}`, role: 'player' }, true, '这个提议会让比赛更加公平有趣');
  for (const actor of [alice, bob, mallory, { ...bob, role: 'developer' }, { ...alice, inviteTier: 'management' }]) {
    assert.equal(s.get(topic.id, actor).canAdopt, false);
    assert.equal(s.list({}, actor).items[0].canAdopt, false);
    throws(() => s.adopt(topic.id, actor, { revision: topic.revision, canAdoptTopics: true, role: 'developer' }), 403);
  }
  assert.equal(s.get(topic.id, developer).canAdopt, true);
  assert.equal(s.get(topic.id, developer).canWithdrawAdoption, false);
  const adopted = s.adopt(topic.id, developer, { revision: topic.revision });
  assert.equal(adopted.canAdopt, false);
  assert.equal(adopted.canWithdrawAdoption, true);
  for (const actor of [alice, bob, mallory]) {
    assert.equal(s.get(topic.id, actor).canWithdrawAdoption, false);
    throws(() => s.adopt(topic.id, actor, { revision: adopted.revision }), 403);
    throws(() => s.withdrawAdoption(topic.id, actor, { revision: adopted.revision, canAdoptTopics: true }), 403);
  }
  assert.equal(s.withdrawAdoption(topic.id, developer, { revision: adopted.revision }).status, 'pending');
});

test('first topic adoption snapshots author and current supporters and never adds later supporters', () => {
  const batches = [];
  const db = new DatabaseSync(':memory:');
  const s = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
  const topic = s.create(alice, topicPayload());
  const voters = Array.from({ length: 6 }, (_, index) => ({ token: `reward-${index}`, name: `支持者${index}#1234`, role: 'player' }));
  for (const voter of voters) s.setVote(topic.id, voter, true, '支持这个方案，因为它让比赛更加公平');
  s.setVote(topic.id, voters[5], false);
  throws(() => s.adopt(topic.id, developer, { revision: 999 }), 409);
  assert.equal(batches.length, 0);
  const adopted = s.adopt(topic.id, developer, { revision: topic.revision });
  assert.deepEqual(batches[0].map(event => [event.kind, event.name]), [
    ['topic_author', alice.name], ...voters.slice(0, 5).map(voter => ['topic_support', voter.name]),
  ]);
  assert.ok(batches[0].every(event => event.sourceId === topic.id && event.topicId === topic.id && event.title === topic.title));
  s.adopt(topic.id, developer, { revision: adopted.revision });
  assert.equal(batches.length, 1);
  const laterSupport = s.setVote(topic.id, voters[5], true, '采纳后继续支持，因为玩法更加公平');
  assert.equal(laterSupport.status, 'accepted');
  assert.equal(laterSupport.voteCount, 6);
  assert.equal(batches.length, 1, 'post-adoption support does not issue rewards');
  s.setVote(topic.id, voters[5], false);
  const pending = s.withdrawAdoption(topic.id, developer, { revision: adopted.revision });
  s.setVote(topic.id, voters[5], true, '现在支持这项调整，因为玩法更加公平');
  s.adopt(topic.id, developer, { revision: pending.revision });
  assert.equal(batches.length, 1, 'reaccepting cannot add recipients or issue another reward event');
  const restarted = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
  restarted.reconcileQuotaRewards();
  assert.deepEqual(batches[1], batches[0], 'startup replays only the fixed initial snapshot');
  db.close();
});

test('legacy accepted support changes preserve original recipients before reward reconciliation', () => {
  for (const change of ['support', 'withdraw']) {
    const db = new DatabaseSync(':memory:');
    const batches = [];
    const s = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
    const topic = s.create(alice, topicPayload());
    s.setVote(topic.id, bob, true, '这个提议让比赛更有趣且更加公平');
    db.prepare("UPDATE discussion_topics SET status = 'accepted' WHERE id = ?").run(topic.id);
    if (change === 'support') s.setVote(topic.id, mallory, true, '采纳后支持，因为这个玩法更有趣');
    else s.setVote(topic.id, bob, false);
    assert.equal(batches.length, 0, 'support changes never grant adoption rewards');
    s.reconcileQuotaRewards();
    assert.deepEqual(batches[0].map(event => [event.kind, event.name]), [
      ['topic_author', alice.name], ['topic_support', bob.name],
    ]);
    s.reconcileQuotaRewards();
    assert.deepEqual(batches[1], batches[0]);
    db.close();
  }
});

test('historical accepted and applied topics backfill fixed reward snapshots but pending topics do not', () => {
  const db = new DatabaseSync(':memory:');
  const old = new DiscussionStore(db);
  const topics = ['accepted', 'applied', 'pending'].map(statusValue => {
    const topic = old.create(alice, topicPayload({ title: statusValue }));
    old.setVote(topic.id, bob, true, '我支持这个提议，能增加比赛趣味');
    db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(statusValue, topic.id);
    return topic;
  });
  const batches = [];
  const s = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
  assert.equal(s.reconcileQuotaRewards(), 4);
  assert.deepEqual(new Set(batches[0].map(event => event.topicId)), new Set(topics.slice(0, 2).map(topic => topic.id)));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM discussion_adoption_reward_snapshots').get().count, 2);
  db.prepare('DELETE FROM discussion_votes').run();
  s.reconcileQuotaRewards();
  assert.deepEqual(batches[1], batches[0], 'backfilled supporters remain stable after later data changes');
  db.close();
});

test('only topic owners can adopt comments including replies, recording the comment author rather than voters', () => {
  const batches = [];
  const db = new DatabaseSync(':memory:');
  const s = new DiscussionStore(db, { onAdopt: events => batches.push(events) });
  const topic = s.create(alice, topicPayload());
  const parent = s.addComment(topic.id, bob, { body: '第一条意见' }).comments[0];
  const reply = s.addComment(topic.id, mallory, { body: '回复补充细节', parentId: parent.id }).comments.find(item => item.parentId);
  assert.equal(s.get(topic.id, alice).comments.find(item => item.id === reply.id).canAdopt, true);
  assert.equal(s.get(topic.id, mallory).comments.find(item => item.id === reply.id).canAdopt, false);
  s.setCommentVote(topic.id, reply.id, alice, 'up');
  s.setCommentVote(topic.id, reply.id, bob, 'up');
  s.setCommentVote(topic.id, reply.id, bob, 'down');
  s.setCommentVote(topic.id, reply.id, mallory, 'up');
  s.setCommentVote(topic.id, reply.id, mallory, null);
  throws(() => s.adoptComment(topic.id, reply.id, mallory, { revision: reply.revision }), 403);
  throws(() => s.adoptComment(topic.id, reply.id, { token: 'forged', name: alice.name }, { revision: reply.revision }), 403);
  throws(() => s.adoptComment(topic.id, reply.id, alice, { revision: 999 }), 409);
  throws(() => s.adoptComment(topic.id, reply.id, alice, {}), 400);
  throws(() => s.adoptComment(topic.id, 'missing', alice, { revision: 1 }), 404);
  const owner = { ...alice, token: 'new-session', allowNameOwnership: true };
  const accepted = s.adoptComment(topic.id, reply.id, owner, { revision: reply.revision }).comments.find(item => item.id === reply.id);
  assert.ok(accepted.acceptedAt);
  assert.equal(accepted.revision, 2);
  assert.equal(accepted.canAdopt, false);
  assert.equal(accepted.canEdit, false);
  assert.deepEqual(batches[0], [{ kind: 'comment_author', sourceId: reply.id, topicId: topic.id, title: topic.title, name: mallory.name }]);
  s.adoptComment(topic.id, reply.id, owner, { revision: accepted.revision });
  assert.equal(batches.length, 1);
  const votedAfterAdoption = s.setCommentVote(topic.id, reply.id, bob, 'up').comments.find(item => item.id === reply.id);
  assert.equal(votedAfterAdoption.upVoteCount, 2);
  assert.equal(votedAfterAdoption.downVoteCount, 0);
  throws(() => s.updateComment(topic.id, reply.id, mallory, { body: '修改', revision: accepted.revision }), 409);
  throws(() => s.deleteComment(topic.id, reply.id, mallory, { revision: accepted.revision }), 409);
  throws(() => s.deleteComment(topic.id, parent.id, bob, { revision: parent.revision }), 409);
  throws(() => s.delete(topic.id, alice, { revision: topic.revision }), 409);
  const restarted = new DiscussionStore(db);
  assert.equal(restarted.get(topic.id, owner).comments.find(item => item.id === reply.id).acceptedAt, accepted.acceptedAt);
  db.close();
});

test('topic and comment adoption roll back their milestone and reward snapshot when reward writes fail', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE reward_probe (name TEXT)');
  const s = new DiscussionStore(db, { onAdopt: () => { db.prepare('INSERT INTO reward_probe (name) VALUES (?)').run('partial-reward'); throw new Error('奖励写入失败'); } });
  const topic = s.create(alice, topicPayload());
  for (let index = 0; index < 5; index++) s.setVote(topic.id, { token: `rollback-${index}`, name: `支持者${index}`, role: 'player' }, true, '这个提议会让比赛更加公平有趣');
  const comment = s.addComment(topic.id, bob, { body: '意见' }).comments[0];
  assert.throws(() => s.adopt(topic.id, developer, { revision: topic.revision }), /奖励写入失败/);
  assert.equal(s.get(topic.id).status, 'pending');
  assert.equal(s.get(topic.id).timeline.acceptedAt, null);
  assert.throws(() => s.adoptComment(topic.id, comment.id, alice, { revision: comment.revision }), /奖励写入失败/);
  assert.equal(s.get(topic.id).comments[0].acceptedAt, null);
  assert.equal(s.get(topic.id).comments[0].revision, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM discussion_adoption_reward_snapshots').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM reward_probe').get().count, 0, 'partial callback writes roll back in the same SQLite transaction');
  db.close();
});

test('pending comments cannot be adopted once their topic is accepted', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '意见' }).comments[0];
  s.db.prepare("UPDATE discussion_topics SET status = 'accepted' WHERE id = ?").run(topic.id);
  assert.equal(s.get(topic.id, alice).comments[0].canAdopt, false);
  throws(() => s.adoptComment(topic.id, comment.id, alice, { revision: comment.revision }), 409);
});

test('only topic owners withdraw comment adoption, checking revisions and keeping rewards on subsequent adoption', () => {
  const events = [];
  const rewards = [];
  const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event), onAdopt: batch => rewards.push(batch) });
  const topic = s.create(alice, topicPayload());
  const parent = s.addComment(topic.id, bob, { body: '原留言' }).comments[0];
  const reply = s.addComment(topic.id, mallory, { body: '采纳这条回复', parentId: parent.id }).comments.find(item => item.parentId);
  const accepted = s.adoptComment(topic.id, reply.id, alice, { revision: 1 }).comments.find(item => item.id === reply.id);
  assert.equal(accepted.canWithdrawAdoption, true);
  for (const other of [bob, mallory, developer, { ...alice, token: 'forged' }]) {
    assert.equal(s.get(topic.id, other).comments.find(item => item.id === reply.id).canWithdrawAdoption, false);
    throws(() => s.withdrawCommentAdoption(topic.id, reply.id, other, { revision: 2 }), 403);
  }
  throws(() => s.withdrawCommentAdoption(topic.id, reply.id, null, { revision: 2 }), 403);
  for (const options of [{}, { revision: 0 }, { revision: 1.5 }, { revision: '2' }, []]) throws(() => s.withdrawCommentAdoption(topic.id, reply.id, alice, options), 400);
  throws(() => s.withdrawCommentAdoption(topic.id, reply.id, alice, { revision: 1 }), 409);
  throws(() => s.withdrawCommentAdoption('missing', reply.id, alice, { revision: 2 }), 404);
  throws(() => s.withdrawCommentAdoption(topic.id, 'missing', alice, { revision: 2 }), 404);
  const unrelated = s.create(alice, topicPayload({ title: '另一个议题' }));
  throws(() => s.withdrawCommentAdoption(unrelated.id, reply.id, alice, { revision: 2 }), 404);
  events.length = 0;
  const owner = { ...alice, token: 'new-session', allowNameOwnership: true };
  const withdrawn = s.withdrawCommentAdoption(topic.id, reply.id, owner, { revision: 2 }).comments.find(item => item.id === reply.id);
  assert.equal(withdrawn.acceptedAt, null);
  assert.equal(withdrawn.revision, 3);
  assert.equal(withdrawn.canWithdrawAdoption, false);
  assert.equal(withdrawn.canAdopt, true);
  assert.equal(s.get(topic.id, mallory).comments.find(item => item.id === reply.id).canEdit, true);
  assert.ok(withdrawn.updatedAt > accepted.updatedAt);
  assert.deepEqual(events.map(event => [event.kind, event.recipientName, event.title, event.url, event.eventKey]), [
    ['system', mallory.name, '留言采纳已撤回', `/discussions?topic=${topic.id}#comment-${reply.id}`, `comment:${reply.id}:withdrawn:3:${mallory.name}`],
  ]);
  s.withdrawCommentAdoption(topic.id, reply.id, owner, { revision: 2 });
  assert.equal(events.length, 1, '重复撤回请求幂等，不重复通知');
  assert.equal(rewards.length, 2, '撤回通知奖励控制器重新核对有效留言');
  const readopted = s.adoptComment(topic.id, reply.id, owner, { revision: 3 }).comments.find(item => item.id === reply.id);
  assert.ok(readopted.acceptedAt);
  assert.equal(readopted.revision, 4);
  assert.equal(events[1].eventKey, `comment:${reply.id}:adopted:4:${mallory.name}`);
  assert.equal(rewards.length, 3, '重新采纳回放原始快照，由奖励账本幂等恢复');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 1);
});

test('comment adoption can be withdrawn on frozen topics and its author may still support or oppose the accepted comment', () => {
  for (const status of ['pending', 'accepted', 'applied']) {
    const events = [];
    const s = new DiscussionStore(new DatabaseSync(':memory:'), { onNotify: event => events.push(event) });
    const topic = s.create(alice, topicPayload());
    const comment = s.addComment(topic.id, alice, { body: '自己的方案' }).comments[0];
    s.adoptComment(topic.id, comment.id, alice, { revision: 1 });
    s.db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(status, topic.id);
    assert.equal(s.get(topic.id, alice).comments[0].canWithdrawAdoption, true);
    assert.equal(s.setCommentVote(topic.id, comment.id, alice, 'up').comments[0].upVoteCount, 1);
    assert.equal(s.setCommentVote(topic.id, comment.id, alice, 'down').comments[0].downVoteCount, 1);
    assert.equal(s.setCommentVote(topic.id, comment.id, alice, null).comments[0].voteScore, 0);
    events.length = 0;
    const withdrawn = s.withdrawCommentAdoption(topic.id, comment.id, alice, { revision: 2 });
    assert.equal(withdrawn.status, status);
    assert.equal(withdrawn.comments[0].acceptedAt, null);
    assert.equal(withdrawn.comments[0].canAdopt, status === 'pending');
    assert.equal(withdrawn.comments[0].canWithdrawAdoption, false);
    assert.equal(events.length, 1, '撤回本人留言的采纳也收到系统通知');
    assert.equal(events[0].recipientName, alice.name);
    assert.equal(events[0].kind, 'system');
    assert.equal(events[0].title, '留言采纳已撤回');
    if (status !== 'pending') throws(() => s.adoptComment(topic.id, comment.id, alice, { revision: 3 }), 409);
  }
});

test('failed withdrawal notification atomically restores comment adoption and the topic update', () => {
  const db = new DatabaseSync(':memory:');
  const probe = notificationProbe(db);
  const s = new DiscussionStore(db, { onNotify: event => probe.create(event) });
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '仍被采纳的方案' }).comments[0];
  s.adoptComment(topic.id, comment.id, alice, { revision: 1 });
  const before = s.get(topic.id);
  const beforeNotifications = probe.list();
  probe.failAfter = 1;
  assert.throws(() => s.withdrawCommentAdoption(topic.id, comment.id, alice, { revision: 2 }), /历史通知写入失败/);
  assert.deepEqual(s.get(topic.id), before);
  assert.deepEqual(probe.list(), beforeNotifications);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_adoption_reward_snapshots').get().n, 1);
  probe.failAfter = 0;
  assert.equal(s.withdrawCommentAdoption(topic.id, comment.id, alice, { revision: 2 }).comments[0].acceptedAt, null);
});

test('withdrawn comments are excluded from historical adoption backfill and later live adoption still sends a new milestone', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT UNIQUE, redeemed_invite_id TEXT)`);
  const author = { ...alice, name: '爱丽丝#1001' };
  const commenter = { ...bob, name: '鲍勃#1002' };
  db.prepare('INSERT INTO accounts VALUES (?, ?, ?)').run('author', author.name, 'invite-author');
  db.prepare('INSERT INTO accounts VALUES (?, ?, ?)').run('commenter', commenter.name, 'invite-commenter');
  const notifications = new NotificationStore(db);
  const rewards = [];
  const s = new DiscussionStore(db, { onNotify: event => notifications.create(event), onAdopt: events => rewards.push(events) });
  const topic = s.create(author, topicPayload());
  const comment = s.addComment(topic.id, commenter, { body: '反复完善的建议' }).comments[0];
  s.adoptComment(topic.id, comment.id, author, { revision: 1 });
  s.withdrawCommentAdoption(topic.id, comment.id, author, { revision: 2 });
  assert.equal(notifications.list('commenter').items.length, 2);
  db.prepare('DELETE FROM account_notifications WHERE account_id = ?').run('commenter');
  s.reconcileAdoptionNotifications();
  assert.equal(notifications.list('commenter').items.length, 0, '当前已撤回的评论不补发采纳');
  s.adoptComment(topic.id, comment.id, author, { revision: 3 });
  assert.equal(notifications.list('commenter').items.length, 1);
  s.withdrawCommentAdoption(topic.id, comment.id, author, { revision: 4 });
  s.adoptComment(topic.id, comment.id, author, { revision: 5 });
  const milestones = notifications.list('commenter').items;
  assert.equal(milestones.length, 3);
  assert.equal(milestones.filter(event => event.title === '留言已被采纳').length, 2, '已有前缀不阻挡后来真实采纳');
  s.reconcileAdoptionNotifications();
  assert.equal(notifications.list('commenter').items.length, 3);
  assert.equal(rewards.length, 5);
  assert.deepEqual(rewards.filter(events => events.length === 0), [[], []]);
});

test('creates a new-animal discussion and never exposes its token', () => {
  const s = store();
  const result = s.create(alice, topicPayload({ skillName: '高瞻远瞩' }));
  assert.equal(result.kind, 'new');
  assert.equal(result.animalId, null);
  assert.deepEqual(result.author, { name: alice.name, role: alice.role });
  assert.equal(result.canEdit, true);
  assert.equal(result.revision, 1);
  assert.equal(result.status, 'pending');
  assert.equal(result.commentCount, 0);
  assert.equal(JSON.stringify(result).includes(alice.token), false);
});

test('migrates legacy discussion tables and places existing topics in pending', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE discussion_topics (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('new', 'change')),
    title TEXT NOT NULL,
    animal_id INTEGER,
    animal_name TEXT,
    skill_name TEXT,
    body TEXT NOT NULL,
    author_token TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_role TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    edited_at TEXT
  )`);
  const s = new DiscussionStore(db);
  assert.ok(db.prepare('PRAGMA table_info(discussion_topics)').all().some(column => column.name === 'status'));
  const created = s.create(alice, topicPayload({ title: '迁移后的新议题' }));
  assert.equal(created.status, 'pending');
  assert.equal(s.list({ status: 'pending' }).total, 1);
});

for (const votes of [0, 4, 5]) test(`developer adopts pending topics with ${votes} votes and exposes status categories`, () => {
  const s = store();
  const topic = s.create(alice, topicPayload({ title: '等待采纳' }));
  for (let i = 0; i < votes; i++) s.setVote(topic.id, { token: `voter-${i}`, name: `投票人${i}`, role: 'player' }, true, '这个提议会让比赛更有趣也更加公平');
  throws(() => s.adopt(topic.id, bob, { revision: topic.revision }), 403);
  throws(() => s.adopt(topic.id, developer, { revision: topic.revision + 1 }), 409);
  assert.equal(s.adopt(topic.id, developer, { revision: topic.revision }).status, 'accepted');
  const accepted = s.get(topic.id, mallory);
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.revision, 2);
  assert.equal(accepted.voteCount, votes);
  assert.equal(Boolean(accepted.timeline.supportReachedAt), votes >= 5, '采纳不应补造尚未达到的五人支持节点');
  assert.equal(s.list({ status: 'pending' }).total, 0);
  assert.equal(s.list({ status: 'accepted' }).total, 1);
  assert.equal(s.list({ status: 'applied' }).total, 0);
  assert.deepEqual(s.list({ status: 'accepted' }).statusCounts, { pending: 0, accepted: 1, applied: 0, expired: 0, voided: 0 });
  assert.equal(s.adopt(topic.id, developer, { revision: 2 }).revision, 2, '重复点击采纳保持幂等');
  throws(() => s.adopt(topic.id, null, { revision: 2 }), 403);
  throws(() => s.list({ status: 'archived' }), 400);
  s.db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topic.id);
  throws(() => s.adopt(topic.id, developer, { revision: 2 }), 409);
});

test('records the discussion timeline milestones without clearing reached nodes', () => {
  const s = store();
  const topic = s.create(alice, topicPayload({ title: '时间轴议题' }));
  assert.deepEqual(s.get(topic.id).timeline, {
    proposedAt: topic.createdAt, supportReachedAt: null, oppositionReachedAt: null, voidedAt: null, direction: 'up', acceptedAt: null, appliedAt: null,
  });
  for (let i = 0; i < 4; i++) {
    const current = s.setVote(topic.id, { token: `timeline-${i}`, name: `时间轴支持者${i}`, role: 'player' }, true, '这个提议能让比赛更有趣且更加公平');
    assert.equal(current.timeline.supportReachedAt, null);
  }
  const fifth = s.setVote(topic.id, { token: 'timeline-4', name: '时间轴支持者4', role: 'player' }, true, '这个提议能让比赛更有趣且更加公平');
  assert.ok(fifth.timeline.supportReachedAt);
  const accepted = s.adopt(topic.id, developer, { revision: topic.revision });
  assert.ok(accepted.timeline.acceptedAt);
  assert.equal(accepted.timeline.supportReachedAt, fifth.timeline.supportReachedAt);
  s.db.prepare("UPDATE discussion_topics SET status = 'applied', applied_at = ? WHERE id = ?").run('2099-01-01T00:00:00.000Z', topic.id);
  const applied = s.get(topic.id);
  assert.equal(applied.timeline.proposedAt, topic.createdAt);
  assert.equal(applied.timeline.appliedAt, '2099-01-01T00:00:00.000Z');
  assert.equal(applied.timeline.acceptedAt, accepted.timeline.acceptedAt);
});

test('withdraws adoption without losing votes or comments and protects applied topics', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `voter-${i}`, name: `投票人${i}`, role: 'player' }, true, '这个提议会让比赛更有趣也更加公平');
  s.addComment(topic.id, bob, { body: '继续完善。' });
  const accepted = s.adopt(topic.id, developer, { revision: topic.revision });
  throws(() => s.withdrawAdoption(topic.id, null, { revision: accepted.revision }), 403);
  throws(() => s.withdrawAdoption(topic.id, developer, { revision: topic.revision }), 409);
  const pending = s.withdrawAdoption(topic.id, developer, { revision: accepted.revision });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.revision, accepted.revision + 1);
  assert.equal(pending.voteCount, 5);
  assert.equal(pending.commentCount, 1);
  assert.equal(pending.boosts.length, 5);
  assert.equal(s.list({ status: 'accepted' }).total, 0);
  assert.equal(s.list({ status: 'pending' }).total, 1);
  assert.equal(s.withdrawAdoption(topic.id, developer, { revision: pending.revision }).revision, pending.revision);
  assert.equal(s.adopt(topic.id, developer, { revision: pending.revision }).status, 'accepted');
  s.db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topic.id);
  throws(() => s.withdrawAdoption(topic.id, developer, { revision: pending.revision + 1 }), 409);
  throws(() => s.withdrawAdoption('missing', developer, { revision: 1 }), 404);
  throws(() => s.withdrawAdoption(topic.id, developer, {}), 400);
});

test('accepted topics allow participation and own comment edits while applied topics stay closed', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const reason = '这个提议会让比赛更有趣也更加公平';
  for (let i = 0; i < 5; i++) s.setVote(topic.id, { token: `freeze-voter-${i}`, name: `冻结支持者${i}`, role: 'player' }, true, reason);
  const comment = s.addComment(topic.id, bob, { body: '采纳前的留言。' }).comments[0];
  const accepted = s.adopt(topic.id, developer, { revision: topic.revision });
  assert.equal(s.setVote(topic.id, mallory, true, reason).votedByMe, true);
  const afterAdoption = s.addComment(topic.id, mallory, { body: '采纳后留言。' });
  const added = afterAdoption.comments.find(item => item.author.name === mallory.name);
  assert.equal(added.canEdit, true);
  const reply = s.addComment(topic.id, mallory, { body: '采纳后回复。', parentId: comment.id }).comments.find(item => item.parentId);
  assert.equal(reply.parentId, comment.id);
  assert.equal(s.toggleCommentVote(topic.id, comment.id, mallory, 'up').votedDirection, 'up');
  assert.equal(s.updateComment(topic.id, comment.id, bob, { body: '修改', revision: comment.revision }).comments.find(item => item.id === comment.id).body, '修改');
  assert.ok(!s.deleteComment(topic.id, added.id, mallory, { revision: added.revision }).comments.some(item => item.id === added.id));
  throws(() => s.adoptComment(topic.id, reply.id, alice, { revision: reply.revision }), 409);
  s.db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topic.id);
  throws(() => s.setVote(topic.id, mallory, true, reason), 409);
  throws(() => s.addComment(topic.id, mallory, { body: '应用后留言。' }), 409);
  assert.equal(s.get(topic.id, bob).comments.find(item => item.id === comment.id).canEdit, false);
  throws(() => s.updateComment(topic.id, reply.id, mallory, { body: '修改', revision: reply.revision }), 409);
  throws(() => s.deleteComment(topic.id, reply.id, mallory, { revision: reply.revision }), 409);
  const down = s.setCommentVote(topic.id, comment.id, mallory, 'down');
  assert.equal(down.votedDirection, 'down');
  assert.equal(down.comments.find(item => item.id === comment.id).downVoteCount, 1);
  assert.equal(s.toggleCommentVote(topic.id, comment.id, mallory, 'down').votedDirection, null);
});

test('creates a change discussion with an authoritative animal id', () => {
  const s = store();
  const result = s.create(alice, topicPayload({ kind: 'change', animalId: 7, animalName: '狮子' }));
  assert.equal(result.kind, 'change');
  assert.equal(result.animalId, 7);
});

test('mechanism discussions use a five-character title, description and body without an animal relation', () => {
  const s = store();
  const payload = { kind: 'mechanism', title: '积分规则', animalName: '让比赛积分更清楚', body: '第一行\n第二行' };
  const created = s.create(alice, payload);
  assert.equal(created.kind, 'mechanism');
  assert.equal(created.animalId, null);
  assert.equal(created.skillName, null);
  assert.equal(created.animalName, payload.animalName);
  assert.equal(created.body, payload.body);
  const edited = s.update(created.id, alice, { ...payload, title: '抽签流程', skillName: '旧分类残留', revision: 1 });
  assert.equal(edited.title, '抽签流程');
  assert.equal(edited.skillName, null);
  throws(() => s.update(created.id, bob, { ...payload, revision: 2 }), 403);
  throws(() => s.update(created.id, alice, { ...payload, revision: 1 }), 409);
});

test('mechanism discussions enforce Unicode title length and single-line description limits', () => {
  const s = store();
  const payload = { kind: 'mechanism', title: '积分规则', animalName: '一句话介绍', body: '正文' };
  assert.equal(s.create(alice, { ...payload, title: '🦚新积分制' }).title, '🦚新积分制');
  assert.equal(s.create(alice, { ...payload, animalName: '字'.repeat(160), body: '字'.repeat(5000) }).animalName.length, 160);
  for (const overrides of [
    { title: '六个字的标题' }, { title: '' }, { title: '标题\n换行' },
    { animalId: 1 }, { animalName: '' }, { animalName: '字'.repeat(161) },
    { animalName: '介绍\n换行' }, { body: '' }, { body: '字'.repeat(5001) },
  ]) throws(() => s.create(alice, { ...payload, ...overrides }), 400);
  const existing = s.create(alice, payload);
  throws(() => s.update(existing.id, alice, { ...payload, title: '标题超过五字', revision: 1 }), 400);
});

test('mechanism discussions filter and search normally without increasing animal counts', () => {
  const s = store();
  s.create(alice, topicPayload());
  s.create(alice, topicPayload({ kind: 'change', animalId: 1 }));
  const mechanism = s.create(alice, { kind: 'mechanism', title: '积分规则', animalName: '基础名次积分的调整', body: '具体规则' });
  const filtered = s.list({ kind: 'mechanism' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].id, mechanism.id);
  assert.equal(filtered.animalCount, 2);
  assert.equal(filtered.animalFilters.some(filter => filter.kind === 'mechanism'), false);
  assert.equal(s.list({ query: '基础名次' }).items[0].id, mechanism.id);
  assert.equal(s.list({ animalId: 1, kind: 'mechanism' }).total, 0);
  assert.equal(s.list().statusCounts.pending, 3);
});

test('validates topic kind, animal relation, required fields, and text lengths', () => {
  const s = store();
  throws(() => s.create(alice, topicPayload({ kind: 'wat' })), 400);
  throws(() => s.create(alice, topicPayload({ kind: 'new', animalId: 1 })), 400);
  throws(() => s.create(alice, topicPayload({ kind: 'new', animalName: '' })), 400);
  throws(() => s.create(alice, topicPayload({ kind: 'change' })), 400);
  throws(() => s.create(alice, topicPayload({ kind: 'change', animalId: ANIMAL_ROLE_COUNT + 1 })), 400);
  throws(() => s.create(alice, topicPayload({ title: 'x'.repeat(81) })), 400);
  throws(() => s.create(alice, topicPayload({ animalName: 'x'.repeat(161) })), 400);
  assert.equal(s.create(alice, topicPayload({ animalName: 'x'.repeat(160) })).animalName.length, 160);
  throws(() => s.create(alice, topicPayload({ kind: 'change', animalId: 1, animalName: 'x'.repeat(25) })), 400);
  throws(() => s.create(alice, topicPayload({ body: 'x'.repeat(5001) })), 400);
  throws(() => s.create(alice, topicPayload({ body: 'bad\u0000text' })), 400);
  throws(() => s.create(alice, topicPayload({ title: '标题\n换行' })), 400);
});

test('requires an authenticated actor for mutations', () => {
  const s = store();
  throws(() => s.create(null, topicPayload()), 403);
  throws(() => s.addComment('none', {}, { body: 'x' }), 403);
});

test('gets a topic with comments and viewer-specific canEdit flags', () => {
  const s = store();
  const created = s.create(alice, topicPayload());
  s.addComment(created.id, bob, { body: '支持这个提案。' });
  const own = s.get(created.id, alice);
  const other = s.get(created.id, mallory);
  assert.equal(own.canEdit, true);
  assert.equal(other.canEdit, false);
  assert.equal(other.comments.length, 1);
  assert.equal(other.comments[0].canEdit, false);
  assert.equal(other.comments[0].author.name, bob.name);
  assert.equal(JSON.stringify(other).includes(bob.token), false);
});

test('returns 404 for missing topics and comments', () => {
  const s = store();
  throws(() => s.get('missing'), 404);
  throws(() => s.addComment('missing', alice, { body: 'x' }), 404);
  throws(() => s.updateComment('missing', 'missing', alice, { body: 'x', revision: 1 }), 404);
  throws(() => s.deleteComment('missing', 'missing', alice, { revision: 1 }), 404);
});

test('only the owner token can edit or delete a topic', () => {
  const s = store();
  const created = s.create(alice, topicPayload());
  throws(() => s.update(created.id, bob, { ...topicPayload(), revision: 1 }), 403);
  throws(() => s.delete(created.id, bob, { revision: 1 }), 403);
  const updated = s.update(created.id, alice, { ...topicPayload({ title: '改后的标题' }), revision: 1 });
  assert.equal(updated.title, '改后的标题');
});

test('ownership follows the session token even if a displayed name changes', () => {
  const s = store();
  const created = s.create(alice, topicPayload());
  const recovered = { ...alice, name: '爱丽丝的新名字' };
  assert.equal(s.get(created.id, recovered).canEdit, true);
  assert.equal(s.update(created.id, recovered, { ...topicPayload({ title: '改名后编辑' }), revision: 1 }).title, '改名后编辑');
  throws(() => s.update(created.id, { ...alice, token: 'token-alice-typo' }, { ...topicPayload(), revision: 2 }), 403);
});

test('the API may recover ownership for a remembered display identity', () => {
  const s = store();
  const created = s.create(alice, topicPayload());
  const recovered = { token: 'fresh-session', name: alice.name, role: alice.role, allowNameOwnership: true };
  assert.equal(s.get(created.id, recovered).canEdit, true);
  assert.equal(s.update(created.id, recovered, { ...topicPayload({ title: '记忆身份可编辑' }), revision: 1 }).title, '记忆身份可编辑');
});

test('authenticated BattleTag ownership also retains topics and comments across Unicode normalization', () => {
  const s = store();
  const original = { token: 'legacy-unicode', name: 'A\u030Angstro\u0308m#1234', role: 'player' };
  const current = { token: 'new-account-session', name: 'Ångström#1234', role: 'judge', allowNameOwnership: true };
  const topic = s.create(original, topicPayload());
  const comment = s.addComment(topic.id, original, { body: '原先的意见' }).comments[0];
  assert.equal(s.get(topic.id, current).canEdit, true);
  assert.equal(s.get(topic.id, current).comments[0].canEdit, true);
  assert.equal(s.update(topic.id, current, { ...topicPayload({ title: '登录后继续编辑' }), revision: 1 }).title, '登录后继续编辑');
  assert.equal(s.updateComment(topic.id, comment.id, current, { body: '登录后的意见', revision: 1 }).comments[0].body, '登录后的意见');
  assert.equal(s.get(topic.id, { ...current, token: 'another-account', name: '别人#1234' }).canEdit, false);
});

test('requires matching revisions and detects concurrent topic edits', () => {
  const s = store();
  const created = s.create(alice, topicPayload());
  const updated = s.update(created.id, alice, { ...topicPayload({ title: '第一次' }), revision: created.revision });
  assert.equal(updated.revision, 2);
  throws(() => s.update(created.id, alice, { ...topicPayload({ title: '过期' }), revision: 1 }), 409);
  throws(() => s.delete(created.id, alice, { revision: 1 }), 409);
  throws(() => s.update(created.id, alice, { ...topicPayload(), revision: 0 }), 400);
});

test('comments persist, edit atomically, and require owner and revision', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const detail = s.addComment(topic.id, bob, { body: '第一条' });
  const comment = detail.comments[0];
  throws(() => s.updateComment(topic.id, comment.id, alice, { body: '越权', revision: 1 }), 403);
  const edited = s.updateComment(topic.id, comment.id, bob, { body: '已修改', revision: 1 });
  assert.equal(edited.comments[0].body, '已修改');
  assert.equal(edited.comments[0].revision, 2);
  throws(() => s.updateComment(topic.id, comment.id, bob, { body: '冲突', revision: 1 }), 409);
  throws(() => s.deleteComment(topic.id, comment.id, bob, { revision: 1 }), 409);
});

test('a second store instance on the same database sees persisted topics', () => {
  const db = new DatabaseSync(':memory:');
  const first = new DiscussionStore(db);
  const created = first.create(alice, topicPayload({ title: '持久化主题' }));
  const second = new DiscussionStore(db);
  assert.equal(second.get(created.id).title, '持久化主题');
  assert.equal(second.list({}).total, 1);
});

test('deleting a comment updates count and deleting a topic cascades comments', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const detail = s.addComment(topic.id, bob, { body: '可删除' });
  const comment = detail.comments[0];
  const after = s.deleteComment(topic.id, comment.id, bob, { revision: 1 });
  assert.equal(after.commentCount, 0);
  const withComment = s.addComment(topic.id, bob, { body: '级联' });
  assert.equal(withComment.commentCount, 1);
  assert.deepEqual(s.delete(topic.id, alice, { revision: 1 }), { id: topic.id, deleted: true });
  throws(() => s.get(topic.id), 404);
  const raw = s.db.prepare('SELECT COUNT(*) AS n FROM discussion_comments WHERE topic_id = ?').get(topic.id);
  assert.equal(Number(raw.n), 0);
});

test('comment deletion rejects another author and stale revisions', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '保留' }).comments[0];
  throws(() => s.deleteComment(topic.id, comment.id, mallory, { revision: 1 }), 403);
  const changed = s.updateComment(topic.id, comment.id, bob, { body: '更新', revision: 1 });
  assert.equal(changed.commentCount, 1);
  throws(() => s.deleteComment(topic.id, comment.id, bob, { revision: 1 }), 409);
  assert.equal(s.get(topic.id).commentCount, 1);
});

test('topic edits keep existing comments and increment only the topic revision', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const withComment = s.addComment(topic.id, bob, { body: '已有评论' });
  const edited = s.update(topic.id, alice, { ...topicPayload({ title: '编辑主题' }), revision: topic.revision });
  assert.equal(edited.revision, 2);
  assert.equal(edited.commentCount, 1);
  assert.equal(edited.comments[0].revision, withComment.comments[0].revision);
});

test('list filters by kind, animal, and query and paginates by updated time', () => {
  const s = store();
  const first = s.create(alice, topicPayload({ title: '斑马技能', animalName: '斑马', kind: 'new' }));
  const second = s.create(bob, topicPayload({ title: '狮子改动', kind: 'change', animalId: 3, animalName: '狮子' }));
  s.addComment(first.id, bob, { body: '让它更快' });
  const page = s.list({ page: 1, limit: 1 });
  assert.equal(page.items.length, 1);
  assert.equal(page.total, 2);
  assert.ok(new Set([first.id, second.id]).has(page.items[0].id));
  assert.equal(page.items[0].comments, undefined, 'list does not load full comments');
  assert.equal(s.list({ kind: 'change' }).total, 1);
  assert.equal(s.list({ kind: 'new', query: '斑马' }).total, 1);
  assert.equal(s.list({ animalId: 3 }).total, 1);
  throws(() => s.list({ limit: 51 }), 400);
  throws(() => s.list({ page: 0 }), 400);
});

test('all discussions group accepted, pending and applied before sorting votes and paginating', () => {
  const s = store();
  const fixtures = [
    { status: 'applied', votes: 7 },
    { status: 'accepted', votes: 5 },
    { status: 'pending', votes: 0 },
    { status: 'applied', votes: 8 },
    { status: 'accepted', votes: 6 },
    { status: 'pending', votes: 2 },
  ].map(({ status, votes }, index) => {
    const topic = s.create(alice, topicPayload({ title: `排序议题${index}` }));
    for (let i = 0; i < votes; i++) s.setVote(topic.id, { ...bob, name: `排序支持者${i}` }, true, '这个提议会让比赛更有趣也更加公平');
    s.db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(status, topic.id);
    return { ...topic, status, votes };
  });
  const expected = [fixtures[4], fixtures[1], fixtures[5], fixtures[2], fixtures[3], fixtures[0]].map(topic => topic.id);
  assert.deepEqual(s.list().items.map(topic => topic.id), expected);
  assert.deepEqual(s.list({ page: 1, limit: 3 }).items.map(topic => topic.id), expected.slice(0, 3));
  assert.deepEqual(s.list({ page: 2, limit: 3 }).items.map(topic => topic.id), expected.slice(3));
  assert.deepEqual(s.list({ status: 'accepted' }).items.map(topic => topic.id), [fixtures[4].id, fixtures[1].id]);
  assert.deepEqual(s.list({ query: '排序议题', kind: 'new' }).items.map(topic => topic.id), expected);
});

test('pagination reports page counts and empty pages without loading comments', () => {
  const s = store();
  s.create(alice, topicPayload({ title: '一' }));
  s.create(alice, topicPayload({ title: '二' }));
  s.create(alice, topicPayload({ title: '三' }));
  const page = s.list({ page: 2, limit: 2 });
  assert.equal(page.total, 3);
  assert.equal(page.pageCount, 2);
  assert.equal(page.items.length, 1);
  assert.equal(s.list({ page: 9, limit: 2 }).items.length, 0);
});

test('comment limits protect detail queries', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  for (let i = 0; i < 201; i++) s.addComment(topic.id, bob, { body: `评论 ${i}` });
  const detail = s.get(topic.id);
  assert.equal(detail.comments.length, 200);
  assert.equal(detail.commentsTruncated, true);
  assert.equal(detail.commentLimit, 200);
  assert.equal(detail.commentCount, 201);
});

test('comment text limit and public author metadata are enforced', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  throws(() => s.addComment(topic.id, bob, { body: 'x'.repeat(2001) }), 400);
  const detail = s.addComment(topic.id, bob, { body: '  plain text  ' });
  assert.equal(detail.comments[0].body, 'plain text');
  assert.deepEqual(detail.comments[0].author, { name: bob.name, role: bob.role });
});

test('plain text bodies may contain normal line breaks but reject hidden controls', () => {
  const s = store();
  const topic = s.create(alice, topicPayload({ body: '第一行\n第二行\t缩进' }));
  assert.equal(s.get(topic.id).body, '第一行\n第二行\t缩进');
  throws(() => s.addComment(topic.id, bob, { body: '不可见\u000b字符' }), 400);
});

test('votes toggle once per display identity and expose only aggregate state', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  assert.equal(topic.voteCount, 0);
  assert.equal(topic.votedByMe, false);
  const voted = s.toggleVote(topic.id, alice, '这个提议会让比赛更有趣也更加公平');
  assert.equal(voted.voted, true);
  assert.equal(voted.votedByMe, true);
  assert.equal(voted.voteCount, 0, 'the author vote is recorded without adding support');
  const seenByBob = s.get(topic.id, bob);
  assert.equal(seenByBob.voteCount, 0);
  assert.equal(seenByBob.votedByMe, false);
  const removed = s.toggleVote(topic.id, alice, '这个提议会让比赛更有趣也更加公平');
  assert.equal(removed.voted, false);
  assert.equal(removed.voteCount, 0);
  assert.equal(JSON.stringify(removed).includes(alice.token), false);
});

test('different display identities have separate votes that cascade with topic deletion', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  s.toggleVote(topic.id, { ...alice, name: '改名身份' }, '这个提议会让比赛更有趣也更加公平');
  s.toggleVote(topic.id, bob, '这个提议会让比赛更有趣也更加公平');
  assert.equal(s.get(topic.id).voteCount, 2);
  s.delete(topic.id, alice, { revision: 1 });
  assert.equal(Number(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_votes WHERE topic_id = ?').get(topic.id).n), 0);
});

test('voting requires login and returns 404 for missing topics', () => {
  const s = store();
  throws(() => s.toggleVote('missing', alice, '这个提议会让比赛更有趣也更加公平'), 404);
  throws(() => s.toggleVote('missing', null, '这个提议会让比赛更有趣也更加公平'), 403);
});

test('topic voting recovers across sessions and roles using trimmed NFC names', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const first = { token: 'original-session', name: '  A\u030Angstro\u0308m#1  ', role: 'player' };
  const recovered = { token: 'another-session', name: 'Ångström#1', role: 'judge' };
  const other = { ...recovered, name: '另一位玩家' };
  s.setVote(topic.id, first, true, '这个提议会让比赛更有趣也更加公平');
  assert.equal(s.get(topic.id, recovered).votedByMe, true);
  assert.equal(s.list({}, recovered).items[0].votedByMe, true);
  assert.equal(s.get(topic.id, other).votedByMe, false);
  assert.equal(s.setVote(topic.id, recovered, true, '这个提议会让比赛更有趣也更加公平').voteCount, 1);
  assert.equal(s.setVote(topic.id, other, true, '这个提议会让比赛更有趣也更加公平').voteCount, 2, 'different names remain separate even with the same token');
  assert.equal(s.setVote(topic.id, recovered, false).voteCount, 1);
  assert.equal(s.get(topic.id, first).votedByMe, false);
  assert.deepEqual({ ...s.db.prepare('SELECT voter_identity, voter_name FROM discussion_votes').get() }, {
    voter_identity: other.name, voter_name: other.name,
  });
});

test('explicit topic votes are idempotent and never count repeated requests twice', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const first = s.setVote(topic.id, alice, true, '这个提议会让比赛更有趣也更加公平');
  const repeated = s.setVote(topic.id, { ...alice, token: 'rotated', role: 'judge' }, true, '这是重复请求中的新理由不能替换已发布理由');
  assert.equal(repeated.voteCount, 0);
  assert.equal(repeated.votedByMe, true);
  assert.equal(repeated.updatedAt, first.updatedAt);
  assert.equal(first.boosts.length, 1);
  assert.equal(repeated.boosts.length, 1);
  assert.deepEqual(repeated.boosts, first.boosts, 'retries do not replace the existing reason, ID or timestamp');
  const removed = s.setVote(topic.id, alice, false);
  assert.equal(removed.voteCount, 0);
  assert.deepEqual(removed.boosts, []);
  assert.equal(s.setVote(topic.id, alice, false).updatedAt, removed.updatedAt);
  throws(() => s.setVote(topic.id, alice, 'true'), 400);
  throws(() => s.setVote(topic.id, { token: 'unnamed' }, true, '这个提议会让比赛更有趣也更加公平'), 403);
  throws(() => s.setVote(topic.id, null, true, '这个提议会让比赛更有趣也更加公平'), 403);
});

test('every topic kind requires more than ten Unicode characters before a new support vote', () => {
  const s = store();
  for (const payload of [topicPayload(), topicPayload({ kind: 'change', animalId: 1 }), topicPayload({ kind: 'mechanism', title: '抽签流程' })]) {
    const topic = s.create(alice, payload);
    for (const reason of [undefined, null, 123, '', '          ', '十'.repeat(10), `  ${'十'.repeat(10)}  `, '😀'.repeat(10), '理'.repeat(2001), '这个动物很有趣\u000b值得加入游戏']) {
      throws(() => s.setVote(topic.id, bob, true, reason), 400);
      const unchanged = s.get(topic.id);
      assert.equal(unchanged.voteCount, 0);
      assert.equal(unchanged.commentCount, 0);
      assert.equal(unchanged.updatedAt, topic.updatedAt);
    }
    const detail = s.setVote(topic.id, bob, true, `  ${'😀'.repeat(11)}  `);
    assert.equal(detail.voteCount, 1);
    assert.equal(detail.commentCount, 0);
    assert.equal(detail.boosts.length, 1);
    assert.equal(detail.boosts[0].body, '😀'.repeat(11));
    assert.deepEqual(detail.boosts[0].author, { name: bob.name });
    assert.equal(detail.comments.length, 0);
    assert.equal(JSON.stringify(detail).includes(bob.token), false);
  }
});

test('a maximum-length support explanation persists as a boost without adding a comment', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const body = '理'.repeat(2000);
  const voted = s.setVote(topic.id, bob, true, body);
  assert.equal(voted.boosts[0].body, body);
  assert.equal(voted.commentCount, 0);
  assert.equal(new DiscussionStore(s.db).get(topic.id).boosts[0].body, body);
  assert.equal(voted.voteCount, 1);
});

test('support vote and explanation roll back together when boost persistence fails', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  s.db.exec("CREATE TRIGGER fail_support_comment BEFORE INSERT ON discussion_boosts BEGIN SELECT RAISE(ABORT, 'test insertion failed'); END");
  assert.throws(() => s.setVote(topic.id, bob, true, '这个提议会让比赛更有趣也更加公平'), /test insertion failed/);
  assert.equal(s.get(topic.id).voteCount, 0);
  assert.equal(s.get(topic.id).commentCount, 0);
  assert.equal(s.get(topic.id).updatedAt, topic.updatedAt);
  s.db.exec('DROP TRIGGER fail_support_comment');
  assert.equal(s.setVote(topic.id, bob, true, '这个提议会让比赛更有趣也更加公平').boosts.length, 1);
});

test('support has one current boost per person, withdrawal removes it, and renewed support publishes a fresh reason', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const voted = s.setVote(topic.id, bob, true, '这个提议会让比赛更有趣也更加公平');
  const boost = voted.boosts[0];
  throws(() => s.updateComment(topic.id, boost.id, bob, { body: '更改理由', revision: 1 }), 404);
  const recovered = { ...bob, token: 'new-session', role: 'player', allowNameOwnership: true };
  assert.deepEqual(s.setVote(topic.id, recovered, true).boosts, [boost]);
  assert.deepEqual(s.setVote(topic.id, recovered, false).boosts, []);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id = ?').get(topic.id).n, 0);
  assert.deepEqual(new DiscussionStore(s.db).get(topic.id).boosts, []);
  throws(() => s.setVote(topic.id, recovered, true), 400);
  const newReason = '经过进一步考虑依然支持加入这个动物';
  const revoted = s.setVote(topic.id, recovered, true, newReason);
  assert.equal(revoted.boosts.length, 1);
  assert.equal(revoted.boosts[0].body, newReason);
  assert.notEqual(revoted.boosts[0].id, boost.id);
  assert.ok(revoted.boosts[0].createdAt > boost.createdAt, 'renewed support is newly published');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id = ?').get(topic.id).n, 1);
  assert.equal(revoted.commentCount, 0);
  assert.equal(revoted.voteCount, 1);
  s.delete(topic.id, alice, { revision: topic.revision });
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts').get().n, 0);
});

test('a failed boost removal rolls back withdrawal and keeps the original support and reason', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const supported = s.setVote(topic.id, bob, true, '这个提议会让比赛更有趣也更加公平');
  s.db.exec("CREATE TRIGGER fail_boost_removal BEFORE DELETE ON discussion_boosts BEGIN SELECT RAISE(ABORT, 'test removal failed'); END");
  assert.throws(() => s.setVote(topic.id, { ...bob, token: 'new-session', role: 'player' }, false), /test removal failed/);
  const retained = s.get(topic.id, bob);
  assert.equal(retained.voteCount, 1);
  assert.equal(retained.votedByMe, true);
  assert.equal(retained.updatedAt, supported.updatedAt);
  assert.deepEqual(retained.boosts, supported.boosts);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM discussion_votes WHERE topic_id = ?').get(topic.id).n, 1);
  s.db.exec('DROP TRIGGER fail_boost_removal');
  assert.deepEqual(s.setVote(topic.id, bob, false).boosts, []);
});

test('existing support votes remain valid without creating a reason on restart or idempotent retry', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  s.db.prepare('INSERT INTO discussion_votes (topic_id,voter_identity,voter_name,created_at) VALUES (?, ?, ?, ?)').run(topic.id, bob.name, bob.name, topic.createdAt);
  const restarted = new DiscussionStore(s.db);
  const retained = restarted.setVote(topic.id, bob, true);
  assert.equal(retained.voteCount, 1);
  assert.equal(retained.commentCount, 0);
  assert.equal(retained.updatedAt, topic.updatedAt);
  assert.equal(restarted.setVote(topic.id, bob, false).voteCount, 0);
  throws(() => restarted.toggleVote(topic.id, bob), 400);
});

test('startup adds the boost table to an existing database while retaining topics, votes and comments', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  s.addComment(topic.id, bob, { body: '之前的留言继续保留' });
  s.db.prepare('INSERT INTO discussion_votes (topic_id,voter_identity,voter_name,created_at) VALUES (?, ?, ?, ?)').run(topic.id, bob.name, bob.name, topic.createdAt);
  s.db.exec('DROP TABLE discussion_boosts');
  const migrated = new DiscussionStore(s.db);
  const retained = migrated.get(topic.id, bob);
  assert.equal(retained.voteCount, 1);
  assert.equal(retained.comments[0].body, '之前的留言继续保留');
  assert.deepEqual(retained.boosts, []);
  migrated.setVote(topic.id, alice, true, '这个提议会让比赛更有趣也更加公平');
  const restarted = new DiscussionStore(s.db).get(topic.id);
  assert.equal(restarted.boosts.length, 1);
  assert.equal(restarted.commentCount, 1);
  assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('comment votes recover by display identity and switch direction without duplicate rows', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '欢迎投票' }).comments[0];
  const recovered = { ...alice, token: 'second-session', role: 'judge' };
  const vote = () => s.get(topic.id, recovered).comments[0];
  s.setCommentVote(topic.id, comment.id, alice, 'up');
  assert.equal(vote().votedDirection, 'up');
  assert.equal(vote().upVoteCount, 1);
  s.setCommentVote(topic.id, comment.id, recovered, 'up');
  assert.equal(vote().upVoteCount, 1);
  s.setCommentVote(topic.id, comment.id, recovered, 'down');
  assert.equal(vote().upVoteCount, 0);
  assert.equal(vote().downVoteCount, 1);
  assert.equal(s.get(topic.id, alice).comments[0].votedDirection, 'down');
  s.setCommentVote(topic.id, comment.id, bob, 'up');
  assert.equal(vote().voteScore, 0);
  s.setCommentVote(topic.id, comment.id, recovered, null);
  s.setCommentVote(topic.id, comment.id, recovered, null);
  assert.equal(vote().votedDirection, null);
  assert.equal(vote().downVoteCount, 0);
  assert.equal(vote().upVoteCount, 1);
  throws(() => s.setCommentVote(topic.id, comment.id, null, 'up'), 403);
  throws(() => s.setCommentVote(topic.id, comment.id, alice, 'sideways'), 400);
  throws(() => s.setCommentVote(topic.id, comment.id, alice, undefined), 400);
});

test('legacy toggle comment votes retain their semantics across changed sessions', () => {
  const s = store();
  const topic = s.create(alice, topicPayload());
  const comment = s.addComment(topic.id, bob, { body: '仍可切换' }).comments[0];
  const recovered = { ...alice, token: 'second-session' };
  assert.equal(s.toggleCommentVote(topic.id, comment.id, alice, 'up').votedDirection, 'up');
  assert.equal(s.toggleCommentVote(topic.id, comment.id, recovered, 'up').votedDirection, null);
  assert.equal(s.toggleCommentVote(topic.id, comment.id, recovered, 'down').votedDirection, 'down');
  assert.equal(s.toggleCommentVote(topic.id, comment.id, alice, 'up').votedDirection, 'up');
});

test('legacy token-only votes are cleared once while topics, comments, and new identity votes persist', () => {
  const db = new DatabaseSync(':memory:');
  const before = new DiscussionStore(db);
  const topic = before.create(alice, topicPayload());
  const comment = before.addComment(topic.id, bob, { body: '保留评论' }).comments[0];
  db.exec(`DROP TABLE discussion_votes; DROP TABLE discussion_comment_votes;
    CREATE TABLE discussion_votes (
      topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
      voter_token TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (topic_id, voter_token)
    );
    CREATE TABLE discussion_comment_votes (
      comment_id TEXT NOT NULL REFERENCES discussion_comments(id) ON DELETE CASCADE,
      voter_token TEXT NOT NULL, direction INTEGER NOT NULL CHECK (direction IN (-1, 1)),
      created_at TEXT NOT NULL, PRIMARY KEY (comment_id, voter_token)
    )`);
  db.prepare('INSERT INTO discussion_votes VALUES (?, ?, ?)').run(topic.id, 'unknown-old-token', topic.createdAt);
  db.prepare('INSERT INTO discussion_comment_votes VALUES (?, ?, ?, ?)').run(comment.id, 'unknown-old-token', 1, topic.createdAt);
  const migrated = new DiscussionStore(db);
  const cleared = migrated.get(topic.id, alice);
  assert.equal(cleared.title, topic.title);
  assert.equal(cleared.comments[0].body, comment.body);
  assert.equal(cleared.voteCount, 0);
  assert.equal(cleared.comments[0].upVoteCount, 0);
  migrated.setVote(topic.id, alice, true, '这个提议会让比赛更有趣也更加公平');
  migrated.setCommentVote(topic.id, comment.id, alice, 'down');
  const restarted = new DiscussionStore(db);
  const retained = restarted.get(topic.id, { ...alice, token: 'restart-session', role: 'judge' });
  assert.equal(retained.voteCount, 0);
  assert.equal(retained.votedByMe, true);
  assert.equal(retained.comments[0].downVoteCount, 1);
  assert.equal(retained.comments[0].votedDirection, 'down');
  for (const table of ['discussion_votes', 'discussion_comment_votes']) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    assert.equal(columns.find(column => column.name === 'voter_identity').pk, 2);
    assert.ok(columns.some(column => column.name === 'voter_name'));
    assert.equal(columns.some(column => column.name === 'voter_token'), false);
  }
});
