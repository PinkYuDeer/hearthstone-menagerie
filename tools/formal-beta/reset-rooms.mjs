import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, writeFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import pg from 'pg';
import { deploymentConfig } from './config.mjs';
import { prepareFormalBetaDatabase } from './run.mjs';

export function clearWebsiteRooms(db) {
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
  const exists=name=>tables.includes(name);
  const ids=[...new Set(['rooms','account_match_history'].filter(exists).flatMap(table=>
    db.prepare(`SELECT ${table==='rooms'?'id':'room_id'} AS id FROM ${table}`).all().map(r=>r.id)))];
  const counts={};
  for(const table of ['formal_automation_states','formal_companion_states','formal_companion_sessions','formal_companion_captures','account_match_history']) {
    if(!exists(table)) continue;
    const drop=db.prepare(`DELETE FROM ${table} WHERE room_id=?`);
    counts[table]=ids.reduce((n,id)=>n+Number(drop.run(id).changes),0);
  }
  counts.rooms=exists('rooms')?Number(db.prepare('DELETE FROM rooms').run().changes):0;
  return {roomIds:ids,counts};
}

async function portFree(port) {
  const server=createServer();
  await new Promise((ok,fail)=>{server.once('error',()=>fail(new Error('请先通过正式内测生命周期脚本停止4175/4182服务')));server.listen(port,'127.0.0.1',ok);});
  await new Promise(ok=>server.close(ok));
}

export async function resetFormalRooms() {
  const config=deploymentConfig();
  await portFree(4175);await portFree(4182);
  const file=join(config.dataDirectory,'rooms.json.sqlite');
  if((await lstat(file)).isSymbolicLink()) throw new Error('拒绝链接数据库路径');
  const db=new DatabaseSync(file);
  const backupDirectory=join(config.dataDirectory,'room-reset-backups',new Date().toISOString().replaceAll(/[:.]/g,'-'));
  let pool,client;
  try {
    await mkdir(backupDirectory,{recursive:true});
    await backup(db,join(backupDirectory,'rooms.sqlite'));
    pool=new pg.Pool({connectionString:await prepareFormalBetaDatabase(config),max:1});
    client=await pool.connect();
    await client.query('BEGIN');db.exec('BEGIN IMMEDIATE');
    try {
      const result=clearWebsiteRooms(db),ids=result.roomIds;
      // Retain immutable parser/observation audit data, but invalidate old room
      // bindings, open tasks and queued delivery attempts. Account login lives on.
      await client.query('UPDATE platform_devices SET revoked_at=COALESCE(revoked_at,now()) WHERE room_id=ANY($1::text[])',[ids]);
      await client.query('UPDATE platform_captures SET sealed=true,game_active=false WHERE room_id=ANY($1::text[])',[ids]);
      await client.query("UPDATE platform_tasks SET status='cancelled' WHERE room_id=ANY($1::text[]) AND status='open'",[ids]);
      await client.query('DELETE FROM platform_native_bindings WHERE room_id=ANY($1::text[])',[ids]);
      await client.query('INSERT INTO platform_live_test_deliveries(id) SELECT id FROM platform_outbox WHERE room_id=ANY($1::text[]) ON CONFLICT DO NOTHING',[ids]);
      await client.query('DELETE FROM platform_room_delivery_retries WHERE id IN (SELECT id FROM platform_outbox WHERE room_id=ANY($1::text[]))',[ids]);
      await writeFile(join(backupDirectory,'reset-report.json'),JSON.stringify({at:new Date().toISOString(),counts:result.counts,accountsPreserved:true,observationAuditPreserved:true},null,2));
      await client.query('COMMIT');db.exec('COMMIT');
      return {cleared:result.counts.rooms,accountsPreserved:true,observationAuditPreserved:true,backupDirectory};
    } catch(error) {db.exec('ROLLBACK');await client.query('ROLLBACK');throw error;}
  } finally {client?.release();await pool?.end();db.close();}
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)) {
  if(process.argv.slice(2).join(' ')!=='--apply') throw new Error('仅允许通过受核验的内测重启脚本调用 --apply');
  console.log(JSON.stringify(await resetFormalRooms()));
}
