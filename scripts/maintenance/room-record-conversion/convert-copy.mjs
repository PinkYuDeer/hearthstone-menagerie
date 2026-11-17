import assert from 'node:assert/strict';
import { constants, copyFileSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isWithin, liveRoot, backupsRoot, sharedBackupsRoot, legacyBetaDataRoot, legacyBetaV2DataRoot } from '#server/paths.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { convertRoomRecords } from './convert-room-records.mjs';

const targets = [['rooms', 'id'], ['account_match_history', 'room_id']];
const sidecars = ['-wal', '-journal', '-shm'];
const protectedRoots = [liveRoot, backupsRoot, sharedBackupsRoot, legacyBetaDataRoot, legacyBetaV2DataRoot];
function existing(path) {
  try { return lstatSync(path, { bigint: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}
function copySource(path) {
  const info = existing(path);
  assert.ok(info?.isFile() && info.nlink === 1n && relative(path, realpathSync(path)) === '', '源必须是独立的 SQLite 普通副本');
  for (const suffix of sidecars) {
    const side = existing(path + suffix);
    assert.ok(!side || side.isFile() && side.nlink === 1n && (suffix === '-shm' || side.size === 0n), `源副本有活动或不安全的 ${suffix} 文件`);
  }
  return [info.ino, info.size, info.mtimeNs];
}
export function unusedCopyPath(path) {
  assert.ok(!protectedRoots.some(root => isWithin(root, path)), '输出不能位于运行库或备份目录');
  const parent = dirname(path);
  assert.equal(relative(parent, realpathSync(parent)), '', '输出目录不能经过链接');
  assert.ok(![path, ...sidecars.map(suffix => path + suffix)].some(existing), '输出已存在；不会覆盖');
}

function savedScores(games) {
  const summary = { rows: 0, finalScore: 0 };
  for (const round of games ?? []) {
    const rows = Array.isArray(round.results) ? round.results : [];
    for (const row of [...rows, round.godResult]) {
      if (!Number.isFinite(row?.finalScore)) continue;
      summary.rows++;
      summary.finalScore += row.finalScore;
    }
  }
  return summary;
}

const TERMINAL = ['finished', 'disbanded'];
/** A room still in progress is closed as unfinished: beta keeps no compatibility for an old live game. */
function closeUnfinished(room, now) {
  if (room.meta == null || TERMINAL.includes(room.meta.phase)) return false;
  room.meta = { ...room.meta, phase: 'finished', closedIncomplete: { at: now.toISOString(), reason: '数据转换：未完赛房间关闭归档' } };
  room.current = room.current == null ? room.current : { records: room.current.records };
  return true;
}

/** The record conversion of every room row in this open database, inside the caller's transaction. */
export function convertRecordRows(db, { now = new Date() } = {}) {
  const repository = createObservationRepository({ db }), view = repository.begin();
  const convertedBoards = new Map(), tables = [], references = [], discarded = [], updates = [];
  for (const [table, key] of targets) {
    const summary = { table, rows: 0, changedRows: 0, sections: 0, deferredAttempts: 0, changes: {},
      savedScores: { before: { rows: 0, finalScore: 0 }, after: { rows: 0, finalScore: 0 } } };
    for (const row of db.prepare(`SELECT ${key} AS id, state FROM ${table} ORDER BY ${key}`).iterate()) {
      const input = JSON.parse(row.state), label = `${table}:${row.id}`;
      assert.equal(input.id, row.id, `${label}: room identity differs from its key`);
      const converted = convertRoomRecords(input, { sourceView: view, label, convertedBoards });
      if (table === 'rooms' && closeUnfinished(converted.room, now)) {
        converted.changes.closed = 1; converted.changed = true;
      }
      const before = savedScores(Object.hasOwn(input, 'rounds') ? input.rounds : input.games);
      const after = savedScores(converted.room.games);
      assert.deepEqual(after, before, `${label}: saved archived scores changed`);
      for (const [side, scores] of Object.entries({ before, after })) {
        summary.savedScores[side].rows += scores.rows;
        summary.savedScores[side].finalScore += scores.finalScore;
      }
      summary.rows++;
      summary.sections += converted.sections;
      summary.deferredAttempts += converted.deferredAttempts;
      for (const [name, count] of Object.entries(converted.changes)) summary.changes[name] = (summary.changes[name] ?? 0) + count;
      discarded.push(...converted.discarded);
      references.push(...converted.references);
      if (converted.changed) {
        summary.changedRows++;
        updates.push({ table, key, id: row.id, state: JSON.stringify(converted.room) });
      }
    }
    tables.push(summary);
  }
  view.commit();
  repository.persistReferences(references);
  for (const { table, key, id, state } of updates) {
    assert.equal(db.prepare(`UPDATE ${table} SET state = ? WHERE ${key} = ?`).run(state, id).changes, 1);
  }
  const observationDocuments = db.prepare('SELECT COUNT(*) AS count FROM room_observation_sources').get().count;
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  return { tables, changedRows: updates.length, changedIds: updates.map(row => `${row.table}:${row.id}`),
    observationReferences: references.length, observationDocuments, discarded };
}

/** Diagnostic path for replay only. Always writes a newly copied file; never opens the source in SQLite. */
export function convertRoomRecordsCopy(sourcePath, destinationPath) {
  const source = resolve(sourcePath), database = resolve(destinationPath);
  const before = copySource(source);
  assert.ok(!protectedRoots.some(root => isWithin(root, source)), '从独立的原始副本转换，不直接读取运行库或备份目录');
  unusedCopyPath(database);
  copyFileSync(source, database, constants.COPYFILE_EXCL);
  const created = existing(database);
  let report;
  try {
    const db = new DatabaseSync(database);
    try {
      db.exec('PRAGMA journal_mode=DELETE; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
      try {
        report = convertRecordRows(db);
        assert.deepEqual(copySource(source), before, '源副本在转换期间变化');
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* keep the conversion error */ }
        throw error;
      }
    } finally { db.close(); }
  } catch (error) {
    // Never remove a replacement created by another process while conversion failed.
    const rejected = existing(database);
    if (rejected?.isFile() && rejected.nlink === 1n && rejected.ino === created.ino
      && rejected.dev === created.dev && rejected.birthtimeNs === created.birthtimeNs) unlinkSync(database);
    throw error;
  }
  const { changedIds: _ids, ...summary } = report;
  return { format: 'zoo-room-records-copy-v1', source, database, ...summary };
}
