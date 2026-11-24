import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { DiscussionWorkshopStore, migrateWorkshopCategories, validateWorkshopImage, validateWorkshopPng, WORKSHOP_IMAGE_SLOTS, WORKSHOP_SLOT_RATIOS } from '../../lib/discussion-workshop.mjs';

const author = {token:'workshop-owner',name:'创作者#1000',role:'player'};
const other = {token:'workshop-other',name:'其他园长#1001',role:'player'};
function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type),data]); let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i=0;i<8;i++) crc = crc & 1 ? crc >>> 1 ^ 0xedb88320 : crc >>> 1; }
  const result=Buffer.alloc(data.length+12); result.writeUInt32BE(data.length); bytes.copy(result,4); result.writeUInt32BE((crc ^ 0xffffffff) >>> 0,result.length-4); return result;
}
function png({width=1,height=1,animation=false,pixels=Buffer.alloc(height*(width*4+1))}={}) {
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),
    ...(animation ? [chunk('acTL',Buffer.alloc(8))] : []),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
const dataUrl = bytes => 'data:image/png;base64,'+bytes.toString('base64');
const sized = slot => { const [width,height]=WORKSHOP_SLOT_RATIOS[slot]; return {width,height}; };
const image = (slot='seat') => ({slot,name:'同系列.png',dataUrl:dataUrl(png(sized(slot)))});
const sample = name => readFileSync(new URL(`../fixtures/workshop-images/${name}`,import.meta.url));
const payload = overrides => ({kind:'workshop',workshopCategory:'skin-effect',title:'夜航星河',body:'用一片静态星空，陪每位园长走进下一场比赛。',...overrides});
function fixture(t, options) { const db=new DatabaseSync(':memory:'); t.after(()=>db.close());return {db,store:new DiscussionStore(db,options)}; }

test('workshop categories require a description and accept no images without requiring animal fields', t => {
  const {store}=fixture(t);
  for (const category of ['website-theme','skin-effect','other']) {
    const topic=store.create(author,payload({workshopCategory:category}));
    assert.equal(topic.workshopCategory,category);assert.deepEqual(topic.workshopImages,[]);
    assert.equal(topic.animalId,null);assert.equal(topic.requestType,null);
  }
  for (const changes of [{body:''},{title:''},{workshopCategory:'unknown'},{requestType:'new'},
    {kind:'website',requestType:'new',animalName:'简介',workshopImages:[]}]) {
    assert.throws(()=>store.create(author,payload(changes)),{status:400});
  }
  assert.equal(store.list({kind:'workshop',workshopCategory:'skin-effect'}).total,1);
  assert.equal(store.list({kind:'workshop',workshopCategory:'website-theme'}).total,1);
  const miscellaneous=store.list({kind:'workshop',workshopCategory:'other'});
  assert.equal(miscellaneous.total,1);
  assert.equal(new DiscussionStore(store.db).get(miscellaneous.items[0].id).workshopCategory,'other');
  assert.throws(()=>store.list({workshopCategory:'skin-effect'}),{status:400});
});

test('four optional PNG slots persist as bytes and expose bounded metadata in detail, list and recommendations', t => {
  const {db,store}=fixture(t);
  const topic=store.create(author,payload({workshopImages:WORKSHOP_IMAGE_SLOTS.map(slot=>image(slot))}));
  assert.deepEqual(topic.workshopImages.map(row=>row.slot),WORKSHOP_IMAGE_SLOTS);
  for(const row of topic.workshopImages){
    assert.deepEqual([row.width,row.height],WORKSHOP_SLOT_RATIOS[row.slot]);assert.equal(row.name,'同系列.png');
    assert.equal(row.data,undefined);assert.equal(row.dataUrl,undefined);
    assert.equal(row.url,`/api/discussions/images/${row.id}`);
    assert.deepEqual(Buffer.from(store.workshopImage(row.id).data),png(sized(row.slot)));
    assert.equal(store.workshopImage(row.id).mimeType,'image/png');
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_workshop_images').get().n,4);
  assert.equal(store.list({kind:'workshop'}).items[0].workshopImages.length,4);
  assert.equal(store.list({recommendations:'random'}).recommendations[0].workshopCategory,'skin-effect');
  assert.equal(new DiscussionStore(db).get(topic.id).workshopImages.length,4);
  assert.throws(()=>store.workshopImage('missing'),{status:404});
});

test('image edits preserve omitted slots, reject foreign references, replace atomically, and cascade when removed', t => {
  const {db,store}=fixture(t);
  let topic=store.create(author,payload({workshopImages:[image('seat'),image('champion')]}));
  const originals=topic.workshopImages;
  topic=store.update(topic.id,author,payload({revision:topic.revision,body:'保留原图片，只更新创意说明。'}));
  assert.deepEqual(topic.workshopImages,originals);
  const foreign=store.create(other,payload({workshopImages:[image()]}));
  const before=store.get(topic.id);
  assert.throws(()=>store.update(topic.id,author,payload({revision:topic.revision,workshopImages:[{slot:'seat',id:foreign.workshopImages[0].id}]})),{status:400});
  assert.deepEqual(store.get(topic.id),before,'failed references roll back topic revision and bytes');
  assert.throws(()=>store.update(topic.id,other,payload({revision:topic.revision,workshopImages:[]})),{status:403});
  topic=store.update(topic.id,author,payload({revision:topic.revision,workshopImages:[{slot:'seat',id:originals[0].id},image('leaderboard-short')]}));
  assert.equal(topic.workshopImages.length,2);assert.equal(topic.workshopImages[0].id,originals[0].id);
  assert.throws(()=>store.workshopImage(originals[1].id),{status:404});
  topic=store.update(topic.id,author,payload({revision:topic.revision,workshopCategory:'website-theme'}));
  assert.deepEqual(topic.workshopImages,[]);
  assert.throws(()=>store.workshopImage(originals[0].id),{status:404});
  topic=store.update(topic.id,author,payload({revision:topic.revision,workshopImages:[image('champion')]}));
  store.delete(topic.id,author,{revision:topic.revision});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_workshop_images WHERE topic_id=?').get(topic.id).n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('invalid image submissions are rejected without partially creating or rewriting topics', t => {
  const {db,store}=fixture(t);
  for(const images of [[...WORKSHOP_IMAGE_SLOTS.map(slot=>image(slot)),image()], [image(),image()],
    [{...image(),slot:'unknown'}], [{...image(),dataUrl:'data:image/jpeg;base64,AAAA'}],
    [{...image(),name:'../escape.png'}], [{...image(),dataUrl:dataUrl(png({animation:true}))}]]) {
    assert.throws(()=>store.create(author,payload({workshopImages:images})),{status:400});
    assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_topics').get().n,0);
  }
  for(const workshopCategory of ['website-theme','other']) assert.throws(()=>store.create(author,payload({workshopCategory,workshopImages:[image()]})),{status:400});
  const topic=store.create(author,payload({workshopImages:[image()]}));
  assert.throws(()=>store.update(topic.id,author,payload({revision:topic.revision,workshopImages:[
    {slot:'seat',id:topic.workshopImages[0].id},{slot:'champion',id:topic.workshopImages[0].id}]})),{status:400});
});

test('PNG validation rejects corruption, truncation, oversized images, animation, invalid pixels and forged headers', () => {
  assert.deepEqual(validateWorkshopPng(dataUrl(png())).data,png());
  assert.throws(()=>validateWorkshopPng(dataUrl(sample('still.jpg'))),{status:400});
  const corrupted=png();corrupted[corrupted.length-5]^=1;
  for(const bytes of [corrupted,png().subarray(0,-1),Buffer.concat([png(),Buffer.from('trailing')]),
    png({width:4097,pixels:Buffer.alloc(0)}),png({width:4096,height:4096,pixels:Buffer.alloc(0)}),png({animation:true}),png({pixels:Buffer.from([9,1,2,3,4])}),png({pixels:Buffer.from([0,1])})]) {
    assert.throws(()=>validateWorkshopPng(dataUrl(bytes)),{status:400});
  }
  assert.throws(()=>validateWorkshopPng('data:image/png;base64,'+'A'.repeat(3*1024*1024)),{status:400});
});

test('PNG, JPEG, WebP, GIF and AVIF are sniffed from bytes, stored as-is and served with the real MIME type', t => {
  const {store}=fixture(t);
  const formats={'still.jpg':'image/jpeg','still.webp':'image/webp','lossless.webp':'image/webp','still.gif':'image/gif','still.avif':'image/avif'};
  for(const [name,mime] of Object.entries(formats)) {
    // WeChat often saves JPEGs as .png: the data URL label and name are ignored.
    const bytes=sample(name),topic=store.create(author,payload({title:name,workshopImages:[{slot:'champion',name:'微信图片.png',dataUrl:dataUrl(bytes)}]}));
    const [row]=topic.workshopImages;assert.equal(row.width,64);assert.equal(row.height,36);
    const served=store.workshopImage(row.id);assert.equal(served.mimeType,mime,name);assert.deepEqual(Buffer.from(served.data),bytes);
  }
  for(const name of ['animated.gif','animated.png','animated.webp']) assert.throws(()=>validateWorkshopImage(dataUrl(sample(name)),'champion'),/静态图片/,name);
  for(const name of Object.keys(formats)) {
    const bytes=sample(name);
    for(const broken of [bytes.subarray(0,Math.floor(bytes.length/2)),bytes.subarray(0,24)]) assert.throws(()=>validateWorkshopImage(dataUrl(broken),'champion'),{status:400},name);
  }
  assert.throws(()=>validateWorkshopImage('data:text/html;base64,'+sample('still.jpg').toString('base64'),'champion'),{status:400});
  assert.throws(()=>validateWorkshopImage(dataUrl(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),'champion'),{status:400});
});

test('each slot accepts ratios within 1.5x of its recommendation and explains rejected ratios', () => {
  const fits={seat:[[16,10],[15,14],[24,10]],'leaderboard-long':[[20,3],[40,9],[30,3]],'leaderboard-short':[[10,3],[20,9],[15,3]],champion:[[16,9],[6,5],[8,3]]};
  const misses={seat:[[1,1],[5,2]],'leaderboard-long':[[4,1],[11,1]],'leaderboard-short':[[2,1],[6,1]],champion:[[1,1],[3,1]]};
  for(const slot of WORKSHOP_IMAGE_SLOTS) {
    for(const [width,height] of fits[slot]) assert.equal(validateWorkshopImage(dataUrl(png({width,height})),slot).width,width,slot+' '+width+':'+height);
    for(const [width,height] of misses[slot]) assert.throws(()=>validateWorkshopImage(dataUrl(png({width,height})),slot),/宽高比须在/,slot+' '+width+':'+height);
  }
  assert.throws(()=>validateWorkshopImage(dataUrl(sample('still.jpg')),'leaderboard-long'),/建议 20:3，当前约 1.78:1/);
});

test('a PNG-only change can republish an expired workshop proposal while an unchanged copy cannot', t => {
  let now=Date.parse('2026-10-01');const {store}=fixture(t,{now:()=>now});
  let topic=store.create(author,payload());now+=15*86400000;store.expireTopics();
  topic=store.get(topic.id,author);assert.equal(topic.status,'expired');
  assert.throws(()=>store.update(topic.id,author,payload({revision:topic.revision})),{status:400});
  const revised=store.update(topic.id,author,payload({revision:topic.revision,workshopImages:[image()]}));
  assert.equal(revised.status,'pending');assert.equal(revised.workshopImages.length,1);
});

function downgradeWorkshopCategory(db) {
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql;
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec(schema.replace(/CREATE TABLE\s+"?discussion_workshops"?/,'CREATE TABLE old_workshops').replace(",'other'",''));
  db.exec('INSERT INTO old_workshops(rowid,topic_id,category) SELECT rowid,topic_id,category FROM discussion_workshops; DROP TABLE discussion_workshops; ALTER TABLE old_workshops RENAME TO discussion_workshops; PRAGMA foreign_keys=ON');
}

test('category migration preserves existing images, rowids, dependent foreign keys, indexes and triggers',t=>{
  const {db,store}=fixture(t), topic=store.create(author,payload({workshopImages:[image('seat'),image('champion')]}));
  store.create(other,payload({workshopCategory:'website-theme'}));
  downgradeWorkshopCategory(db);
  db.exec(`CREATE TABLE workshop_child(topic_id TEXT REFERENCES discussion_workshops(topic_id));
    CREATE TABLE workshop_audit(topic_id TEXT);
    CREATE INDEX workshop_custom_index ON discussion_workshops(category,topic_id);
    CREATE TRIGGER workshop_custom_trigger AFTER INSERT ON discussion_workshops BEGIN INSERT INTO workshop_audit VALUES(new.topic_id); END;`);
  db.prepare('INSERT INTO workshop_child VALUES(?)').run(topic.id);
  const rows=db.prepare('SELECT rowid,* FROM discussion_workshops ORDER BY rowid').all();
  const images=db.prepare('SELECT * FROM discussion_workshop_images ORDER BY id').all();
  db.exec('BEGIN');assert.throws(()=>migrateWorkshopCategories(db),/outside a transaction/);db.exec('ROLLBACK');
  new DiscussionWorkshopStore(db);migrateWorkshopCategories(db);
  assert.deepEqual(db.prepare('SELECT rowid,* FROM discussion_workshops ORDER BY rowid').all(),rows);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_workshop_images ORDER BY id').all(),images);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM workshop_child').get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('workshop_custom_index','workshop_custom_trigger')").get().n,2);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const created=store.create(author,payload({workshopCategory:'other'}));
  assert.equal(db.prepare('SELECT topic_id FROM workshop_audit').get().topic_id,created.id);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
});

test('category migration rolls back on foreign key validation failure and restores the caller setting',t=>{
  const {db,store}=fixture(t);store.create(author,payload({workshopImages:[image()]}));
  downgradeWorkshopCategory(db);
  db.exec("PRAGMA foreign_keys=OFF; CREATE TABLE invalid_workshop_child(topic_id TEXT REFERENCES discussion_workshops(topic_id)); INSERT INTO invalid_workshop_child VALUES('missing');");
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql;
  const rows=db.prepare('SELECT rowid,* FROM discussion_workshops').all();
  assert.throws(()=>migrateWorkshopCategories(db),/foreign key validation/);
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshops'").get().sql,schema);
  assert.deepEqual(db.prepare('SELECT rowid,* FROM discussion_workshops').all(),rows);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='discussion_workshops_next'").get().n,0);
});

test('startup expands the deployed topic CHECK and preserves comments, votes, views and adoption records', t => {
  const options={now:()=>Date.parse('2026-10-27T12:00:00Z')};const {db,store}=fixture(t,options);
  const topic=store.create(author,{kind:'website',requestType:'new',title:'既有网站提案',animalName:'已有的一句话说明',body:'已有正文'});
  store.addComment(topic.id,other,{body:'旧留言'});
  const parent=store.get(topic.id).comments[0];store.addComment(topic.id,author,{body:'旧回复',parentId:parent.id});
  store.setVote(topic.id,other,true,'这项原有提案值得支持并且继续保留');
  store.recordView(topic.id,'old-viewer-account');
  store.adopt(topic.id,{...other,canAdoptTopics:true},{revision:topic.revision});
  const oldSchema=db.prepare("SELECT sql FROM sqlite_schema WHERE name='discussion_topics'").get().sql
    .replace(/,\s*'workshop'/g,'').replace(/CREATE TABLE\s+"?discussion_topics"?/,'CREATE TABLE legacy_topics');
  assert.ok(!oldSchema.includes("'workshop'"));
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec(`${oldSchema};INSERT INTO legacy_topics SELECT * FROM discussion_topics;DROP TABLE discussion_topics;ALTER TABLE legacy_topics RENAME TO discussion_topics;`);
  db.exec('PRAGMA foreign_keys=ON');
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(row=>row.name);
  const rows=()=>tables.map(table=>db.prepare(`SELECT * FROM "${table}"`).all().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
  const before=rows();const migrated=new DiscussionStore(db,options);
  assert.deepEqual(rows(),before);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(migrated.get(topic.id).status,'accepted');
  assert.equal(migrated.get(topic.id).comments.length,2);assert.equal(migrated.get(topic.id).viewCount,1);
  assert.equal(migrated.create(author,payload({workshopImages:[image()]})).workshopImages.length,1);
});
