import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { projectIngestCompanionDisplay, selectedCompanionSnapshot } from './ingest-companion-projection.mjs';
const STAGES = new Set(['matching', 'connecting', 'waiting_hero_selection']);
const STAGE_ORDER = { matching: 0, connecting: 1, waiting_hero_selection: 2 };

export const matchmakingRevision = report => report && typeof report === 'object' && !Array.isArray(report)
  && typeof report.revision === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(report.revision) ? report.revision : null;

export function sanitizeMatchmaking(report, receivedAt) {
  if (!report || typeof report !== 'object' || Array.isArray(report) || !STAGES.has(report.stage)
      || typeof report.observedAt !== 'string' || report.observedAt.length > 64 || !Number.isFinite(Date.parse(report.observedAt))
      || typeof report.attemptId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(report.attemptId)) return null;
  return { stage: report.stage, observedAt: report.observedAt, attemptId: report.attemptId,
    revision: matchmakingRevision(report), receivedAt };
}

export const matchmakingSignature = report => report ? JSON.stringify([report.stage, report.observedAt, report.attemptId]) : '';

export const latestMatchmakingReport = reports => [...reports].sort((a, b) => Date.parse(b.matchmaking.observedAt) - Date.parse(a.matchmaking.observedAt)
  || STAGE_ORDER[b.matchmaking.stage] - STAGE_ORDER[a.matchmaking.stage]
  || a.playerId.localeCompare(b.playerId) || a.matchmaking.attemptId.localeCompare(b.matchmaking.attemptId))[0]?.matchmaking ?? null;

// A known current-game fact closes the pre-game status for every viewer.
// Reports from a previous website round cannot block a new match.
export function projectRoomMatchmaking(room, reports, { hasSelections = false } = {}) {
  if (!['pregame', 'playing'].includes(room?.meta?.phase) || !reports.length || hasSelections
      || room.current?.rankings?.some(Boolean)) return null;
  const context = sourcesOf(room, 'context')[0]?.data;
  const current = context && (context.roomRound === undefined || context.roomRound === room.meta?.gameNumber);
  const display = projectIngestCompanionDisplay(room);
  if (current && (context.gameUuid || selectedCompanionSnapshot(room) !== null || Number.isInteger(display?.rosterStatus?.gameRound)
      || display?.rosterStatus?.players?.some(row => Object.keys(row).some(key => !['playerId', 'gameRank', 'eliminated'].includes(key))
        || row.gameRank != null || row.eliminated === true))) return null;
  const latest = latestMatchmakingReport(reports);
  return { stage: latest.stage, roomId: room.id, roundNumber: room.meta?.gameNumber };
}
