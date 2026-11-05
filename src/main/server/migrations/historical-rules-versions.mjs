import { BUSINESS_TIME_ZONE } from "#server/engine/business-time.mjs";

// Historical grouping uses the full confirmation timestamp, not the room's
// creation date or a UTC calendar day. Offsets are explicit for every boundary.
export const HISTORICAL_RULES_TIMELINE = Object.freeze([
  Object.freeze({ version: '宗师初版手册', effectiveAt: '2026-09-27T00:00:00+08:00', basis: '用户确认的初版手册日期' }),
  Object.freeze({ version: '0930', effectiveAt: '2026-09-30T00:00:00+08:00', basis: '用户确认的 0930 手册日期' }),
  Object.freeze({ version: '1007', effectiveAt: '2026-10-07T04:26:15+08:00', basis: '1007 最早代码存档时间；用于历史归类' }),
  Object.freeze({ version: '1011', effectiveAt: '2026-10-11T18:47:14+08:00', basis: '1011 规则发布代码记录' }),
  Object.freeze({ version: '1012', effectiveAt: '2026-10-12T01:53:46+08:00', basis: '1012 新增火烈鸟及苍鹰调整代码记录' }),
  Object.freeze({ version: '1013', effectiveAt: '2026-10-13T03:21:02.195+08:00', basis: '1013 首项议题应用记录' }),
]);

function instant(value) {
  // Reject ambiguous local timestamps and date-only strings instead of using
  // the host computer's timezone. Existing archives save ISO timestamps.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const [year, month, day, hour, minute, second] = value.match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})/).slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day
    || hour > 23 || minute > 59 || second > 59) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function historicalRulesAt(value) {
  const time = instant(value);
  if (time === null) return null;
  return HISTORICAL_RULES_TIMELINE.findLast(item => time >= Date.parse(item.effectiveAt)) ?? null;
}

function recordedVersion(round) {
  for (const value of [round.rulesVersion, round.ruleVersion]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Number.isSafeInteger(value) && value > 0) return String(value);
  }
  return null;
}

/** Only annotate historical confirmed rounds; do not recalculate gameplay,
 * invent completed rounds, or replace explicitly recorded rule versions. */
export function classifyHistoricalRoom(room) {
  const next = structuredClone(room);
  const report = { confirmedRounds: 0, assignedRounds: 0, preservedRounds: 0, unresolvedRounds: 0, currentMirrors: 0, versions: {} };
  if (next.demo) return { room: next, changed: false, report };
  for (const round of next.rounds ?? []) {
    if (!round?.confirmedAt || !Array.isArray(round.results)) continue;
    report.confirmedRounds++;
    let version = recordedVersion(round);
    if (version) report.preservedRounds++;
    else {
      const rules = historicalRulesAt(round.confirmedAt);
      if (!rules) { report.unresolvedRounds++; continue; }
      version = round.rulesVersion = rules.version;
      round.rulesVersionAssignment = {
        method: 'historical-confirmation-time-v1', timestamp: round.confirmedAt,
        effectiveAt: rules.effectiveAt, timezone: BUSINESS_TIME_ZONE,
      };
      report.assignedRounds++;
    }
    report.versions[version] = (report.versions[version] ?? 0) + 1;
  }
  // In finished saves current is the final archived round's duplicate. Keep
  // it consistent without touching an unconfirmed live round or its rules.
  const final = next.phase === 'finished' && (next.rounds ?? []).find(round => round.number === next.roundNumber && round.confirmedAt && Array.isArray(round.results));
  if (final && next.current && !recordedVersion(next.current) && recordedVersion(final)) {
    next.current.rulesVersion = recordedVersion(final);
    if (final.rulesVersionAssignment) next.current.rulesVersionAssignment = structuredClone(final.rulesVersionAssignment);
    report.currentMirrors++;
  }
  return { room: next, changed: JSON.stringify(next) !== JSON.stringify(room), report };
}

export function classifyHistoricalState(state) {
  const next = structuredClone(state);
  const rooms = [];
  for (const [id, room] of Object.entries(next.rooms ?? {})) {
    const result = classifyHistoricalRoom(room);
    next.rooms[id] = result.room;
    rooms.push({ id, changed: result.changed, ...result.report });
  }
  return { state: next, changed: rooms.some(room => room.changed), rooms };
}

/** Caller must keep the server offline: its cached room state could otherwise
 * overwrite these annotations. All SQLite room/archive writes are atomic. */
export function migrateHistoricalRulesVersions(db, { dryRun = false } = {}) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
  const report = { dryRun, changedRows: 0, rooms: [] };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [table, key] of [['rooms', 'id'], ['account_match_history', 'room_id']]) {
      if (!tables.has(table)) continue;
      const update = db.prepare(`UPDATE ${table} SET state=? WHERE ${key}=?`);
      for (const row of db.prepare(`SELECT ${key},state FROM ${table}`).all()) {
        const result = classifyHistoricalRoom(JSON.parse(row.state));
        report.rooms.push({ table, id: row[key], changed: result.changed, ...result.report });
        if (result.changed) report.changedRows += Number(update.run(JSON.stringify(result.room), row[key]).changes);
      }
    }
    db.exec(dryRun ? 'ROLLBACK' : 'COMMIT');
    return report;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
