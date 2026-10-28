import { parseArgs } from 'node:util';
import { resolve, dirname, join, relative, isAbsolute, sep } from 'node:path';
import { existsSync, realpathSync, mkdirSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { migrateTopicConstraints } from '../../lib/discussions.mjs';
import { DiscussionWorkshopStore } from '../../lib/discussion-workshop.mjs';
import { repositoryRoot } from './work-root.mjs';

const {values}=parseArgs({options:{db:{type:'string'},'dry-run':{type:'boolean'},apply:{type:'boolean'}}});
if(!values.db||values.apply&&values['dry-run'])throw new Error('用法：--db <数据库> [--dry-run | --apply]，默认只读');
if(!existsSync(resolve(values.db)))throw new Error('数据库不存在');
const file=realpathSync(resolve(values.db)),dataPath=join(repositoryRoot,'data');
const dataDirectory=existsSync(dataPath)?realpathSync(dataPath):dataPath,inside=relative(dataDirectory,file);
async function listening(port){return new Promise(done=>{const socket=createConnection({host:'127.0.0.1',port});const end=result=>{socket.destroy();done(result);};socket.setTimeout(1500,()=>end(true));socket.once('connect',()=>end(true));socket.once('error',()=>end(false));});}
if(values.apply&&!isAbsolute(inside)&&inside!=='..'&&!inside.startsWith('..'+sep)
  &&(await Promise.all([4173,4174].map(listening))).some(Boolean))throw new Error('主站仍在运行；须人工授权停服，先验证隔离副本');
const db=new DatabaseSync(file,{readOnly:!values.apply});
try{
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='discussion_topics'").get()?.sql;
  if(!schema)throw new Error('目标库缺少议题表');
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('discussion_workshops','discussion_workshop_images','discussion_workshop_archives') ORDER BY name").all().map(row=>row.name);
  const workshopSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='discussion_workshops'").get()?.sql;
  const archiveSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='discussion_workshop_archives'").get()?.sql;
  const plan={expandArchiveSizeConstraint:Boolean(archiveSchema&&!/size\s+BETWEEN\s+22\s+AND\s+20971520/i.test(archiveSchema)),expandTopicConstraint:!schema.includes("'workshop'"),expandWorkshopCategoryConstraint:Boolean(workshopSchema&&!workshopSchema.includes("'other'")),createTables:['discussion_workshops','discussion_workshop_images','discussion_workshop_archives'].filter(name=>!tables.includes(name)),topics:db.prepare('SELECT COUNT(*) n FROM discussion_topics').get().n};
  if(!values.apply)process.stdout.write(JSON.stringify({dryRun:true,file,plan},null,2)+'\n');
  else{
    const directory=join(dirname(file),'backups');mkdirSync(directory,{recursive:true});
    const snapshot=join(directory,`workshop-migration-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}.sqlite`);
    db.exec('PRAGMA busy_timeout=5000');
    try{db.prepare('VACUUM INTO ?').run(snapshot);}catch(error){if(existsSync(snapshot))unlinkSync(snapshot);throw error;}
    migrateTopicConstraints(db);new DiscussionWorkshopStore(db);
    const integrity=db.prepare('PRAGMA quick_check').all(),foreignKeys=db.prepare('PRAGMA foreign_key_check').all();
    if(integrity.some(row=>row.quick_check!=='ok')||foreignKeys.length)throw new Error('迁移后校验失败，保留快照供停服恢复');
    process.stdout.write(JSON.stringify({dryRun:false,file,plan,snapshot,integrity,foreignKeys,
      rollback:'停服后保留现库及WAL/SHM证据，使用snapshot恢复完整数据库与旧后端/页面。见project/docs/operations/runbook.md。'},null,2)+'\n');
  }
}finally{db.close();}
