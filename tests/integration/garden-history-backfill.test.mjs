import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backfillGardenHistory } from '../../scripts/backfill-garden-history.mjs';

test('offline/online-safe history command previews without writes, backs up WAL and applies idempotently',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zoo-history-test-'));
  const path=join(directory,'rooms.sqlite'),writer=new DatabaseSync(path);
  t.after(async()=>{writer.close();await rm(directory,{recursive:true,force:true});});writer.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT,redeemed_invite_id TEXT,created_at TEXT);
    CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT);
    INSERT INTO accounts VALUES('a','测试#1234','invite','2026-10-20');`);
  const room={id:'room',phase:'finished',players:[{id:'p',accountId:'a',name:'测试#1234'}],rounds:[
    {number:1,confirmedAt:'2026-09-27T10:00:00Z',results:[{playerId:'p',finalScore:0}]},
    {number:2,confirmedAt:'2026-09-28T10:00:00Z',results:[{playerId:'p',finalScore:2}]}]};
  writer.prepare('INSERT INTO rooms VALUES(?,?)').run('room',JSON.stringify(room));
  const dry=await backfillGardenHistory(['--db',path,'--dry-run']);assert.equal(dry.dryRun,true);assert.equal(dry.visitDaysAdded,2);
  assert.equal(writer.prepare("SELECT 1 FROM sqlite_master WHERE name='account_website_visit_days'").get(),undefined);
  const result=await backfillGardenHistory(['--db',path,'--apply']);assert.equal(result.visitDaysAdded,2);assert.equal(result.multiDayVisitors,1);
  const saved=JSON.parse(await readFile(join(result.backupDirectory,'report.json'),'utf8'));assert.equal(saved.multiDayPlayers,1);
  const backup=new DatabaseSync(join(result.backupDirectory,'rooms.sqlite'),{readOnly:true});
  try { assert.equal(backup.prepare('SELECT COUNT(*) n FROM rooms').get().n,1);assert.equal(backup.prepare("SELECT 1 FROM sqlite_master WHERE name='account_website_visit_days'").get(),undefined); } finally { backup.close(); }
  const repeated=await backfillGardenHistory(['--db',path]);assert.equal(repeated.visitDaysAdded,0);assert.equal(repeated.originsUpdated,0);
  assert.equal(writer.prepare('SELECT state FROM rooms').get().state,JSON.stringify(room));
  assert.equal(writer.prepare('SELECT created_at FROM accounts').get().created_at,'2026-10-20');
});
