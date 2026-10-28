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
  db.exec(schema);db.exec('INSERT INTO legacy_topics SELECT * FROM discussion_topics; DROP TABLE discussion_workshop_archives; DROP TABLE discussion_workshop_images; DROP TABLE discussion_workshops; DROP TABLE discussion_topics; ALTER TABLE legacy_topics RENAME TO discussion_topics;');
  const beforeRows=db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();db.close();
  const digest=async()=>createHash('sha256').update(await readFile(file)).digest('hex');const before=await digest();
  const script=join(repositoryRoot,'tools/maintenance/migrate-discussion-workshop.mjs');
  const run=args=>JSON.parse(execFileSync(process.execPath,[script,'--db',file,...args],{cwd:directory,encoding:'utf8',windowsHide:true}));
  const planned=run(['--dry-run']);assert.equal(planned.dryRun,true);assert.equal(planned.plan.expandTopicConstraint,true);assert.equal(planned.plan.createTables.length,3);assert.ok(planned.plan.createTables.includes('discussion_workshop_archives'));assert.equal(await digest(),before);
  const applied=run(['--apply']);assert.deepEqual(applied.foreignKeys,[]);
  const snap=new DatabaseSync(applied.snapshot,{readOnly:true});assert.equal(snap.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='discussion_workshops'").get().n,0);assert.deepEqual(snap.prepare('SELECT * FROM discussion_topics ORDER BY id').all(),beforeRows);snap.close();
  const migrated=new DatabaseSync(file,{readOnly:true});assert.deepEqual(migrated.prepare('SELECT * FROM discussion_topics ORDER BY id').all(),beforeRows);assert.equal(migrated.prepare('PRAGMA quick_check').get().quick_check,'ok');migrated.close();
  assert.deepEqual(run([]).plan,{expandTopicConstraint:false,expandWorkshopCategoryConstraint:false,createTables:[],topics:beforeRows.length});
});

test('workshop CLI upgrades existing categories with a recoverable snapshot while preserving image bytes',async t=>{
  const root=workPath('scratch','tests');await mkdir(root,{recursive:true});const directory=await mkdtemp(join(root,'workshop-category-cli-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const file=join(directory,'copy.sqlite'),db=new DatabaseSync(file),store=new DiscussionStore(db);
  const topic=store.create({token:'author',name:'工坊作者#1000',role:'player'},{kind:'workshop',workshopCategory:'skin-effect',title:'已有皮肤提案',body:'保留既有图片和分类。'});
  const image=Buffer.from('existing-image-bytes');
  db.prepare('INSERT INTO discussion_workshop_images VALUES(?,?,?,?,?,?,?,?)').run('old-image',topic.id,'seat','原图.png',1,1,'old-digest',image);
  db.exec('DROP TABLE discussion_workshop_archives');
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql;
  db.exec('PRAGMA foreign_keys=OFF');db.exec(schema.replace(/CREATE TABLE\s+"?discussion_workshops"?/,'CREATE TABLE old_workshops').replace(",'other'",''));
  db.exec('INSERT INTO old_workshops SELECT * FROM discussion_workshops; DROP TABLE discussion_workshops; ALTER TABLE old_workshops RENAME TO discussion_workshops;');db.close();
  const script=join(repositoryRoot,'tools/maintenance/migrate-discussion-workshop.mjs');
  const run=args=>JSON.parse(execFileSync(process.execPath,[script,'--db',file,...args],{cwd:directory,encoding:'utf8',windowsHide:true}));
  const digest=async()=>createHash('sha256').update(await readFile(file)).digest('hex'),before=await digest();
  const plan=run(['--dry-run']).plan;assert.equal(plan.expandWorkshopCategoryConstraint,true);assert.deepEqual(plan.createTables,['discussion_workshop_archives']);assert.equal(await digest(),before);
  const applied=run(['--apply']);assert.equal(applied.plan.expandTopicConstraint,false);assert.deepEqual(applied.foreignKeys,[]);
  const snap=new DatabaseSync(applied.snapshot,{readOnly:true});assert.doesNotMatch(snap.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql,/'other'/);assert.deepEqual(Buffer.from(snap.prepare('SELECT data FROM discussion_workshop_images').get().data),image);snap.close();
  const migrated=new DatabaseSync(file);assert.match(migrated.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql,/'other'/);assert.deepEqual(Buffer.from(migrated.prepare('SELECT data FROM discussion_workshop_images').get().data),image);
  assert.equal(migrated.prepare('SELECT COUNT(*) n FROM discussion_workshop_archives').get().n,0);assert.equal(migrated.prepare('PRAGMA quick_check').get().quick_check,'ok');assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(),[]);migrated.close();
  assert.equal(run([]).plan.expandWorkshopCategoryConstraint,false);
});
