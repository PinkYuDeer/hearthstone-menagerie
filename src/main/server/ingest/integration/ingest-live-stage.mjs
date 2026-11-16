import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { projectIngestCompanionDisplay, selectedCompanionSnapshot } from './ingest-companion-projection.mjs';
import { latestMatchmakingReport, projectRoomMatchmaking } from "./ingest-matchmaking.mjs";

const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100 ? value : null;
const earliest = values => values.filter(time).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
const initialChoice = event => event.gameRound === 0 || ['hero_select', 'hero_selection'].includes(event.phase);

/** Public progress only. Choice content and source/account identities never
 * leave this reducer. Reports have already been scoped to online seat owners. */
export function projectRoomLiveStage(room, { selections = [], matchmaking = [] } = {}, previous = null, now = Date.now()) {
  if (!room || !['pregame', 'playing', 'postgame', 'settlement', 'finished'].includes(room.meta?.phase)) return null;
  const context = sourcesOf(room, 'context')[0]?.data;
  const current = context && (context.roomRound === undefined || context.roomRound === room.meta?.gameNumber) ? context : null;
  const display = projectIngestCompanionDisplay(room);
  const hasSnapshot = selectedCompanionSnapshot(room) !== null;
  const events = selections.flatMap(report => {
    const latest = report.selections.events.at(-1);
    return latest ? report.selections.events.filter(event => event.sessionId === latest.sessionId
      && event.data?.playerId === latest.data?.playerId) : [];
  });
  const choiceRound = Math.max(0, ...events.map(event => round(event.gameRound) ?? 0));
  const gameRound = Math.max(round(display?.rosterStatus?.gameRound) ?? 0, choiceRound);
  let stage, since = null, attempt = null;
  if (time(display?.gameOver?.at)) {
    stage = 'game_over'; since = display.gameOver.at;
  } else if (gameRound >= 1) {
    stage = 'in_game';
    since = earliest([display?.rosterStatus?.gameRound === gameRound ? display.rosterStatus.observedAt : null,
      ...events.filter(event => event.gameRound === gameRound).map(event => event.observedAt)]);
  } else if (events.some(initialChoice) || current?.gameUuid || current && hasSnapshot) {
    stage = 'hero_selection'; since = earliest(events.filter(initialChoice).map(event => event.observedAt));
  } else if (projectRoomMatchmaking(room, matchmaking, { hasSelections: events.length > 0 })) {
    const report = latestMatchmakingReport(matchmaking);
    stage = report.stage === 'matching' ? 'matching' : 'connecting';
    since = report.observedAt; attempt = report.attemptId;
  } else {
    stage = 'waiting_start';
  }
  const state = { stage, ...(stage === 'in_game' ? { gameRound } : {}) };
  const game = current?.gameUuid ?? null;
  const same = previous?.roomRound === room.meta?.gameNumber && previous.game === game && previous.attempt === attempt
    && previous.value.stage === stage && previous.value.gameRound === state.gameRound;
  // Keep a phase clock stable across viewers, HTTP polls and duplicate beats.
  // An earlier explicit observation may refine the start, never a receipt time.
  state.since = earliest([since, same ? previous.value.since : null]) ?? new Date(now).toISOString();
  return { roomRound: room.meta?.gameNumber, game, attempt, value: state };
}

export function createIngestLiveStageProjector({ now = Date.now } = {}) {
  const states = new Map();
  return (room, reports = {}) => {
    const state = projectRoomLiveStage(room, reports, states.get(room.id), now());
    if (!state) { states.delete(room.id); return null; }
    states.delete(room.id); states.set(room.id, state);
    if (states.size > 2048) states.delete(states.keys().next().value);
    return { ...state.value };
  };
}
