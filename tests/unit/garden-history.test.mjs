import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { gardenMembers } from '../../lib/garden-members.mjs';
import { reconcileGardenHistory } from '../../lib/garden-history.mjs';

const asOf=Date.parse('2026-10-22T08:00:00Z');
function fixture(t) {
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT,redeemed_invite_id TEXT,created_at TEXT);
    INSERT INTO accounts VALUES('a','甲#1234','invite-a','2026-10-20T00:00:00Z'),('b','乙#1234','invite-b','2026-10-20T00:00:00Z'),('unverified','游客',NULL,'2026-10-20');`);
  const rounds=new Map([[1,{number:1,confirmedAt:'2026-09-27T15:59:59Z',results:[{playerId:'p',finalScore:0}],referees:[{accountId:'b',name:'乙#1234'}]}],
    [2,{number:2,confirmedAt:'2026-09-27T16:00:00Z',results:[{playerId:'p',finalScore:-2}],referees:[{accountId:'b'}]}]]);
  const entry={room:{id:'room',players:[{id:'p',accountId:'a',name:'甲#1234'}],createdAt:'2020-01-01'},players:new Map([['p','甲#1234']]),rounds};
  return {db,rooms:new Map([['room',entry]]),entry};
}
test('missing activity tables are created, settled Beijing days backfilled and earliest origins survive archive removal',t=>{
  const f=fixture(t),original=f.db.prepare('SELECT * FROM accounts ORDER BY id').all();
  const dry=reconcileGardenHistory(f.db,{rooms:f.rooms,asOf,dryRun:true});
  assert.equal(dry.visitDaysAdded,4);assert.equal(dry.originsUpdated,2);
  assert.equal(f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='account_website_visit_days'").get(),undefined);
  const applied=reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});assert.equal(applied.visitDaysAdded,4);
  assert.deepEqual(f.db.prepare('SELECT * FROM accounts ORDER BY id').all(),original,'auth creation and invitation records stay intact');
  const output=gardenMembers(f.db,{asOf});
  assert.equal(output.summary.multiDayVisitors,2);assert.equal(output.members[0].joinedAt,'2026-09-27T15:59:59.000Z');
  const repeated=reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});assert.equal(repeated.visitDaysAdded,0);assert.equal(repeated.originsUpdated,0);
  assert.deepEqual(f.db.prepare('SELECT DISTINCT business_day FROM account_website_visit_days ORDER BY business_day').all().map(x=>x.business_day),['2026-09-27','2026-09-28']);
  assert.equal(f.db.prepare('SELECT source FROM account_garden_origins WHERE account_id=?').get('a').source,'settled_play');
});
test('existing visits and earlier origins are retained and incomplete/future/simulated events never create history',t=>{
  const f=fixture(t);reconcileGardenHistory(f.db,{asOf});
  f.db.prepare('INSERT INTO account_website_visit_days VALUES(?,?)').run('a','2026-09-01');
  f.db.prepare('INSERT INTO account_garden_origins VALUES(?,?,?)').run('a','2026-09-01T01:00:00Z','login');
  f.entry.rounds.set(3,{number:3,confirmedAt:'2026-10-23',results:[{playerId:'p',finalScore:3}]});
  f.entry.rounds.set(4,{number:4,confirmedAt:'bad',results:[{playerId:'p',finalScore:3}]});
  f.entry.rounds.set(5,{number:5,confirmedAt:'2026-09-01',results:[{playerId:'p',finalScore:null}]});
  f.rooms.set('demo',{...f.entry,excluded:true});
  const result=reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});
  assert.equal(result.visitDaysAdded,4);
  const a=gardenMembers(f.db,{rooms:f.rooms,asOf}).members.find(x=>x.id==='a');
  assert.equal(a.joinedAt,'2026-09-01T01:00:00.000Z');assert.equal(a.visitDays,3);assert.equal(a.playDays,2);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_website_visit_days WHERE business_day>?').get('2026-09-28').n,0);
});
test('sessions, retained discussion actions and views trace visits without assigning moderator actions to the voter',t=>{
  const f=fixture(t);f.db.exec(`CREATE TABLE account_sessions(account_id TEXT,created_at TEXT);
    CREATE TABLE discussion_vote_events(voter_identity TEXT,request_mode TEXT,created_at TEXT);
    CREATE TABLE discussion_moderation_logs(actor_name TEXT,original_author TEXT,created_at TEXT);
    CREATE TABLE discussion_topic_viewers(viewer_identity TEXT,last_counted_at INTEGER);
    INSERT INTO account_sessions VALUES('a','2026-09-02'),('a','bad'),('unverified','2026-09-01');
    INSERT INTO discussion_vote_events VALUES('甲#1234','toggle','2026-09-03'),('甲#1234','moderation','2026-09-04');
    INSERT INTO discussion_moderation_logs VALUES('乙#1234','甲#1234','2026-09-04');
    INSERT INTO discussion_topic_viewers VALUES('account:a',${Date.parse('2026-09-05T00:00:00Z')}),('account:unknown',${asOf}),('anonymous',${asOf}),('name:乙#1234',${Date.parse('2026-09-06T00:00:00Z')});`);
  reconcileGardenHistory(f.db,{asOf});
  const visits=id=>f.db.prepare('SELECT business_day FROM account_website_visit_days WHERE account_id=? ORDER BY business_day').all(id).map(x=>x.business_day);
  assert.deepEqual(visits('a'),['2026-09-02','2026-09-03','2026-09-05']);
  assert.deepEqual(visits('b'),['2026-09-04','2026-09-06']);assert.deepEqual(visits('unverified'),[]);
  assert.equal(gardenMembers(f.db,{asOf}).members.find(x=>x.id==='a').joinedAt,'2026-09-01T16:00:00.000Z');
});
test('backfill participates in caller settlement transaction and rolls back atomically',t=>{
  const f=fixture(t);f.db.exec('BEGIN');reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});f.db.exec('ROLLBACK');
  assert.equal(f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='account_website_visit_days'").get(),undefined);
  reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});assert.equal(f.db.prepare('SELECT COUNT(*) n FROM account_website_visit_days').get().n,4);
});


test('same-day later settlements merge persistent page first/last times without inflating visit days',t=>{
  const f=fixture(t);reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});
  f.entry.rounds.set(3,{number:3,confirmedAt:'2026-09-28T09:00:00Z',results:[{playerId:'p',finalScore:1}]});
  const report=reconcileGardenHistory(f.db,{rooms:f.rooms,asOf});
  assert.equal(report.visitDaysAdded,0);assert.equal(report.pageDaysAdded,0);assert.equal(report.pageDaysUpdated,1);
  const page=f.db.prepare("SELECT * FROM account_website_page_days WHERE account_id='a' AND business_day='2026-09-28'").get();
  assert.equal(page.first_seen_at,'2026-09-27T16:00:00.000Z');assert.equal(page.last_seen_at,'2026-09-28T09:00:00.000Z');
  assert.equal(reconcileGardenHistory(f.db,{rooms:f.rooms,asOf}).pageDaysUpdated,0);
  assert.equal(gardenMembers(f.db,{asOf}).members.find(m=>m.id==='a').pageFootprints[0].lastSeenAt,'2026-09-28T09:00:00.000Z');
});
