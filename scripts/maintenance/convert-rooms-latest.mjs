#!/usr/bin/env node
/**
 * Stage 10 one-time conversion of saved rooms to the latest shape
 * (docs/records/archive/2026-11/beta-new-engine-20261107/10-data-conversion.md, task 3).
 *
 * - Numeric animal ids become animalKey everywhere in a saved room (current, rounds[],
 *   betaGameAttempts[]); the God's own catalog number is dropped (the God row has no animal).
 * - Workflow/confirmation version switches are removed; `rulesVersion` stays as the record label.
 * - Table B "delete" leaves are removed from the live `current` and room record only; archived
 *   rounds and attempts keep their other old fields untouched.
 * - Finished rooms are restored as-is by the engine (no re-projection), so their saved projection
 *   fields stay and only have their identities converted. Unfinished rooms are closed as
 *   incomplete without converting their skill records.
 * - Saved scores are never recalculated; the report compares score sums before and after.
 *
 * Default is a dry run. `--apply` snapshots the database with VACUUM INTO, checks the snapshot,
 * then writes every change in one transaction (any failure rolls everything back).
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAnimalKey } from '#server/engine/rules/ruleset.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';
const ANIMAL_KEYS = Object.freeze(loadAllAnimals().map(animal => animal.key));
import { backupsRoot, logsRoot } from '#server/paths.mjs';
import { restoreKnownAssistantReferees } from '#server/migrations/assistant-referees.mjs';
import { convertRecordRows, convertRoomRecordsCopy, unusedCopyPath } from '#scripts/maintenance/room-record-conversion/convert-copy.mjs';

export { convertRoomRecords } from '#scripts/maintenance/room-record-conversion/convert-room-records.mjs';
export { convertRoomRecordsCopy } from '#scripts/maintenance/room-record-conversion/convert-copy.mjs';

const USAGE = 'node scripts/maintenance/convert-rooms-latest.mjs --db <website.sqlite> [--dry-run | --apply]\n'
  + '诊断副本：--db <原始独立副本> --records-copy-to <新副本> --report <报告.json>（不关闭房间，attempt 延至任务 6）';
const TABLES = Object.freeze([{ name: 'rooms', id: 'id' }, { name: 'account_match_history', id: 'room_id' }]);
const RENAMED = Object.freeze({ roleId: 'animalKey', borrowedRoleId: 'borrowedAnimalKey', copiedRoleId: 'copiedAnimalKey',
  effectiveRoleId: 'effectiveAnimalKey', expectedRoleId: 'expectedAnimalKey', notificationRoleId: 'notificationAnimalKey',
  targetRoleId: 'targetAnimalKey', fromRoleId: 'fromAnimalKey', toRoleId: 'toAnimalKey' });
const RENAMED_LISTS = Object.freeze({ sourceRoleIds: 'sourceAnimalKeys', allowedAnimalRoleIds: 'allowedAnimalKeys' });
// Key renames in record-shape rooms, values kept. They run after the record step, which still reads the old names.
const RENAMED_FIELDS = Object.freeze({ legacyRequestId: 'anchorUseId', ghost: 'corpse' });
const SAVED_COMMANDS = new Set(['bind_formal_fox_opponent', 'record_formal_upgrade_affordability',
  'review_formal_upgrade_affordability', 'review_formal_execution_penalty']);
const VERSION_FIELDS = new Set(['draftWorkflowVersion', 'executionWorkflowVersion', 'rulesVersionAssignment']);
const SETTINGS_VERSIONS = ['godWorkflowVersion', 'draftWorkflowVersion', 'pregameConfirmationVersion',
  'postgameConfirmationVersion', 'animalRulesVersion'];
// Table B "delete" leaves (docs/records/testing/room-commands-20261107-tables.md).
const CURRENT_DELETE = ['autoWinnerId', 'pufferfishAdditionalEliminations', 'pufferfishAutomaticEliminations',
  'pufferfishEffectSignature', 'pufferfishEndedRound', 'pufferfishEventId', 'pufferfishLivingPlayerIds',
  'pufferfishPlayerId', 'pufferfishReversed', 'pufferfishSurvivingPlayerIds'];
const SKILL_DELETE = ['effectiveRoleId', 'executionConfirmed', 'executionStatus', 'runtimeEffectSignature', 'lionSelection',
  'lionTargetState', 'lionTargetId', 'lionTargetReason', 'executionEliminationId', 'ingestFoxSuspended', 'ingestLionSuspended'];
const PENALTY_DELETE = ['suppressedByAssessment', 'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget'];
const COMPANION_DELETE = ['ingest', 'foxBindingsRejected', 'godBindingRejected'];

const own = (value, key) => !!value && typeof value === 'object' && Object.hasOwn(value, key);
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);

class Changes {
  constructor() { this.counts = {}; }
  add(label, count = 1) { this.counts[label] = (this.counts[label] ?? 0) + count; }
  merge(other) { for (const [label, count] of Object.entries(other.counts)) this.add(label, count); }
  get total() { return Object.values(this.counts).reduce((sum, count) => sum + count, 0); }
}

function animalKey(value, path) {
  if (value == null || isAnimalKey(value)) return value;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (Number.isInteger(number) && number >= 1 && number <= ANIMAL_KEYS.length) return ANIMAL_KEYS[number - 1];
  throw new Error(`无法转换的动物编号：${path} = ${JSON.stringify(value)}`);
}

function deleteKeys(object, keys, label, changes) {
  if (!plain(object)) return;
  for (const key of keys) if (own(object, key)) { delete object[key]; changes.add(`${label}.${key}`); }
}

/** Table B delete leaves and version switches of the live room record (not archives). */
function dropLiveLeaves(room, changes, { keepSkills = false } = {}) {
  if (own(room, 'workflowVersion')) { delete room.workflowVersion; changes.add('version.workflowVersion'); }
  deleteKeys(room.settings, SETTINGS_VERSIONS, 'version.settings', changes);
  deleteKeys(room.formalCompanion, COMPANION_DELETE, 'delete.formalCompanion', changes);
  const current = room.current;
  if (!plain(current)) return;
  deleteKeys(current, CURRENT_DELETE, 'delete.current', changes);
  for (const skill of !keepSkills && Array.isArray(current.skills) ? current.skills : []) {
    deleteKeys(skill, SKILL_DELETE, 'delete.skills', changes);
    deleteKeys(skill?.collaboration, ['waivedReason', 'factWindowClosure'], 'delete.collaboration', changes);
    deleteKeys(skill?.foxWindow, ['targetIds'], 'delete.foxWindow', changes);
  }
  deleteKeys(current.ingestSettlementLedger, ['conflicts'], 'delete.ingestSettlementLedger', changes);
  deleteKeys(current.ingestCombatLedger, ['evaluations', 'rawEvaluations'], 'delete.ingestCombatLedger', changes);
  deleteKeys(current.ingestCombatLedger?.proof, ['ruleTerminalRound'], 'delete.ingestCombatLedger.proof', changes);
  for (const key of ['formalExecutionEvidence', 'formalUpgradeAssessments'])
    for (const row of Array.isArray(current[key]) ? current[key] : []) deleteKeys(row, ['currentIngestEvidence'], `delete.${key}`, changes);
  for (const row of Array.isArray(current.formalExecutionPenalties) ? current.formalExecutionPenalties : [])
    deleteKeys(row, PENALTY_DELETE, 'delete.formalExecutionPenalties', changes);
}

/** The old `ruleVersion` alias becomes `rulesVersion` in every round record that carries it. */
function rulesVersionAlias(record, changes) {
  if (!plain(record) || !own(record, 'ruleVersion')) return;
  if (record.rulesVersion == null && record.ruleVersion != null) record.rulesVersion = String(record.ruleVersion);
  delete record.ruleVersion;
  changes.add('version.ruleVersion');
}

/** Pure identity/version rewrite of any saved room subtree. */
function rewrite(node, path, changes, skip) {
  if (skip(path)) return node;
  if (Array.isArray(node)) return node.map((item, index) => rewrite(item, `${path}[${index}]`, changes, skip));
  if (!plain(node)) return node;
  const entries = [];
  // A God row's roleId is the God seat itself, numbered after the last animal of its rules version (21 in 0930, 35 now);
  // the animal the God used is borrowedRoleId.
  const godRow = /\.(?:god|godResult)$/.test(path);
  for (const [key, value] of Object.entries(node)) {
    const at = `${path}.${key}`;
    if (VERSION_FIELDS.has(key)) { changes.add(`version.${key}`); continue; }
    if (key === 'roleId' && godRow) { changes.add('identity.godCatalogId'); continue; }
    if (Object.hasOwn(RENAMED, key)) {
      entries.push([RENAMED[key], animalKey(value, at), key]); changes.add(`identity.${key}`); continue;
    }
    if (Object.hasOwn(RENAMED_LISTS, key)) {
      entries.push([RENAMED_LISTS[key], Array.isArray(value) ? value.map((item, index) => animalKey(item, `${at}[${index}]`)) : value, key]);
      changes.add(`identity.${key}`); continue;
    }
    if ((key === 'picks' || key === 'bans') && plain(value)) {
      const next = {};
      for (const [playerId, choice] of Object.entries(value)) {
        const converted = Array.isArray(choice) ? choice.map((item, index) => animalKey(item, `${at}.${playerId}[${index}]`))
          : plain(choice) ? rewrite(choice, `${at}.${playerId}`, changes, skip) : animalKey(choice, `${at}.${playerId}`);
        if (JSON.stringify(converted) !== JSON.stringify(choice)) changes.add(`identity.${key}`);
        next[playerId] = converted;
      }
      entries.push([key, next]); continue;
    }
    entries.push([key, rewrite(value, at, changes, skip)]);
  }
  const result = {};
  for (const [key, value, from] of entries) {
    if (Object.hasOwn(result, key) && JSON.stringify(result[key]) !== JSON.stringify(value))
      throw new Error(`新旧字段取值冲突：${path}.${key}（来自 ${from ?? key}）`);
    result[key] = value;
  }
  return result;
}

/** Renames the keys in RENAMED_FIELDS anywhere in a record-shape room; values are kept. */
function renameFields(node, changes, path = 'room') {
  // Discarded attempts are an archive no code reads; they stay as saved.
  if (path === 'room.meta.discardedAttempts') return node;
  if (/^room\.(?:current|games)\.records\.decisions\.ruleHistory\.type$/.test(path) && SAVED_COMMANDS.has(node)) {
    changes.add('command.' + node);
    return node.replace('_formal_', '_');
  }
  if (Array.isArray(node)) return node.map(item => renameFields(item, changes, path));
  if (!plain(node)) return node;
  const result = {};
  for (const [key, value] of Object.entries(node)) {
    const name = Object.hasOwn(RENAMED_FIELDS, key) ? RENAMED_FIELDS[key] : key;
    if (name !== key) changes.add(`field.${key}`);
    if (Object.hasOwn(result, name)) throw new Error(`新旧字段同时存在：${key} 与 ${name}`);
    result[name] = renameFields(value, changes, `${path}.${key}`);
  }
  return result;
}

/** An obligation's digest covers its content, so a renamed key inside changes it. Each changed definition is checked
 * against its old digest, recomputed by the engine, and the new digest replaces the old one everywhere it is stored. */
function redigest(input, renamed, changes) {
  const digests = new Map();
  const visit = (before, after) => {
    if (Array.isArray(before)) { before.forEach((item, index) => visit(item, after[index])); return; }
    if (!plain(before)) return;
    const definition = before.definition;
    if (plain(definition) && typeof definition.digest === 'string' && plain(definition.content)
      && JSON.stringify(definition) !== JSON.stringify(after.definition)) {
      if (defineObligation(definition).digest !== definition.digest) throw new Error(`义务摘要与内容不符：${definition.key}`);
      digests.set(definition.digest, defineObligation(after.definition).digest);
    }
    for (const [key, value] of Object.entries(before)) visit(value, after[Object.hasOwn(RENAMED_FIELDS, key) ? RENAMED_FIELDS[key] : key]);
  };
  visit(input, renamed);
  if (!digests.size) return renamed;
  changes.add('field.obligationDigest');
  return JSON.parse(JSON.stringify(renamed).replace(/[0-9a-f]{64}/g, value => digests.get(value) ?? value));
}

/** Saved score totals, summed so the report can prove nothing was recalculated. */
export function scoreSummary(room) {
  let rounds = 0, results = 0, finalScore = 0, totals = 0;
  for (const round of Array.isArray(room?.rounds) ? room.rounds : []) {
    rounds++;
    for (const row of [...(Array.isArray(round.results) ? round.results : []), ...(round.godResult ? [round.godResult] : [])])
      if (finite(row?.finalScore)) { results++; finalScore += row.finalScore; }
  }
  for (const value of Object.values(plain(room?.totals) ? room.totals : {})) if (finite(value)) totals += value;
  return { rounds, results, finalScore, totals };
}

/** Converts one saved room. Returns a new room; the input is not modified. */
export function convertRoom(input, { table = 'rooms', now = new Date() } = {}) {
  const changes = new Changes();
  // A row already in the record shape (meta instead of the old root phase) only gets the later field renames.
  if (own(input, 'meta') && !own(input, 'phase')) {
    const next = redigest(input, renameFields(input, changes), changes);
    return { room: next, changes, score: scoreSummary(next), changed: JSON.stringify(next) !== JSON.stringify(input) };
  }
  const room = structuredClone(input);
  const unfinished = table === 'rooms' && room.phase !== 'finished';
  const incomplete = unfinished || !!room.closedIncomplete;
  if (unfinished) {
    room.phase = 'finished';
    room.closedIncomplete = { at: now.toISOString(), reason: '阶段 10 数据转换：未完赛房间关闭归档，技能记录未转换' };
    changes.add('close.unfinished');
  }
  dropLiveLeaves(room, changes, { keepSkills: incomplete });
  for (const record of [room, room.current, ...(room.rounds ?? []), ...(room.betaGameAttempts ?? []).map(attempt => attempt?.current)])
    rulesVersionAlias(record, changes);
  // An incomplete room keeps its live skill records exactly as saved.
  const skip = path => incomplete && path === 'room.current.skills';
  const next = rewrite(room, 'room', changes, skip);
  if (restoreKnownAssistantReferees(next)) changes.add('referees.assistant');
  const before = scoreSummary(input), after = scoreSummary(next);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(`房间 ${input.id} 的保存分数在转换后变化`);
  return { room: next, changes, score: after, changed: JSON.stringify(next) !== JSON.stringify(input) };
}

function convertTables(db, now) {
  const tables = [], updates = [];
  for (const table of TABLES) {
    const changes = new Changes(), score = { rounds: 0, results: 0, finalScore: 0, totals: 0 };
    let rows = 0, changedRows = 0;
    for (const row of db.prepare(`SELECT ${table.id} AS id, state FROM ${table.name} ORDER BY ${table.id}`).all()) {
      rows++;
      const converted = convertRoom(JSON.parse(row.state), { table: table.name, now });
      for (const key of Object.keys(score)) score[key] += converted.score[key];
      if (!converted.changed) continue;
      changedRows++; changes.merge(converted.changes);
      updates.push({ table, id: row.id, state: JSON.stringify(converted.room) });
    }
    tables.push({ table: table.name, rows, changedRows, changes: changes.counts, score });
  }
  return { tables, updates };
}

/** Achievement and God-service rows must not carry animal ids; the tool stops if they do. */
function achievementAnimalRows(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('account_achievements','account_achievement_events','account_god_service')").all();
  let count = 0;
  for (const { name } of tables) {
    const columns = db.prepare(`PRAGMA table_info("${name}")`).all().filter(column => /TEXT/i.test(column.type)).map(column => `"${column.name}"`);
    if (columns.length) count += db.prepare(`SELECT COUNT(*) AS n FROM "${name}" WHERE ${columns.map(column => `${column} LIKE '%oleId%'`).join(' OR ')}`).get().n;
  }
  return count;
}

// Backup and report names follow the server's local clock (README section 4, rule 9).
function localStamp(date) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
}

function snapshotDatabase(db, backupRoot, stamp) {
  const directory = join(backupRoot, stamp);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'website.sqlite');
  db.prepare('VACUUM INTO ?').run(path);
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    const check = copy.prepare('PRAGMA quick_check').get();
    if (Object.values(check)[0] !== 'ok') throw new Error(`快照检查失败：${JSON.stringify(check)}`);
    for (const table of TABLES) {
      const live = db.prepare(`SELECT COUNT(*) AS n FROM ${table.name}`).get().n;
      if (copy.prepare(`SELECT COUNT(*) AS n FROM ${table.name}`).get().n !== live) throw new Error(`快照 ${table.name} 行数不一致`);
    }
  } finally { copy.close(); }
  return path;
}

/** Saved archived scores of every room row, summed for the before/after report. */
function savedScoreTotals(db) {
  const totals = { rows: 0, results: 0, finalScore: 0 };
  for (const table of TABLES) for (const row of db.prepare(`SELECT state FROM ${table.name}`).iterate()) {
    const room = JSON.parse(row.state);
    totals.rows++;
    for (const game of room.games ?? room.rounds ?? [])
      for (const result of [...(Array.isArray(game.results) ? game.results : []), game.godResult])
        if (finite(result?.finalScore)) { totals.results++; totals.finalScore += result.finalScore; }
  }
  return totals;
}

/** The whole conversion on one open database inside the caller's transaction: rows still in the
 * stage-10 shape get that step first, then every row gets the record conversion. */
function convertOpenDatabase(db, now, failAfterUpdates = null) {
  const old = convertTables(db, now);
  let written = 0;
  for (const update of old.updates) {
    if (failAfterUpdates !== null && written >= failAfterUpdates) throw new Error('测试注入：转换中途失败');
    db.prepare(`UPDATE ${update.table.name} SET state = ? WHERE ${update.table.id} = ?`).run(update.state, update.id);
    written++;
  }
  const records = convertRecordRows(db, { now });
  if (failAfterUpdates !== null && written >= failAfterUpdates) throw new Error('测试注入：转换中途失败');
  // Field renames run on the record shape the step above produced.
  const renamed = convertTables(db, now);
  for (const update of renamed.updates) db.prepare(`UPDATE ${update.table.name} SET state = ? WHERE ${update.table.id} = ?`).run(update.state, update.id);
  return { stage10: old.tables, records: records.tables, changedRows: new Set([...old.updates.map(row => `${row.table.name}:${row.id}`),
    ...records.changedIds, ...renamed.updates.map(row => `${row.table.name}:${row.id}`)]).size, observationReferences: records.observationReferences };
}

/**
 * Converts the rooms of one website database. Dry run unless `apply`: the dry run converts a
 * temporary copy and deletes it. `apply` snapshots first, converts in one transaction, checks that
 * a second pass changes nothing and that the saved scores are equal, then commits.
 */
export function convertRoomsDatabase(dbPath, { apply = false, now = new Date(),
  backupRoot = join(backupsRoot, 'convert-rooms-latest'), reportRoot = join(logsRoot, 'maintenance', 'convert-rooms-latest'),
  failAfterUpdates = null } = {}) {
  const database = resolve(dbPath), stamp = localStamp(now);
  let target = database, scratch = null;
  if (!apply) {
    scratch = join(reportRoot, `${stamp}-dry-run.sqlite`);
    mkdirSync(reportRoot, { recursive: true });
    const source = new DatabaseSync(database, { readOnly: true });
    try { source.prepare('VACUUM INTO ?').run(scratch); } finally { source.close(); }
    target = scratch;
  }
  const db = new DatabaseSync(target);
  let report;
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const achievementRows = achievementAnimalRows(db);
    if (achievementRows) throw new Error(`成就表有 ${achievementRows} 行含动物编号，需另行设计转换`);
    const before = savedScoreTotals(db);
    report = { mode: apply ? 'apply' : 'dry-run', database, at: now.toISOString(), scores: { before }, snapshot: null };
    if (apply) report.snapshot = snapshotDatabase(db, backupRoot, stamp);
    db.exec('BEGIN IMMEDIATE');
    try {
      Object.assign(report, convertOpenDatabase(db, now, failAfterUpdates));
      const again = convertOpenDatabase(db, now);
      if (again.changedRows) throw new Error(`转换后再跑一遍仍有 ${again.changedRows} 行改动`);
      report.scores.after = savedScoreTotals(db);
      if (JSON.stringify(report.scores.after) !== JSON.stringify(before)) throw new Error('保存的分数汇总在转换后变化');
      db.exec(apply ? 'COMMIT' : 'ROLLBACK');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
      throw error;
    }
  } finally {
    db.close();
    if (scratch) for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(scratch + suffix, { force: true });
  }
  if (apply && !report.changedRows) { rmSync(dirname(report.snapshot), { recursive: true, force: true }); report.snapshot = null; }
  mkdirSync(reportRoot, { recursive: true });
  writeFileSync(join(reportRoot, `${stamp}-${report.mode}.json`), `${JSON.stringify(report, null, 2)}
`);
  return report;
}

function optionsOf(argv) {
  const options = { apply: false, dbPath: null, recordsCopyTo: null, report: null, modeSpecified: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--apply' || flag === '--dry-run') { options.apply = flag === '--apply'; options.modeSpecified = true; }
    else if (flag === '--db' && argv[index + 1]) options.dbPath = argv[++index];
    else if (flag === '--records-copy-to' && argv[index + 1]) options.recordsCopyTo = argv[++index];
    else if (flag === '--report' && argv[index + 1]) options.report = argv[++index];
    else throw new Error(USAGE);
  }
  if (!options.dbPath || options.recordsCopyTo && (options.modeSpecified || !options.report)
    || !options.recordsCopyTo && options.report) throw new Error(USAGE);
  return options;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const options = optionsOf(process.argv.slice(2));
    if (options.recordsCopyTo) {
      unusedCopyPath(resolve(options.report));
      if (resolve(options.report) === resolve(options.recordsCopyTo)) throw new Error('报告和数据库必须使用不同的路径');
      const report = convertRoomRecordsCopy(options.dbPath, options.recordsCopyTo);
      writeFileSync(resolve(options.report), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
      console.log(`records-copy：${report.changedRows} 行；${report.observationReferences} 来源引用，${report.observationDocuments} 原文；报告 ${options.report}`);
    } else {
      const report = convertRoomsDatabase(options.dbPath, { apply: options.apply });
      for (const table of report.records)
        console.log(`${table.table}: ${table.rows} 行，改动 ${table.changedRows} 行；${JSON.stringify(table.changes)}`);
      const { before, after } = report.scores;
      console.log(`保存的分数：转换前 ${before.finalScore}（${before.results} 条），转换后 ${after.finalScore}（${after.results} 条）`);
      console.log(`${report.mode}：共改动 ${report.changedRows} 行${report.snapshot ? `；快照 ${report.snapshot}` : ''}`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
