import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,mkdtemp,rm,readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { workPath,repositoryRoot } from '../../tools/maintenance/work-root.mjs';

test('workshop CLI dry-run is byte-preserving, snapshots before schema changes and is safe from a different cwd',async t=>{
  const root=workPath('scratch','tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'workshop-cli-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const file=join(directory,'copy.sqlite'),db=new DatabaseSync(file);new DiscussionStore(db);
  db.exec('PRAGMA foreign_keys=OFF');
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_topics'").get().sql.replaceAll(", 'workshop'",'').replace('CREATE TABLE "discussion_topics"','CREATE TABLE legacy_topics').replace('CREATE TABLE discussion_topics','CREATE TABLE legacy_topics');
  db.exec(schema);db.exec('INSERT INTO legacy_topics SELECT * FROM discussion_topics; DROP TABLE discussion_workshop_images; DROP TABLE discussion_workshops; DROP TABLE discussion_topics; ALTER TABLE legacy_topics RENAME TO discussion_topics;');
  const beforeRows=db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();db.close();
  const digest=async()=>createHash('sha256').update(await readFile(file)).digest('hex');const before=await digest();
  const script=join(repositoryRoot,'tools/maintenance/migrate-discussion-workshop.mjs');
  const run=args=>JSON.parse(execFileSync(process.execPath,[script,'--db',file,...args],{cwd:directory,encoding:'utf8',windowsHide:true}));
  const planned=run(['--dry-run']);assert.equal(planned.dryRun,true);assert.equal(planned.plan.expandTopicConstraint,true);assert.equal(planned.plan.createTables.length,2);assert.equal(await digest(),before);
  const applied=run(['--apply']);assert.deepEqual(applied.foreignKeys,[]);
  const snap=new DatabaseSync(applied.snapshot,{readOnly:true});assert.equal(snap.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='discussion_workshops'").get().n,0);assert.deepEqual(snap.prepare('SELECT * FROM discussion_topics ORDER BY id').all(),beforeRows);snap.close();
  const migrated=new DatabaseSync(file,{readOnly:true});assert.deepEqual(migrated.prepare('SELECT * FROM discussion_topics ORDER BY id').all(),beforeRows);assert.equal(migrated.prepare('PRAGMA quick_check').get().quick_check,'ok');migrated.close();
  assert.deepEqual(run([]).plan,{expandTopicConstraint:false,createTables:[],topics:beforeRows.length});
});
