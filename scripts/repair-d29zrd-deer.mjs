import { DatabaseSync } from 'node:sqlite';
import { createConnection } from 'node:net';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { gameplayAchievementEvents } from '../lib/gameplay-achievements.mjs';
import { godServiceEvents } from '../lib/god-bureau.mjs';
import { isAnimal } from '../lib/animal-keys.mjs';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { standingWinners } from '../lib/standings.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { snapshotSqlite } from '../tools/maintenance/backup-core.mjs';

const roomId = 'f10a3e76-94fb-4e78-b2ad-25edbab4432b';
const repairId = '2026-11-14-d29zrd-deer-v1';

function requireExpected(condition, message) {
  if (!condition) throw new Error(message);
}

function planRepair(source) {
  const room = structuredClone(source);
  const [round, nextRound] = room.rounds ?? [];
  requireExpected(room.id === roomId && room.joinCode === 'D29ZRD' && room.phase === 'finished' && room.rounds.length === 2
    && round.number === 1 && round.rulesVersion === '1107' && round.confirmedAt === '2026-11-14T15:31:00.739Z'
    && round.pufferfishPreRankings?.length === 8 && room.roundNumber === nextRound.number, '房间或首局确认记录不符');
  const [, deerId, targetId] = round.rankings;
  const deer = round.results.find(result => result.playerId === deerId);
  const target = round.results.find(result => result.playerId === targetId);
  const skill = round.skills.find(request => request.playerId === deerId && request.payload?.targetId === targetId
    && isAnimal(request.roleId, 'deer', round.rulesVersion) && request.status === 'approved');
  const isLinkage = entry => entry.requestId === skill?.id && entry.playerId === deerId;
  const trace = round.skillTrace.filter(isLinkage);
  requireExpected(skill && deer.rank === 2 && deer.baseScore === 7 && deer.skillScore === 1 && deer.adjustment === 0 && deer.finalScore === 8
    && target.rank === 3 && target.baseScore === 6 && trace.length === 1 && trace[0].delta === 1
    && !trace[0].reflected && !trace[0].immune && room.totals[deerId] === 12, '原积分或联动记录不符');

  const replay = { ...room, rounds: [], roundNumber: 1, current: {
    ...round,
    adjustments: Object.fromEntries(round.results.map(result => [result.playerId, result.adjustment])),
    notes: Object.fromEntries(round.results.map(result => [result.playerId, result.note])),
  } };
  const engine = new TournamentEngine();
  engine.calculateSkills(replay);
  const results = engine.results(replay);
  const skillTrace = replay.current.skillTrace;
  const expected = round.results.map(result => result.playerId === deerId
    ? { ...result, skillScore: -1, finalScore: 6, trace: result.trace.map(entry => isLinkage(entry) ? { ...entry, delta: -1 } : entry) }
    : result);
  requireExpected(isDeepStrictEqual(results, expected)
    && isDeepStrictEqual(skillTrace, round.skillTrace.map(entry => isLinkage(entry) ? { ...entry, delta: -1 } : entry))
    && isDeepStrictEqual(engine.godResult(replay, results), round.godResult), '复算出现额外差异，已停止修复');

  Object.assign(round, { results, skillTrace });
  room.totals[deerId] = results.find(result => result.playerId === deerId).finalScore
    + nextRound.results.find(result => result.playerId === deerId).finalScore;
  requireExpected(room.totals[deerId] === 10 && isDeepStrictEqual(standingWinners(room), standingWinners(source))
    && isDeepStrictEqual(gameplayAchievementEvents(room), gameplayAchievementEvents(source))
    && isDeepStrictEqual(godServiceEvents(room), godServiceEvents(source)), '总榜冠军或成就记录出现额外差异');
  room.revision++;
  return { room, report: { repairId, joinCode: room.joinCode, round: 1, skillScore: -1, roundScore: 6, totalScore: 10 } };
}

function readPlan(db) {
  const hasAudit = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='room_data_repairs'").get();
  const previous = hasAudit && db.prepare('SELECT report FROM room_data_repairs WHERE id=?').get(repairId);
  if (previous) return { alreadyApplied: true, report: JSON.parse(previous.report) };
  const original = db.prepare('SELECT state FROM rooms WHERE id=?').get(roomId)?.state;
  requireExpected(original, '找不到 D29ZRD 房间');
  const archived = db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(roomId)?.state;
  requireExpected(!archived || isDeepStrictEqual(JSON.parse(archived), JSON.parse(original)), '房间与历史归档不一致');
  return { ...planRepair(JSON.parse(original)), original, archived };
}

function assertPortOffline(port) {
  return new Promise((resolvePort, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => socket.destroy(new Error(`端口 ${port} 正在运行，拒绝写入`)));
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolvePort() : reject(error));
    socket.setTimeout(1500, () => socket.destroy(new Error(`无法确认端口 ${port} 已关闭`)));
  });
}

async function run(argv) {
  const { values } = parseArgs({ args: migrationArguments(argv), options: {
    db: { type: 'string' }, port: { type: 'string', default: '4173' }, apply: { type: 'boolean' },
  } });
  const port = Number(values.port);
  requireExpected(values.db && Number.isInteger(port) && port > 0 && port <= 65535,
    '用法 node scripts/repair-d29zrd-deer.mjs --db <SQLite> [--port 4173] [--dry-run | --apply]');
  const dbPath = realpathSync(resolve(values.db));
  const productionDbPath = fileURLToPath(new URL('../data/rooms.json.sqlite', import.meta.url));
  requireExpected(!values.apply || port === 4173 || dbPath !== productionDbPath, '主站生产库须检查 4173 端口');
  const reader = new DatabaseSync(dbPath, { readOnly: true });
  let plan;
  try { plan = readPlan(reader); } finally { reader.close(); }
  if (!values.apply || plan.alreadyApplied) return { dryRun: !values.apply, applied: false, ...plan.report, alreadyApplied: !!plan.alreadyApplied };

  await assertPortOffline(port);
  const backupRoot = join(dirname(dbPath), 'backups');
  mkdirSync(backupRoot, { recursive: true });
  const snapshotPath = join(mkdtempSync(join(backupRoot, 'd29zrd-deer-')), 'before.sqlite');
  snapshotSqlite(dbPath, snapshotPath);
  await assertPortOffline(port);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const latest = readPlan(db);
      requireExpected(latest.original === plan.original && latest.archived === plan.archived, '快照后房间已变化，请重新预演');
      const state = JSON.stringify(plan.room);
      db.prepare('UPDATE rooms SET state=? WHERE id=?').run(state, roomId);
      if (plan.archived) db.prepare('UPDATE account_match_history SET state=? WHERE room_id=?').run(state, roomId);
      db.exec(`CREATE TABLE IF NOT EXISTS room_data_repairs (
        id TEXT PRIMARY KEY, room_id TEXT NOT NULL, previous_state TEXT NOT NULL,
        repaired_at TEXT NOT NULL, report TEXT NOT NULL
      )`);
      db.prepare('INSERT INTO room_data_repairs(id,room_id,previous_state,repaired_at,report) VALUES(?,?,?,?,?)')
        .run(repairId, roomId, plan.original, new Date().toISOString(), JSON.stringify(plan.report));
      db.exec('COMMIT');
      return { dryRun: false, applied: true, snapshotPath, ...plan.report };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.close(); }
}

try { console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
