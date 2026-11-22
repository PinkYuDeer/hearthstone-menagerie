import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';

test('garden page receipts keep only canonical pages and count visits by Shanghai day', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let time = Date.UTC(2026, 10, 21, 15, 59);
  const store = new AccountStore(db, { now: () => time });
  const { account } = await store.register({ name: 'Garden#1234', password: 'Garden-Test-2026!', inviteCode: store.bootstrapInvite().code });
  assert.equal(store.recordPageVisit(account.id, '/u/private#stats'), true);
  assert.equal(store.recordPageVisit(account.id, '/profile?name=secret#stats'), false);
  assert.throws(() => store.recordPageVisit(account.id, '/api/account'), { code: 'PAGE_INVALID' });
  time += 60000;
  assert.equal(store.recordPageVisit(account.id, '/p/private#stats'), true);
  assert.deepEqual(db.prepare('SELECT page_key,business_day FROM account_website_page_days ORDER BY business_day').all()
    .map(row => [row.page_key, row.business_day]), [['/profile#stats', '2026-11-21'], ['/profile#stats', '2026-11-22']]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM account_website_visit_days').get().n, 2);
});
