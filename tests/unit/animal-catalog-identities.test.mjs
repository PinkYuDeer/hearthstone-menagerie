import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { AnimalCatalogStore } from '../../lib/animal-catalog.mjs';
import { CommunityIdentityStore } from '../../lib/community-identities.mjs';

test('catalog detail and browser globals project account attribution without rewriting stored release data', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const account = { name: '原作者#1234', status: 'active', hidden: false };
  const identities = new CommunityIdentityStore(db, {
    resolveAccountId: name => name === '原作者#1234' ? 'author-id' : null,
    publicIdentity: (_id, { name }) => ({
      status: account.status, hidden: account.hidden,
      displayName: account.hidden ? '已注销账号' : account.status === 'active' ? account.name : name,
      profileUrl: account.status === 'active' ? '/u/author-id' : null,
    }),
  });
  const original = { id: 1, name: '小鹿', author: { name: account.name, description: `由${account.name}提交` },
    history: [{ revisionId: 'revision-1', editorialAuthor: account.name, sources: [{ author: account.name, label: `意见来源 · ${account.name}`, url: '/discussions?topic=one' }] }] };
  const plain = { id: 2, name: '小鸟', title: '没有署名资料' };
  const store = new AnimalCatalogStore(db, { sourceHash: 'release-one', roles: [original, plain], globals: { ZOO_VERSION: 'test' } }, { identities });
  account.name = '最新作者#5678';
  assert.equal(store.get(1).animal.author.name, account.name);
  assert.equal(store.get(1).animal.author.description, `由${account.name}提交`);
  assert.deepEqual(store.get(2).animal, plain);
  const window = {};
  runInNewContext(store.browserScript(), { window });
  assert.equal(window.ZOO_ROLES[0].history[0].sources[0].author, account.name);
  assert.equal(window.ZOO_VERSION, 'test');
  account.status = 'deleted'; account.hidden = true;
  const hidden = store.get(1).animal;
  assert.equal(hidden.author.name, '已注销账号');
  assert.equal(hidden.author.people[0].profileUrl, undefined);
  assert.equal(hidden.history[0].editorialAuthor, '已注销账号');
  assert.equal(hidden.history[0].sources[0].label, '意见来源 · 已注销账号');
  assert.ok(!store.browserScript().includes('原作者#1234'));
  assert.deepEqual(JSON.parse(db.prepare('SELECT animal_json FROM animal_catalog WHERE id=1').get().animal_json), original);
});
