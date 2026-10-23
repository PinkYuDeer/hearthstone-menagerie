import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';

test('actual visits persist distinct Beijing days across the hourly throttle and store restarts', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let time = Date.parse('2026-10-21T15:59:00Z');
  let accounts = new AccountStore(db, { now: () => time });
  const seed = (id, invite) => db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,redeemed_invite_id,created_at,updated_at)
    VALUES(?,?,'hash','hash',?,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`).run(id, id + '#1234', invite);
  seed('verified', 'invite'); seed('legacy', null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_website_visit_days').get().n, 0);
  accounts.recordWebsiteActivity('verified');
  const changes = db.prepare('SELECT total_changes() AS n').get().n;
  for (let i = 0; i < 10; i++) accounts.recordWebsiteActivity('verified');
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n, changes, 'repeat requests write neither daily nor hourly records');
  time += 60000;
  accounts.recordWebsiteActivity('verified');
  assert.deepEqual(db.prepare('SELECT business_day FROM account_website_visit_days ORDER BY business_day').all().map(row => row.business_day), ['2026-10-21','2026-10-22']);
  assert.equal(db.prepare('SELECT last_seen_at FROM account_website_activity WHERE account_id=?').get('verified').last_seen_at, '2026-10-21T15:59:00.000Z');
  accounts = new AccountStore(db, { now: () => time });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_website_visit_days').get().n, 2, 'constructor does not create speculative visit days');
  accounts.recordWebsiteActivity('verified');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_website_visit_days').get().n, 2);
  assert.throws(() => accounts.recordWebsiteActivity('legacy'), { status: 403 });
  db.prepare('DELETE FROM accounts WHERE id=?').run('verified');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_website_visit_days').get().n, 0, 'account deletion cascades');
});


test('page footprints canonicalize pages and persist first/last visits without repeated hot-path writes',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());let time=Date.parse('2026-10-21T15:59:00Z');
  let store=new AccountStore(db,{now:()=>time});
  db.exec(`INSERT INTO accounts(id,name,password_hash,management_password_hash,redeemed_invite_id,created_at,updated_at)
    VALUES('a','甲#1234','hash','hash','invite','2026-10-01','2026-10-01'),('b','乙#1234','hash','hash',NULL,'2026-10-01','2026-10-01');`);
  assert.equal(store.recordPageVisit('a','/catalog.html?secret=discard'),true);
  let changes=db.prepare('SELECT total_changes() n').get().n;
  for(let i=0;i<10;i++) store.recordPageVisit('a','/catalog');
  assert.equal(db.prepare('SELECT total_changes() n').get().n,changes);
  store.recordPageVisit('a','/p/Private%231234#account');
  store.recordPageVisit('a','/p/Private%231234#stats');
  assert.deepEqual(db.prepare('SELECT page_key FROM account_website_page_days ORDER BY page_key').all().map(x=>x.page_key),['/catalog','/profile#account','/profile#stats']);
  time+=60000;store.recordPageVisit('a','/catalog');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_website_visit_days').get().n,2);
  time+=3600000;store.recordPageVisit('a','/catalog');
  const record=db.prepare('SELECT * FROM account_website_page_days WHERE page_key=? AND business_day=?').get('/catalog','2026-10-22');
  assert.equal(record.first_seen_at,'2026-10-21T16:00:00.000Z');assert.equal(record.last_seen_at,'2026-10-21T17:00:00.000Z');
  store=new AccountStore(db,{now:()=>time});changes=db.prepare('SELECT total_changes() n').get().n;store.recordPageVisit('a','/catalog');
  assert.equal(db.prepare('SELECT total_changes() n').get().n,changes,'restart still honors database timestamp throttle');
  for(const page of ['/api/auth/me','/css/account.css','https://example.com/','//example.com/','/missing.html','/x'.repeat(2000)]) assert.throws(()=>store.recordPageVisit('a',page),{status:400});
  assert.throws(()=>store.recordPageVisit('b','/catalog'),{status:403});
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM account_website_page_days').all()).includes('Private'));
  db.prepare('DELETE FROM accounts WHERE id=?').run('a');assert.equal(db.prepare('SELECT COUNT(*) n FROM account_website_page_days').get().n,0);
});
