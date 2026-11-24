import { randomUUID } from 'node:crypto';
import { TournamentError } from './tournament.mjs';
import { workshopArchiveInput, WORKSHOP_MAX_ARCHIVE_BYTES } from './discussion-workshop-archive.mjs';
import { validateWorkshopImage, workshopImageFormat } from './discussion-workshop-image.mjs';
export { validateWorkshopImage, validateWorkshopPng, WORKSHOP_MAX_IMAGE_BYTES, WORKSHOP_SLOT_RATIOS } from './discussion-workshop-image.mjs';

export const WORKSHOP_CATEGORIES = Object.freeze(['website-theme', 'skin-effect', 'other']);
export const WORKSHOP_IMAGE_SLOTS = Object.freeze(['seat', 'leaderboard-long', 'leaderboard-short', 'champion']);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = message => { throw new TournamentError(message, 400); };
export function workshopInput(payload, kind) {
  if (kind !== 'workshop') {
    if (payload.workshopCategory != null || payload.workshopImages != null || payload.workshopArchive != null) fail('只有创意工坊议题可以指定创意分类和附件');
    return null;
  }
  if (!WORKSHOP_CATEGORIES.includes(payload.workshopCategory)) fail('请选择网站主题、皮肤特效或其他');
  if (payload.workshopCategory !== 'website-theme' && payload.workshopArchive != null) fail('只有网站主题分类可以上传 ZIP');
  const archive = workshopArchiveInput(payload.workshopArchive);
  if (payload.workshopImages === undefined) return { category:payload.workshopCategory, images:undefined, archive };
  if (!Array.isArray(payload.workshopImages) || payload.workshopImages.length > 4) fail('同系列创意图片最多上传 4 张');
  if (payload.workshopCategory !== 'skin-effect' && payload.workshopImages.length) fail('只有皮肤特效分类可以上传皮肤图片');
  const used = new Set(), ids = new Set();
  const images = payload.workshopImages.map(image => {
    if (!image || typeof image !== 'object' || Array.isArray(image) || !WORKSHOP_IMAGE_SLOTS.includes(image.slot) || used.has(image.slot)) fail('创意图片位置无效或重复');
    used.add(image.slot);
    if (image.id !== undefined) {
      if (typeof image.id !== 'string' || !idPattern.test(image.id) || image.dataUrl !== undefined || ids.has(image.id)) fail('已有创意图片编号无效或重复');
      ids.add(image.id);
      return { slot:image.slot,id:image.id };
    }
    const name = image.name === undefined ? '创意图片' : image.name;
    if (typeof name !== 'string' || !name.trim() || [...name].length > 120 || /[\x00-\x1f\x7f\/\\]/.test(name)) fail('创意图片文件名无效');
    return { slot:image.slot, name:name.trim(), ...validateWorkshopImage(image.dataUrl, image.slot) };
  });
  return { category:payload.workshopCategory, images, archive };
}

// Expand only the category CHECK, preserving original rows, child image foreign
// keys, rowids and custom indexes/triggers. Server startup takes a snapshot first.
export function migrateWorkshopCategories(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='discussion_workshops'").get()?.sql;
  if (!sql || sql.includes("'other'")) return;
  if (db.isTransaction) throw new Error('Workshop category migration must run outside a transaction');
  const category = /\bcategory\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*category\s+IN\s*\(([^)]*)\)\s*\)/i;
  if (!category.test(sql)) throw new Error('Unsupported workshop category constraint');
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (foreignKeys) db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='discussion_workshops' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
      const next = sql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?discussion_workshops["`\]]?/i,'CREATE TABLE discussion_workshops_next')
        .replace(category, (_match, values) => `category TEXT NOT NULL CHECK(category IN (${values},'other'))`);
      db.exec(next);
      const columns = db.prepare('PRAGMA table_info(discussion_workshops)').all().map(row => '"' + row.name.replaceAll('"','""') + '"').join(',');
      db.exec(`INSERT INTO discussion_workshops_next(rowid,${columns}) SELECT rowid,${columns} FROM discussion_workshops;
        DROP TABLE discussion_workshops; ALTER TABLE discussion_workshops_next RENAME TO discussion_workshops;`);
      for (const object of objects) db.exec(object.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Workshop migration failed foreign key validation');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys=ON'); }
}

// Expand the existing 8 MiB CHECK after the caller has taken its snapshot.
export function migrateWorkshopArchiveLimit(db) {
  const table = 'discussion_workshop_archives';
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)?.sql;
  if (!sql || /size\s+BETWEEN\s+22\s+AND\s+20971520/i.test(sql)) return;
  const constraint = /size\s+BETWEEN\s+22\s+AND\s+8388608/i;
  if (!constraint.test(sql)) throw new Error('Unsupported workshop archive size constraint');
  if (db.isTransaction) throw new Error('Workshop archive migration must run outside a transaction');
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (foreignKeys) db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const objects = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL").all(table);
      const next = sql.replace(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`\[]?discussion_workshop_archives["`\]]?/i,'CREATE TABLE discussion_workshop_archives_next')
        .replace(constraint,'size BETWEEN 22 AND '+WORKSHOP_MAX_ARCHIVE_BYTES);
      db.exec(next);
      const columns = db.prepare('PRAGMA table_info(discussion_workshop_archives)').all().map(row => '"' + row.name.replaceAll('"','""') + '"').join(',');
      db.exec('INSERT INTO discussion_workshop_archives_next(rowid,'+columns+') SELECT rowid,'+columns+' FROM discussion_workshop_archives; DROP TABLE discussion_workshop_archives; ALTER TABLE discussion_workshop_archives_next RENAME TO discussion_workshop_archives;');
      for (const object of objects) db.exec(object.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Workshop archive migration failed foreign key validation');
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { if (foreignKeys) db.exec('PRAGMA foreign_keys=ON'); }
}

export class DiscussionWorkshopStore {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS discussion_workshops (
      topic_id TEXT PRIMARY KEY REFERENCES discussion_topics(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('website-theme','skin-effect','other')));
    CREATE TABLE IF NOT EXISTS discussion_workshop_images (
      id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES discussion_workshops(topic_id) ON DELETE CASCADE,
      slot TEXT NOT NULL CHECK(slot IN ('seat','leaderboard-long','leaderboard-short','champion')),
      name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, sha256 TEXT NOT NULL, data BLOB NOT NULL,
      UNIQUE(topic_id,slot));
    CREATE TABLE IF NOT EXISTS discussion_workshop_archives (
      id TEXT PRIMARY KEY, topic_id TEXT NOT NULL UNIQUE REFERENCES discussion_workshops(topic_id) ON DELETE CASCADE,
      name TEXT NOT NULL, size INTEGER NOT NULL CHECK(size BETWEEN 22 AND ${WORKSHOP_MAX_ARCHIVE_BYTES}),
      sha256 TEXT NOT NULL, data BLOB NOT NULL CHECK(length(data)=size));`);
    migrateWorkshopCategories(db);
    migrateWorkshopArchiveLimit(db);
  }
  metadata(topicId) {
    const category = this.db.prepare('SELECT category FROM discussion_workshops WHERE topic_id=?').get(topicId)?.category;
    if (!category) return {};
    const archive = this.db.prepare('SELECT id,name,size FROM discussion_workshop_archives WHERE topic_id=?').get(topicId);
    return { workshopCategory:category, workshopArchive:archive ? {...archive,url:`/api/discussions/archives/${archive.id}`} : null,
      workshopImages:this.db.prepare('SELECT id,slot,name,width,height FROM discussion_workshop_images WHERE topic_id=? ORDER BY slot').all(topicId)
      .sort((a,b) => WORKSHOP_IMAGE_SLOTS.indexOf(a.slot) - WORKSHOP_IMAGE_SLOTS.indexOf(b.slot))
      .map(row => ({...row,url:`/api/discussions/images/${row.id}`})) };
  }
  unchanged(topicId, input) {
    const category = this.db.prepare('SELECT category FROM discussion_workshops WHERE topic_id=?').get(topicId)?.category;
    if (!input) return !category;
    if (input.category !== category) return false;
    const existing = this.db.prepare('SELECT id,slot,sha256,name FROM discussion_workshop_images WHERE topic_id=?').all(topicId);
    const imagesUnchanged = input.images === undefined || existing.length === input.images.length && input.images.every(image => existing.some(row => row.slot === image.slot
      && (image.id ? row.id === image.id : row.sha256 === image.sha256 && row.name === image.name)));
    const archive = this.db.prepare('SELECT id,sha256,name FROM discussion_workshop_archives WHERE topic_id=?').get(topicId);
    const archiveUnchanged = input.archive === undefined || (input.archive === null ? !archive : archive
      && (input.archive.id ? archive.id === input.archive.id : archive.sha256 === input.archive.sha256 && archive.name === input.archive.name));
    return Boolean(imagesUnchanged && archiveUnchanged);
  }
  save(topicId, input) {
    if (!input) { this.db.prepare('DELETE FROM discussion_workshops WHERE topic_id=?').run(topicId); return; }
    const existing = this.db.prepare('SELECT category FROM discussion_workshops WHERE topic_id=?').get(topicId);
    const images = input.images ?? (existing?.category === input.category && input.category === 'skin-effect' ? null : []);
    const retained = images?.map(image => {
      if (!image.id) return image;
      const row = this.db.prepare('SELECT * FROM discussion_workshop_images WHERE id=? AND topic_id=?').get(image.id,topicId);
      if (!row) fail('只能保留当前议题已有的创意图片');
      return {...row,slot:image.slot};
    });
    const archive = input.category === 'website-theme' ? input.archive === undefined
      ? existing?.category === input.category ? undefined : null : input.archive : null;
    const retainedArchive = archive?.id ? this.db.prepare('SELECT * FROM discussion_workshop_archives WHERE id=? AND topic_id=?').get(archive.id,topicId) : archive;
    if (archive?.id && !retainedArchive) fail('只能保留当前议题已有的 ZIP');
    this.db.prepare(`INSERT INTO discussion_workshops(topic_id,category) VALUES (?,?)
      ON CONFLICT(topic_id) DO UPDATE SET category=excluded.category`).run(topicId,input.category);
    if (retained) {
      this.db.prepare('DELETE FROM discussion_workshop_images WHERE topic_id=?').run(topicId);
      const insert = this.db.prepare('INSERT INTO discussion_workshop_images(id,topic_id,slot,name,width,height,sha256,data) VALUES (?,?,?,?,?,?,?,?)');
      for (const image of retained) insert.run(image.id ?? randomUUID(),topicId,image.slot,image.name,image.width,image.height,image.sha256,image.data);
    }
    if (archive !== undefined) {
      this.db.prepare('DELETE FROM discussion_workshop_archives WHERE topic_id=?').run(topicId);
      if (retainedArchive) this.db.prepare('INSERT INTO discussion_workshop_archives(id,topic_id,name,size,sha256,data) VALUES (?,?,?,?,?,?)')
        .run(retainedArchive.id ?? randomUUID(),topicId,retainedArchive.name,retainedArchive.size,retainedArchive.sha256,retainedArchive.data);
    }
  }
  image(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new TournamentError('创意图片不存在',404);
    const row = this.db.prepare('SELECT data,name FROM discussion_workshop_images WHERE id=?').get(id);
    if (!row) throw new TournamentError('创意图片不存在',404);
    const format = workshopImageFormat(row.data);
    return {data:row.data,mimeType:format.mime,extension:format.extension,name:row.name};
  }
  archive(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new TournamentError('ZIP 文件不存在',404);
    const row = this.db.prepare('SELECT data,name FROM discussion_workshop_archives WHERE id=?').get(id);
    if (!row) throw new TournamentError('ZIP 文件不存在',404);
    return {data:row.data,mimeType:'application/zip',name:row.name};
  }
}
