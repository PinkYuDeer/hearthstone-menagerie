import { catalogCardType, FORMAL_SELECTION_CATEGORIES, projectFormalSelectionPreviews } from "#server/ingest/integration/selection-previews-projection.mjs";

// The current game's choice events reported by a seated player's companion on
// its status heartbeat (display only, kept in companion presence memory). The
// existing projector applies visibility (judge: everyone, player: own) and
// presentation windows; this module only cleans reports and builds its inputs.
const KINDS = new Set(['selection_snapshot', 'selection_picked']);
const text = (value, maximum = 128) => typeof value === 'string' && value.length > 0 && value.length <= maximum;
const integer = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const CATEGORIES = new Set([...FORMAL_SELECTION_CATEGORIES, 'discover']);
const card = value => {
  const id = typeof value === 'string' ? value : object(value) ? value.cardId : null;
  return text(id) && /^[A-Za-z0-9_]+$/.test(id)
    && (!object(value) || value.entityId == null || integer(value.entityId, 1, Number.MAX_SAFE_INTEGER));
};
const cards = (value, maximum) => Array.isArray(value) && value.length <= maximum && value.every(card);

export const selectionsRevision = report => object(report) && typeof report.revision === 'string'
  && /^[A-Za-z0-9_-]{1,64}$/.test(report.revision) ? report.revision : null;

// Generic discovers that the website shows as their own choice kinds.
function category(data) {
  if (data.category !== 'discover') return data.category;
  const values = data.candidates?.length ? data.candidates : data.selected;
  const ids = (Array.isArray(values) ? values : []).map(card => typeof card === 'string' ? card : card?.cardId).filter(id => text(id));
  if (!ids.length) return data.category;
  if (ids.every(id => catalogCardType(id) === 'HERO_POWER')) return 'hero_power';
  if (ids.every(id => /^BG\d+_Reward_/.test(id))) return 'quest_reward';
  // Companions before 0.1.30 report a quest choice as a generic discover.
  if (ids.every(id => /^BG\d+_Quest_/.test(id))) return 'quest';
  return data.category;
}

/** Cleaned report `{ revision, receivedAt, events }`, or null when absent or malformed. */
export function sanitizeSelectionReport(report, receivedAt) {
  if (!object(report) || report.schema !== 1 || !Array.isArray(report.events) || report.events.length > 16) return null;
  const events = [];
  for (const event of report.events) {
    if (!object(event) || !KINDS.has(event.kind) || !text(event.eventId) || !integer(event.sequence, 1, Number.MAX_SAFE_INTEGER)
        || !text(event.sessionId) || !integer(event.gameRound, 0, 100) || !text(event.phase, 32) || !text(event.observedAt, 64)
        || !Number.isFinite(Date.parse(event.observedAt)) || !object(event.data) || !CATEGORIES.has(event.data.category)
        || !integer(event.data.playerId, 1, 100) || event.historical === true
        || !cards(event.data.candidates, 8) || !cards(event.data.selected, 1)
        || event.data.choiceId != null && !integer(event.data.choiceId, 0, Number.MAX_SAFE_INTEGER)) return null;
    events.push({ kind: event.kind, eventId: event.eventId, sequence: event.sequence, sessionId: event.sessionId,
      gameRound: event.gameRound, phase: event.phase, observedAt: event.observedAt, historical: false,
      data: { ...structuredClone(event.data), category: category(event.data) } });
  }
  return events.length ? { revision: selectionsRevision(report), receivedAt, events } : null;
}

/** Change detection for room publication; excludes receipt time. */
export const selectionsSignature = report => report ? JSON.stringify(report.events) : '';

/**
 * Viewer-scoped choice previews from `[{ playerId, selections }]` reports of
 * seated players. Each report becomes one own-observation projection bound to
 * the reporting seat's in-game player.
 */
export function projectRoomSelections(room, reports, viewer, now = Date.now()) {
  const ownObservations = reports.map(({ playerId, selections }) => {
    const latest = selections.events.at(-1), localGamePlayerId = latest.data.playerId;
    return { roomId: room.id, roundNumber: room.meta?.gameNumber, gameUuid: null, ownerPlayerId: playerId,
      localGamePlayerId, boundSessionId: latest.sessionId, identity: { status: 'verified' },
      bindings: { [localGamePlayerId]: playerId }, issues: [],
      _journal: selections.events.filter(event => event.sessionId === latest.sessionId && event.data.playerId === localGamePlayerId)
        .map(event => ({ factId: event.eventId, kind: event.kind, payload: event })) };
  });
  return projectFormalSelectionPreviews(room, [], { viewer: { ...viewer, authenticated: true }, ownObservations, now });
}
