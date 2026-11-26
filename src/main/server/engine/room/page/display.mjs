import { archiveDetails, archivedScoreFields, finishedDisplay } from './finished-display.mjs';
import { drawDisplay } from './draw.mjs';
import { lobbyDisplay } from './roster.mjs';
import { draftDisplay } from './draft.mjs';
/** Read-only page view: project named public leaves, never clone a room, receipt or trace. */
import { gameNameEvidence } from '#server/tournament/room-game-names.mjs';
import { postgameDisplay } from './postgame-display.mjs';
import { playingDisplay } from './playing-display.mjs';
import { rankedStandings, settlementDisplay, settlementScoreFields } from './settlement-display.mjs';
import { confirmedRound } from '#server/engine/room/records/persistence.mjs';

/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('../records/room-record-types.js').DraftRound} DraftRound */
/** @typedef {DraftRoom & { current: { rankings?: (string|null)[], skillResults?: DraftRound['results'],
 * godResult?: DraftRound['godResult'] }, totals?: Record<string, number> }} DisplayRoom */
/** @typedef {import('./public-page.js').PageDisplay} PageDisplay */

const afterDraft = new Set(['pregame', 'playing', 'postgame', 'settlement']);
const publicPlacements = new Set(['playing', 'postgame', 'settlement']);
const text = value => typeof value === 'string' ? value : null;
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

function publicName(room, player) {
  const choice = player.gameNameDisplay;
  if (choice?.mode === 'game') {
    const evidence = gameNameEvidence(room, player.id);
    if (evidence && evidence.gameName === choice.gameName) return evidence.gameName;
  }
  return text(player.name) ?? '';
}

/** A public name effect granted by the account behind this seat; test bots and unknown names get none.
 * @returns {{ identityEffect?: 'starry' }} */
function identityEffect(options, person) {
  const effect = person && !person.testBot && typeof person.name === 'string' ? options.pageIdentityEffect?.(person.name) : null;
  return effect === 'starry' ? { identityEffect: effect } : {};
}

/** A room of one person and test bots shows the seat displays off: 人机5 and 人机7 have their companions linked, and 人机4
 * wears the 星空之神 skin. Real players are never touched.
 * @returns {{ companionConnected?: true, identityEffect?: 'starry' }} */
function botShowcase(room, player) {
  const people = room.roster.players.filter(person => !person.testBot && (person.membership ?? 'active') === 'active');
  if (!player.testBot || people.length !== 1) return {};
  const bot = /^人机(\d+)$/.exec(player.name ?? '')?.[1];
  return bot === '5' || bot === '7' ? { companionConnected: true } : bot === '4' ? { identityEffect: 'starry' } : {};
}

const judgeLevels = new Set(['apprentice', 'junior', 'senior', 'master']);
/** A referee's earned 上帝 service tier, public on the referee seat; unknown names and levels get none.
 * @returns {{ judgeLevel?: 'apprentice' | 'junior' | 'senior' | 'master' }} */
function judgeLevel(options, person) {
  const level = person && typeof person.name === 'string' ? options.pageJudgeLevel?.(person.name) : null;
  return judgeLevels.has(level) ? { judgeLevel: level } : {};
}

/** Confirmation of a crowd pick applies only to that game and that exact pick. */
function visibleDraft(draft, stage, gameNumber, id, privileged, archived) {
  if (!draft || stage === 'lobby') return { animalKey: null, bans: [] };
  const pick = text(draft.picks?.[id]);
  const locked = draft.banConfirmations?.[id] === true;
  const ready = draft.pickConfirmations?.[id];
  const publicPick = stage === 'draw' && Boolean(draft.drawConfirmations?.[id])
    || stage === 'ban' && locked
    || stage === 'pick' && (locked || ready?.roundNumber === gameNumber && ready?.animalKey === pick);
  const revealed = archived || afterDraft.has(stage);
  const showBans = privileged || revealed || (stage === 'ban' || stage === 'pick') && locked;
  return {
    animalKey: privileged || revealed || publicPick ? pick : null,
    bans: showBans ? (draft.bans?.[id] ?? []).filter(value => typeof value === 'string') : [],
  };
}

/** The score breakdown is public at settlement; evidence keys and review history never are. */
function scoreRows(results, godResult, revealSources = false, extras = (_row) => ({})) {
  return [...(results ?? []), ...(godResult ? [godResult] : [])].map(row => ({
    participantId: row.playerId,
    placement: number(row.rank),
    base: number(row.baseScore),
    skill: number(row.skillScore),
    adjustment: number(row.adjustment),
    penalty: number(row.penaltyScore),
    total: number(row.finalScore),
    details: (row.trace ?? []).flatMap(item => {
      if (typeof item.label !== 'string' || !Number.isFinite(item.delta)) return [];
      const sourceId = item.actorType === 'god' ? item.ownerId : item.sourceId;
      return [{ label: item.label, delta: item.delta, ...(revealSources && text(sourceId) && { sourceId }),
        ...(revealSources && text(item.animalKey) && { animalKey: item.animalKey }) }];
    }),
    ...extras(row),
    note: text(row.note) ?? '',
  }));
}

/** Only the contradictory measurements are shown; source documents and private provenance stay server-side. */
function resultConflicts(rows = []) {
  const measured = ({ playerId, rank, gameRound }) => ({ playerId, rank, gameRound });
  return rows.map(row => {
    if (row.code === 'elimination_order_disagrees') {
      return { code: row.code, earlier: measured(row.earlier), later: measured(row.later) };
    }
    return { code: row.code, ...measured(row), ...(row.terminalRound != null && { terminalRound: row.terminalRound }) };
  });
}

/** @param {DisplayRoom} room
 * @param {import('./public-page.js').PageViewer} viewer Already authenticated by the room boundary.
 * @param {{ruleSet?:{animals?: readonly import('../../rules/declaration-types.js').AnimalDefinition[]},
 *   pageIdentityEffect?: (name: string) => string | null, pageJudgeLevel?: (name: string) => string | null,
 *   pageCompanionConnections?: (room: DisplayRoom) => readonly { playerId: string; connected: boolean }[]}} [options]
 * @returns {PageDisplay} */
export function pageDisplay(room, viewer, options = {}) {
  const { meta, roster, current } = room;
  const stage = meta.phase;
  const judge = viewer.role === 'judge';
  const viewingAs = { role: viewer.role, playerId: viewer.role === 'player' ? text(viewer.playerId) : null };
  const finished = stage === 'finished';
  // A converted/abandoned room can be closed without confirming its current game.
  // Never fall back from a missing archive to live picks, bindings, ranks or score previews.
  const archive = finished ? confirmedRound(room) : null;
  const draft = finished ? archive?.records?.draft : current.records.draft;
  const revealed = stage === 'settlement' || Boolean(archive);
  const showPrivate = !finished && judge || revealed;
  const history = room.games.flatMap(game => typeof game.number === 'number' && game.confirmedAt
    ? [{ gameNumber: game.number, scores: scoreRows(game.results, game.godResult, true, row => archivedScoreFields(game, row)),
      ...archiveDetails(game) }] : []);
  const scores = finished ? history.find(game => game.gameNumber === meta.gameNumber)?.scores ?? []
    : stage === 'settlement' ? scoreRows(current.skillResults, current.godResult, true, row => settlementScoreFields(room, viewer, row, options.ruleSet))
    : judge ? scoreRows(current.skillResults, current.godResult) : [];
  const rankings = finished ? archive?.rankings : judge || publicPlacements.has(stage) ? current.rankings : null;
  // Companion links live outside the room record; a seat with no report yet is unknown (null), not disconnected.
  const companions = options.pageCompanionConnections?.(room) ?? [];
  const participants = roster.players.map(player => {
    const owner = viewingAs.playerId !== null && viewingAs.playerId === player.id;
    const choice = visibleDraft(draft, stage, meta.gameNumber, player.id, judge || owner, Boolean(archive));
    const index = rankings?.indexOf(player.id) ?? -1;
    return {
      id: player.id,
      name: publicName(room, player),
      seat: number(player.seat),
      number: stage === 'draw' && choice.animalKey === null ? null : number(player.number),
      connected: player.connected !== false,
      companionConnected: companions.find(link => link.playerId === player.id)?.connected ?? null,
      ...choice,
      placement: index >= 0 ? index + 1 : null,
      total: number(room.totals?.[player.id]) ?? 0,
      ...identityEffect(options, player),
      ...botShowcase(room, player),
    };
  });
  const god = roster.god;
  return {
    roomId: room.id,
    title: meta.title ?? '',
    stage,
    gameNumber: meta.gameNumber ?? null,
    plannedGames: meta.plannedGames ?? null,
    revision: meta.revision ?? 0,
    viewingAs,
    standings: finished && !history.some(game => game.scores.some(row => row.total !== null)) ? [] : rankedStandings(room),
    ...(finished && { finished: finishedDisplay(room) }),
    ...(['ban', 'pick'].includes(stage) && { draft: draftDisplay(room) }),
    ...(stage === 'draw' && { draw: drawDisplay(room, viewer, options) }),
    ...(stage === 'lobby' && { lobby: lobbyDisplay(room) }),
    ...(stage === 'playing' && { playing: playingDisplay(room, viewer, options) }),
    ...(stage === 'postgame' && { postgame: postgameDisplay(room, options.ruleSet) }),
    ...(stage === 'settlement' && { settlement: settlementDisplay(room, options.ruleSet) }),
    resultConflicts: judge ? resultConflicts(current.ruleProjection?.lifecycle?.physicalConflicts) : [],
    participants,
    referees: (roster.judges ?? []).map(referee => ({ id: referee.id, name: referee.name ?? '', ...judgeLevel(options, referee) })),
    symbiosis: god ? {
      id: god.id,
      name: god.name ?? '',
      animalKey: showPrivate ? text(draft?.godAnimalKey) : null,
      boundPlayerId: showPrivate ? text(finished ? archive?.godResult?.boundPlayerId : current.god?.boundPlayerId) : null,
      total: number(room.totals?.[god.id]) ?? 0,
      ...identityEffect(options, god),
      ...judgeLevel(options, god),
    } : null,
    scores,
    history,
  };
}
