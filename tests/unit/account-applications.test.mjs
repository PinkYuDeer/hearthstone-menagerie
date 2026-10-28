import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { SponsorshipStore } from '../../lib/sponsorships.mjs';
import { ManagementApplicationStore } from '../../lib/management-applications.mjs';
import { AccountApplicationWorkflow } from '../../lib/account-applications.mjs';

const START = Date.parse('2026-10-14T03:00:00Z');
const actors = Object.fromEntries(['applicant','other','manager','developer'].map(id => [id,{id}]));
function fixture(t, { legacy = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON'); new AccountStore(db);
  const seed = db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at)
    VALUES(?,?,?,?,?,?,0,?,?)`);
  for (const [id, name, tier] of [['applicant','你的申请#3001','ordinary'],['other','其他选手#3002','ordinary'],['manager','管理#3003','management'],['developer','开发者#3004','developer']]) {
    seed.run(id,name,'hash','management-hash',tier,`invite-${id}`,new Date(START).toISOString(),new Date(START).toISOString());
  }
  let now = START;
  const notifications = new NotificationStore(db,{now:() => now});
  const stores = legacy ? {} : {sponsorship:new SponsorshipStore(db,{notifications,now:() => now}),management:new ManagementApplicationStore(db,{notifications,now:() => now})};
  t.after(() => db.close());
  return {db,notifications,stores,advance:ms => {now += ms;}};
}
function payload(type, extra = {}) { return {requestId:randomUUID(),idea:'帮助小酒馆建设',...(type === 'sponsorship' ? {kind:'other',budget:'100 元'} : {availability:'周末晚上'}),...extra}; }
const reply = body => ({requestId:randomUUID(),body});
const count = (h,table) => h.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
const status = (work,wanted) => assert.throws(work,error => error.status === wanted);
const notices = (h,id) => h.notifications.list(id).items.filter(item => item.application);

for (const type of ['sponsorship','management']) {
  test(`${type}: edits keep one application and coalesce unread notices while new events after reading get a new ID`, t => {
    const h = fixture(t), store = h.stores[type], original = payload(type);
    const first = store.submit(actors.applicant,original), ids = Object.fromEntries(['manager','developer'].map(id => [id,notices(h,id)[0].id]));
    h.advance(1000);
    const changed = store.submit(actors.applicant,payload(type,{idea:'修改后的建设想法'}));
    assert.equal(changed.created,false); assert.equal(changed.application.id,first.application.id);
    assert.equal(changed.application.createdAt,first.application.createdAt);
    assert.notEqual(changed.application.updatedAt,first.application.updatedAt); assert.equal(changed.application.revision,2);
    assert.equal(count(h,type === 'management' ? 'account_management_applications' : 'account_sponsorships'),1);
    for (const id of ['manager','developer']) {
      assert.equal(notices(h,id).length,1); assert.equal(notices(h,id)[0].id,ids[id]);
      assert.match(notices(h,id)[0].body,/修改后的建设想法/); assert.equal(notices(h,id)[0].application.canClaim,true);
    }
    h.notifications.markRead('manager',{ids:[ids.manager]});
    store.submit(actors.applicant,payload(type,{idea:'管理读过后的新修改'}));
    assert.equal(notices(h,'manager').length,2); assert.notEqual(notices(h,'manager')[0].id,ids.manager);
    assert.equal(h.notifications.summary('manager').unreadCount,1);
    assert.equal(notices(h,'developer').length,1); assert.equal(h.notifications.summary('developer').unreadCount,1);
    const staleRetry = store.submit(actors.applicant,original);
    assert.equal(staleRetry.replayed,true); assert.equal(staleRetry.application.idea,'管理读过后的新修改');
    assert.equal(staleRetry.application.revision,3,'a retry must not revert a later edited application');
  });

  test(`${type}: only one manager can claim; other management notices disappear and future edits reach the handler alone`, t => {
    const h = fixture(t), store = h.stores[type], app = store.submit(actors.applicant,payload(type)).application;
    assert.equal(store.get(actors.manager,app.id).application.canClaim,true);
    status(() => store.claim(actors.other,app.id),403);
    const claimed = store.claim(actors.manager,app.id).application;
    assert.deepEqual(claimed.claimedBy,{name:'管理#3003'}); assert.equal(claimed.canReply,true); assert.equal(claimed.isApplicant,false);
    assert.equal(h.notifications.summary('manager').unreadCount,0); assert.equal(notices(h,'developer').length,0);
    status(() => store.claim(actors.developer,app.id),409);
    assert.deepEqual(store.claim(actors.manager,app.id).application.claimedBy,claimed.claimedBy);
    store.submit(actors.applicant,payload(type,{idea:'处理后的新想法'}));
    assert.equal(notices(h,'developer').length,0); assert.equal(h.notifications.summary('manager').unreadCount,1);
    assert.equal(store.latest(actors.applicant).application.canReply,true);
    assert.equal(store.get(actors.developer,app.id).application.canReply,false);
  });

  test(`${type}: applicant and handling manager exchange private deduplicated replies with metadata and notifications`, t => {
    const h = fixture(t), store = h.stores[type], app = store.submit(actors.applicant,payload(type)).application;
    status(() => store.get(actors.other,app.id),403);
    status(() => store.reply(actors.applicant,app.id,reply('还没人处理时不能回信')),403);
    store.claim(actors.manager,app.id);
    status(() => store.reply(actors.developer,app.id,reply('其他管理不能插入私有会话')),403);
    const managerReply = reply('您的想法很棒。\n具体安排再沟通。');
    const result = store.reply(actors.manager,app.id,managerReply);
    assert.equal(result.application.replies.length,1); assert.equal(result.application.replies[0].authorRole,'management');
    assert.equal(result.application.replies[0].authorName,'管理#3003');
    assert.equal(notices(h,'applicant').length,1); assert.equal(notices(h,'applicant')[0].application.canClaim,false);
    assert.match(notices(h,'applicant')[0].url,new RegExp(`application=${app.id}&applicationType=${type}`));
    assert.equal(store.reply(actors.manager,app.id,managerReply).replayed,true);
    assert.equal(notices(h,'applicant').length,1); assert.equal(count(h,'account_application_replies'),1);
    const applicantReply = reply('我想保留你的原话，请周末联系。');
    store.reply(actors.applicant,app.id,applicantReply);
    assert.equal(store.latest(actors.applicant).application.replies.length,2);
    assert.equal(store.latest(actors.applicant).application.replies[1].authorRole,'applicant');
    assert.ok(notices(h,'manager')[0].body.includes(applicantReply.body));
    assert.equal(notices(h,'developer').length,0);
    status(() => store.reply(actors.applicant,app.id,{...applicantReply,body:'用同编号改内容'}),409);
    status(() => store.reply(actors.applicant,app.id,reply('字'.repeat(1501))),400);
    const full = store.reply(actors.manager,app.id,reply('字'.repeat(1500)));
    assert.equal(full.application.replies.length,3); assert.equal(h.notifications.summary('applicant').unreadCount,1);
  });

  test(`${type}: failing an unread notice update rolls back the edited application and failing delivery rolls back a reply`, t => {
    const h = fixture(t), store = h.stores[type], original = store.submit(actors.applicant,payload(type)).application;
    h.db.exec(`CREATE TRIGGER fail_application_edit BEFORE UPDATE OF body ON account_notifications WHEN NEW.account_id = 'manager'
      BEGIN SELECT RAISE(ABORT, 'editing failed'); END`);
    const edited = payload(type,{idea:'这个修改应回滚'});
    assert.throws(() => store.submit(actors.applicant,edited),/editing failed/);
    assert.deepEqual(store.latest(actors.applicant).application,original);
    assert.ok(notices(h,'developer')[0].body.includes(original.idea));
    h.db.exec('DROP TRIGGER fail_application_edit'); store.claim(actors.manager,original.id);
    h.db.exec(`CREATE TRIGGER fail_application_reply BEFORE INSERT ON account_notifications WHEN NEW.account_id = 'applicant'
      BEGIN SELECT RAISE(ABORT, 'reply failed'); END`);
    const message = reply('该回复也应回滚');
    assert.throws(() => store.reply(actors.manager,original.id,message),/reply failed/);
    assert.equal(count(h,'account_application_replies'),0);
    h.db.exec('DROP TRIGGER fail_application_reply');
    assert.equal(store.reply(actors.manager,original.id,message).application.replies.length,1);
  });

  test(`${type}: revoked handlers lose access and a current manager can recover the application`, t => {
    const h = fixture(t), store = h.stores[type], app = store.submit(actors.applicant,payload(type)).application;
    store.claim(actors.manager,app.id);
    h.db.prepare("UPDATE accounts SET invite_tier = 'ordinary' WHERE id = 'manager'").run();
    status(() => store.get(actors.manager,app.id),403); status(() => store.reply(actors.manager,app.id,reply('无权回复')),403);
    assert.equal(store.get(actors.developer,app.id).application.canClaim,true);
    store.claim(actors.developer,app.id); assert.deepEqual(store.latest(actors.applicant).application.claimedBy,{name:'开发者#3004'});
    assert.equal(store.reply(actors.applicant,app.id,reply('已经恢复处理')).application.replies.length,1);
  });
}

test('sponsorship and management applications have independent rows, threads and request ID ownership', t => {
  const h = fixture(t), id = randomUUID();
  const a = h.stores.sponsorship.submit(actors.applicant,payload('sponsorship',{requestId:id})).application;
  const b = h.stores.management.submit(actors.applicant,payload('management',{requestId:id})).application;
  assert.notEqual(a.id,b.id); assert.equal(notices(h,'manager').length,2);
  h.stores.sponsorship.claim(actors.manager,a.id);
  assert.equal(notices(h,'developer').length,1); assert.equal(notices(h,'developer')[0].application.type,'management');
  assert.equal(h.stores.management.latest(actors.applicant).application.status,'pending');
  assert.equal(count(h,'account_achievements'),0,'neither submission, claiming nor replying unlocks an identity');
});

test('old multiple sponsorships merge into the latest editable row; previous retry IDs and notification links still resolve', t => {
  const h = fixture(t,{legacy:true}), oldId = randomUUID(), latestId = randomUUID(), firstRequest = randomUUID(), latestRequest = randomUUID();
  h.db.exec(`CREATE TABLE account_sponsorships(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('daily_rewards','tournament_rewards','other')),
    idea TEXT NOT NULL,budget TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account_id,request_id));`);
  const insert = h.db.prepare('INSERT INTO account_sponsorships(id,account_id,request_id,kind,idea,budget,created_at) VALUES(?,?,?,?,?,?,?)');
  insert.run(oldId,'applicant',firstRequest,'other','旧申请','100 元',new Date(START - 1000).toISOString());
  insert.run(latestId,'applicant',latestRequest,'other','最新申请','200 元',new Date(START).toISOString());
  for (const id of [oldId,latestId]) h.notifications.create({kind:'sponsorship',recipientName:'管理#3003',title:'旧申请通知',body:'原文',url:'/profile#achievements',eventKey:`sponsorship:${id}`});
  const store = new SponsorshipStore(h.db,{notifications:h.notifications,now:() => START});
  assert.equal(count(h,'account_sponsorships'),1); assert.equal(store.latest(actors.applicant).application.idea,'最新申请');
  assert.equal(store.get(actors.manager,oldId).application.id,latestId);
  assert.equal(store.latest(actors.applicant).application.createdAt,new Date(START - 1000).toISOString());
  assert.equal(notices(h,'manager').length,1); assert.equal(notices(h,'manager')[0].application.id,latestId);
  assert.ok(notices(h,'manager')[0].url.includes(`application=${latestId}`));
  const replay = store.submit(actors.applicant,{requestId:firstRequest,kind:'other',idea:'旧申请',budget:'100 元'});
  assert.equal(replay.replayed,true); assert.equal(replay.application.idea,'最新申请');
  store.claim(actors.manager,oldId);
  store.reply(actors.manager,latestId,reply('旧申请已可继续沟通'));
  assert.equal(store.latest(actors.applicant).application.replies.length,1);
  h.db.prepare('DELETE FROM accounts WHERE id = ?').run('applicant');
  assert.equal(count(h,'account_application_replies'),0); assert.equal(count(h,'account_application_aliases'),0);
});

test('startup kind migration keeps a claimed sponsorship thread and retry receipts usable', t => {
  const h = fixture(t, {legacy:true});
  h.db.exec(`CREATE TABLE account_sponsorships(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,request_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('daily_rewards','tournament_rewards','other')),
    idea TEXT NOT NULL,budget TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account_id,request_id));`);
  const originalStore = new AccountApplicationWorkflow(h.db, {notifications:h.notifications,now:() => START,
    type:'sponsorship',table:'account_sponsorships',kind:'sponsorship',prefix:'sponsorship',title:'原赞助申请',
    fields:['kind','idea','budget'],fail:(message,status,code) => {throw Object.assign(new Error(message),{status,code});},
    formatBody:(_account,values) => values.idea});
  const body = payload('sponsorship'), first = originalStore.submit(actors.applicant,
    {kind:body.kind,idea:body.idea,budget:body.budget},body.requestId).application;
  const alias = h.db.prepare("INSERT INTO account_application_aliases(application_type,old_id,application_id) VALUES('sponsorship',?,?)");
  alias.run(first.id,first.id);
  alias.run('historical-application',first.id);
  originalStore.claim(actors.manager,first.id);
  const response = reply('迁移前已沟通，请保留处理人和回复。');
  originalStore.reply(actors.manager,first.id,response);
  const before = originalStore.latest(actors.applicant).application;
  const tables = ['account_sponsorships','account_application_requests','account_application_aliases','account_application_replies','account_notifications'];
  const snapshot = () => tables.map(table => h.db.prepare(`SELECT rowid,* FROM ${table} ORDER BY rowid`).all());
  const raw = snapshot(), store = new SponsorshipStore(h.db,{notifications:h.notifications,now:() => START});
  assert.deepEqual(snapshot(),raw);
  assert.deepEqual(store.latest(actors.applicant).application,before);
  assert.equal(store.submit(actors.applicant,body).replayed,true);
  assert.equal(store.reply(actors.manager,first.id,response).replayed,true);
  const edited = store.submit(actors.applicant,payload('sponsorship',{kind:'site_operations'})).application;
  assert.equal(edited.id,first.id);
  assert.equal(edited.kind,'site_operations');
  assert.deepEqual(edited.claimedBy,before.claimedBy);
  assert.deepEqual(edited.replies,before.replies);
  assert.equal(store.reply(actors.applicant,first.id,reply('迁移后继续沟通。')).application.replies.length,2);
});
