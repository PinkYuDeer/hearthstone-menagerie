import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CommunityIdentityStore } from '../../lib/community-identities.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

const payload = { kind: 'new', title: '新增动物建议', animalName: '长颈鹿', body: '保留每位作者的真实贡献。' };
const reason = '这是经过实际体验之后给出的支持理由。';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new Map([
    ['alice', { name: '爱丽丝#1234', status: 'active' }],
    ['bob', { name: '鲍勃#1234', status: 'active' }],
  ]);
  const aliases = new Map([...accounts].map(([id, account]) => [account.name, id]));
  const identities = new CommunityIdentityStore(db, {
    resolveAccountId: name => aliases.get(name),
    publicIdentity(id, { name }) {
      const account = accounts.get(id);
      if (!account) return null;
      return { accountId: id, status: account.status, hidden: account.status === 'deleted' && account.hidden,
        displayName: account.status === 'deleted' ? account.hidden ? '已注销账号' : account.publicName ?? name : account.name,
        profileUrl: account.status === 'active' ? `/u/${id}` : null };
    },
    deletedAccountIds: name => [...accounts].filter(([, account]) => account.status === 'deleted' && account.publicName === name).map(([id]) => id),
  });
  const notices = [], rewards = [];
  const store = new DiscussionStore(db, { identities, onNotify: value => notices.push(value), onAdopt: events => rewards.push(...events) });
  const actor = id => ({ token: `token-${id}`, accountId: id, name: accounts.get(id).name, role: 'player', allowNameOwnership: true });
  return { db, identities, accounts, aliases, store, actor, notices, rewards };
}

test('renaming changes community and catalog attribution without changing saved historical names or ownership', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  const comment = h.store.addComment(topic.id, h.actor('alice'), { body: '作者补充说明' }).comments[0];
  h.store.addComment(topic.id, h.actor('bob'), { body: '回复作者的建议', parentId: comment.id });
  h.store.setVote(topic.id, h.actor('alice'), true, reason);
  assert.equal(h.store.get(topic.id, h.actor('alice')).voteCount, 0);
  const records = { deer: { author: { name: h.actor('alice').name, names: [h.actor('alice').name], status: 'confirmed' },
    optimizer: { name: h.actor('bob').name }, history: [{ revisionId: 'revision-1', revisionAuthor: { name: h.actor('alice').name } }] } };
  h.identities.bindCatalogHistory(records);
  h.accounts.get('alice').name = '新爱丽丝#5678';
  h.aliases.set('新爱丽丝#5678', 'alice');
  const current = h.store.get(topic.id, h.actor('alice'));
  assert.equal(current.author.name, '新爱丽丝#5678');
  assert.equal(current.comments.find(item => item.id === comment.id).author.name, '新爱丽丝#5678');
  assert.equal(current.comments.find(item => item.parentId === comment.id).parentAuthor.name, '新爱丽丝#5678');
  assert.equal(current.boosts[0].author.name, '新爱丽丝#5678');
  assert.equal(current.canEdit, true);
  assert.equal(h.store.list({ mine: true }, h.actor('alice')).total, 1);
  h.store.setVote(topic.id, h.actor('alice'), true, reason);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM discussion_votes').get().n, 1);
  assert.equal(h.db.prepare('SELECT author_name FROM discussion_topics WHERE id=?').get(topic.id).author_name, '爱丽丝#1234');
  const catalog = h.identities.projectCatalogHistory(records);
  assert.equal(catalog.deer.author.name, '新爱丽丝#5678');
  assert.equal(catalog.deer.history[0].revisionAuthor.name, '新爱丽丝#5678');
  assert.equal(records.deer.author.name, '爱丽丝#1234');
});

test('hidden attribution stays hidden after same-name registration restores old editing rights', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  const comment = h.store.addComment(topic.id, h.actor('alice'), { body: '原账户的补充' }).comments[0];
  const original = h.accounts.get('alice');
  original.status = 'deleted'; original.hidden = true; original.publicName = original.name;
  assert.equal(h.store.get(topic.id).author.name, '已注销账号');
  h.accounts.set('replacement', { name: original.publicName, status: 'active' });
  h.aliases.set(original.publicName, 'replacement');
  assert.equal(h.store.get(topic.id, h.actor('replacement')).canEdit, false);
  assert.throws(() => h.store.update(topic.id, h.actor('replacement'), { ...payload, revision: 1 }), { status: 403 });
  assert.equal(h.identities.inheritSignature(original.publicName, 'replacement'), 2);
  const inherited = h.store.get(topic.id, h.actor('replacement'));
  assert.equal(inherited.canEdit, true);
  assert.equal(inherited.author.name, '已注销账号');
  assert.equal(inherited.author.profileUrl, undefined);
  assert.equal(inherited.comments.find(item => item.id === comment.id).canEdit, true);
  h.store.updateComment(topic.id, comment.id, h.actor('replacement'), { body: '继承后的修改', revision: comment.revision });
  assert.equal(h.store.get(topic.id).comments[0].author.name, '已注销账号');
  const fresh = h.store.create(h.actor('replacement'), { ...payload, title: '新账户的新议题' });
  assert.equal(fresh.author.name, original.publicName);
  assert.equal(fresh.author.profileUrl, '/u/replacement');
});

test('inherited public signatures follow the new name but old adoption rewards stay with original owners', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  h.store.setVote(topic.id, h.actor('alice'), true, reason);
  h.store.setVote(topic.id, h.actor('bob'), true, reason);
  const original = h.accounts.get('alice');
  original.status = 'deleted'; original.publicName = original.name;
  assert.equal(h.store.get(topic.id).author.name, original.publicName);
  h.accounts.set('replacement', { name: original.publicName, status: 'active' });
  h.identities.inheritSignature(original.publicName, 'replacement');
  h.accounts.get('replacement').name = '重注册后改名#4321';
  assert.equal(h.store.get(topic.id).author.name, '重注册后改名#4321');
  h.store.setVote(topic.id, h.actor('replacement'), true, reason);
  assert.equal(h.store.get(topic.id).voteCount, 1);
  h.store.adopt(topic.id, { ...h.actor('bob'), canAdoptTopics: true }, { revision: 1 });
  assert.deepEqual(h.rewards.map(event => [event.kind, event.accountId]), [['topic_author', 'alice'], ['topic_support', 'bob']]);
  assert.equal(h.notices.find(event => event.title === '议题已被采纳').recipientAccountId, 'replacement');
  h.store.reconcileQuotaRewards();
  assert.ok(h.rewards.every(event => event.accountId !== 'replacement'));
});

test('same-name actors cannot bypass stable ownership through name recovery or copied session tokens', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  const impostor = { ...h.actor('alice'), accountId: 'different' };
  assert.equal(h.store.get(topic.id, impostor).canEdit, false);
  assert.throws(() => h.store.update(topic.id, impostor, { ...payload, revision: 1 }), { status: 403 });
  assert.equal(h.store.list({ mine: true }, impostor).total, 0);
});

test('first registration claims unowned legacy contributions but a later name owner cannot claim pre-registration gaps', t => {
  const h = fixture(t);
  const name = '未注册作者#9999';
  const legacy = { token: 'legacy-token', name, role: 'player' };
  const topic = h.store.create(legacy, payload);
  const records = { deer: { author: { name }, optimizer: { name } } };
  h.identities.bindCatalogHistory(records);
  h.accounts.set('first', { name, status: 'active' });
  h.identities.resolveAccountId = (value, { at } = {}) => value === name && at ? 'first' : h.aliases.get(value);
  assert.equal(h.identities.claimUnclaimed(name, 'first'), 4);
  assert.equal(h.store.get(topic.id, h.actor('first')).canEdit, true);
  h.accounts.get('first').name = '首位作者新名字#8888';
  assert.equal(h.identities.projectCatalogHistory(records).deer.author.name, '首位作者新名字#8888');
  const gap = h.store.create({ ...legacy, name: '曾被释放#9876' }, payload);
  h.identities.resolveAccountId = (_value, { at } = {}) => at && at < '2099' ? null : 'later';
  assert.equal(h.identities.claimUnclaimed('曾被释放#9876', 'later'), 0);
  assert.equal(h.identities.owner('topic', gap.id), null);
});

test('catalog summary preserves lazy history and hides each original author after editing rights are inherited', t => {
  const h = fixture(t);
  const records = { deer: { author: { name: '爱丽丝#1234、鲍勃#1234', names: ['爱丽丝#1234', '鲍勃#1234'] },
    optimizer: { name: '爱丽丝#1234' }, history: [{ revisionId: 'change-1', revisionAuthor: { name: '爱丽丝#1234' } }] } };
  h.identities.bindCatalogHistory(records);
  h.accounts.get('alice').status = 'deleted';
  h.accounts.get('alice').hidden = true;
  h.accounts.get('alice').publicName = '爱丽丝#1234';
  const projected = h.identities.projectCatalogHistory(records);
  assert.equal(projected.deer.author.name, '已注销账号、鲍勃#1234');
  assert.equal(projected.deer.author.people[0].profileUrl, undefined);
  assert.equal(projected.deer.author.people[1].profileUrl, '/u/bob');
  assert.equal(projected.deer.history[0].revisionAuthor.name, '已注销账号');
  const window = {};
  runInNewContext(h.identities.summaryBrowserScript(records), { window });
  assert.deepEqual(Object.keys(window.ZOO_ANIMAL_HISTORY.deer), ['author', 'optimizer']);
  assert.equal(window.ZOO_ANIMAL_HISTORY.deer.author.name, '已注销账号、鲍勃#1234');
});

test('unresolved reward origins stay explicit null and filtering a self-support does not reassign another supporter', t => {
  const h = fixture(t);
  const events = [
    { kind: 'topic_author', name: '爱丽丝#1234' },
    { kind: 'topic_support', name: '爱丽丝#1234' },
    { kind: 'topic_support', name: '鲍勃#1234' },
    { kind: 'topic_support', name: '未认领用户#9999' },
  ];
  h.identities.rewardEvents('topic', 'source', events);
  const filtered = h.identities.rewardEvents('topic', 'source', [events[0], events[2], events[3]]);
  assert.deepEqual(filtered.map(event => event.accountId), ['alice', 'bob', null]);
  h.aliases.set('未认领用户#9999', 'new-owner');
  assert.equal(h.identities.rewardEvents('topic', 'source', [events[3]])[0].accountId, null);
});

test('catalog projects editorial/source names and textual credits while preserving URLs, rules and pending labels', t => {
  const h = fixture(t);
  const name = h.actor('alice').name;
  const url = `/rules.pdf#${encodeURIComponent(name)}`;
  const records = { deer: { author: { name, description: `议题由${name}提交。` }, optimizer: { name: '待确认', names: [], status: 'pending' },
    pending: [{ reason: `${name}提交，最终定稿归属待确认。` }],
    history: [{ revisionId: 'change-1', editorialAuthor: name, revisionAuthor: { name }, before: `${name}的技能正文`,
      sources: [{ author: name, label: `意见来源 · ${name}`, url }, { label: `补充署名：${name}`, url: '/discussions?topic=123' }] }] } };
  h.identities.bindCatalogHistory(records);
  h.accounts.get('alice').name = '新爱丽丝#5678';
  const renamed = h.identities.projectCatalogHistory(records).deer;
  assert.equal(renamed.history[0].editorialAuthor, '新爱丽丝#5678');
  assert.equal(renamed.history[0].sources[0].author, '新爱丽丝#5678');
  assert.equal(renamed.history[0].sources[0].label, '意见来源 · 新爱丽丝#5678');
  assert.equal(renamed.history[0].sources[1].label, '补充署名：新爱丽丝#5678');
  assert.equal(renamed.author.description, '议题由新爱丽丝#5678提交。');
  assert.equal(renamed.pending[0].reason, '新爱丽丝#5678提交，最终定稿归属待确认。');
  assert.equal(renamed.optimizer.name, '待确认');
  assert.equal(renamed.history[0].sources[0].url, url);
  assert.equal(renamed.history[0].before, `${name}的技能正文`);
  Object.assign(h.accounts.get('alice'), { status: 'deleted', hidden: true, publicName: '新爱丽丝#5678' });
  const hidden = h.identities.projectCatalogHistory(records).deer;
  assert.equal(hidden.history[0].editorialAuthor, '已注销账号');
  assert.equal(hidden.history[0].sources[0].author, '已注销账号');
  assert.equal(hidden.history[0].sources[0].label, '意见来源 · 已注销账号');
  assert.equal(hidden.author.description, '议题由已注销账号提交。');
  assert.equal(records.deer.author.name, name);
});

test('real catalog data does not leak hidden BattleTags through editorial metadata or source labels', t => {
  const h = fixture(t);
  const records = JSON.parse(readFileSync(new URL('../../dist/data/animal-history.json', import.meta.url), 'utf8'));
  for (const [id, name] of [['editor', 'PinkYuDeer#5929'], ['designer', '念你一代宗师#51999']]) {
    h.accounts.set(id, { name, status: 'active' });
    h.aliases.set(name, id);
  }
  h.identities.bindCatalogHistory(records);
  for (const id of ['editor', 'designer']) {
    const account = h.accounts.get(id);
    Object.assign(account, { status: 'deleted', hidden: true, publicName: account.name });
  }
  const projected = JSON.stringify(h.identities.projectCatalogHistory(records));
  assert.ok(!projected.includes('PinkYuDeer#5929'));
  assert.ok(!projected.includes('念你一代宗师#51999'));
  assert.ok(projected.includes('已注销账号'));
  assert.ok(JSON.stringify(records).includes('PinkYuDeer#5929'));
});

test('a later inherited owner can permanently hide old attribution across another registration', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  const name = h.actor('alice').name;
  Object.assign(h.accounts.get('alice'), { status: 'deleted', publicName: name });
  h.accounts.set('second', { name, status: 'active' });
  h.identities.inheritSignature(name, 'second');
  assert.equal(h.store.get(topic.id).author.profileUrl, '/u/second');
  Object.assign(h.accounts.get('second'), { status: 'deleted', hidden: true, publicName: name });
  h.accounts.set('third', { name, status: 'active' });
  h.identities.inheritSignature(name, 'third');
  const topicAfterThirdRegistration = h.store.get(topic.id, h.actor('third'));
  assert.equal(topicAfterThirdRegistration.canEdit, true);
  assert.equal(topicAfterThirdRegistration.author.name, '已注销账号');
  assert.equal(topicAfterThirdRegistration.author.profileUrl, undefined);
});

test('adopting unclaimed content after a name is recycled cannot give the new account author rewards', t => {
  const h = fixture(t);
  const name = '未认领旧作者#9999';
  const topic = h.store.create({ token: 'old-token', name, role: 'player' }, payload);
  h.accounts.set('replacement', { name, status: 'active' });
  h.aliases.set(name, 'replacement');
  h.store.adopt(topic.id, { ...h.actor('bob'), canAdoptTopics: true }, { revision: 1 });
  assert.equal(h.rewards.find(event => event.kind === 'topic_author').accountId, null);
  const events = h.identities.rewardEvents('topic', 'distinct-voters', [
    { kind: 'topic_support', name, accountId: null },
    { kind: 'topic_support', name, accountId: 'replacement' },
  ]);
  assert.deepEqual(events.map(event => event.accountId), [null, 'replacement']);
});

test('legacy tokens cannot edit a contribution once an account ID owns it', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  const stale = { ...h.actor('alice') };
  delete stale.accountId;
  assert.equal(h.store.get(topic.id, stale).canEdit, false);
  assert.throws(() => h.store.update(topic.id, stale, { ...payload, revision: 1 }), { status: 403 });
});

test('repeated vote changes do not accumulate orphaned boost identities and maintenance is bounded', t => {
  const h = fixture(t);
  const topic = h.store.create(h.actor('alice'), payload);
  for (let index = 0; index < 12; index++) {
    h.store.setVote(topic.id, h.actor('bob'), true, reason, index % 2 ? 'down' : 'up');
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM community_identity_references WHERE scope='boost'").get().n, 1);
  }
  h.store.setVote(topic.id, h.actor('bob'), false, undefined, 'down');
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM community_identity_references WHERE scope='boost'").get().n, 0);
  const other = h.store.create(h.actor('alice'), { ...payload, title: '另一个待清理的议题' });
  h.identities.rewardEvents('topic', topic.id, [{ kind: 'topic_author', name: '爱丽丝#1234', accountId: 'alice' }]);
  h.db.prepare('DELETE FROM discussion_topics WHERE id IN (?,?)').run(topic.id, other.id);
  assert.equal(h.identities.pruneReferences({ limit: 1 }), 1);
  assert.equal(h.identities.pruneReferences({ limit: 1 }), 1);
  assert.equal(h.identities.pruneReferences({ limit: 1 }), 0);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM community_identity_references WHERE scope='reward'").get().n, 1);
});
