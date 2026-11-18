/**
 * The only place tests spell out the stored room shape. Options name what a room is
 * (who plays, which phase, which records), not where the field is stored; when a field
 * moves, only `buildRoom` and `stored` change.
 */
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { factRecordRows } from '#server/engine/rules/shared/fact-records.mjs';

const CLAIM_HISTORY = ['manualHistory', 'manualRevisionHistory', 'history', 'revisions', 'eventSnapshot'];
export const DEFAULT_BASE_SCORES = Object.freeze([9, 7, 6, 5, 4, 3, 2, 1]);
const META = ['revision', 'phase', 'plannedGames', 'title', 'joinCode', 'createdAt', 'settings', 'testMode', 'testRoom', 'discardedAttempts'];
const ROSTER = ['judges', 'god', 'creator', 'hostName', 'formerPlayers', 'seatHistory', 'offlineDepartures', 'lastMembershipChange'];
const RECORDS = { draft: createDraftRecords, declarations: createDeclarationRecords, facts: createFactRecords,
  decisions: createDecisionRecords, receipts: createReceiptRecords, observations: createObservationRecords };
const pick = (options, keys) => Object.fromEntries(keys.filter(key => options[key] !== undefined).map(key => [key, options[key]]));
const player = row => typeof row === 'string' ? { id: row } : row;

/**
 * A complete, legal stored room. Every record class starts empty; `draft`, `facts` …
 * are merged over the empty class. `binding` is the live god binding, `live` holds any
 * other non-record field still kept on the current game, `extra` any other root field.
 * @param {Record<string, any>} [options]
 */
export function buildRoom(options = {}) {
  const { id = 'room', game = 1, baseScores = DEFAULT_BASE_SCORES, players = [], games = [],
    binding = {}, live = {}, extra = {}, rulesVersion } = options;
  const records = Object.fromEntries(Object.entries(RECORDS).map(([name, create]) => [name,
    { ...(name === 'draft' && rulesVersion ? create({ rulesVersion }) : create()), ...options[name] }]));
  return { id, meta: { phase: 'playing', revision: 0, gameNumber: game, baseScores: [...baseScores], ...pick(options, META) },
    roster: { ...pick(options, ROSTER), players: players.map(player) }, games,
    current: { records, god: binding, ...live }, ...extra };
}

/**
 * Read a stored room by what it is. Tests that assert saved records use this instead
 * of walking the stored shape. Getters return the live objects, so pushes stay visible.
 * @param {Record<string, any>} room
 */
export function stored(room) {
  return {
    /** The room itself, only to hand to production functions; tests do not walk it. */
    get room() { return room; },
    get id() { return room.id; },
    get phase() { return room.meta?.phase; },
    get game() { return room.meta?.gameNumber; },
    get revision() { return room.meta?.revision; },
    get baseScores() { return room.meta?.baseScores; },
    get plannedGames() { return room.meta?.plannedGames; },
    get title() { return room.meta?.title; },
    get joinCode() { return room.meta?.joinCode; },
    get createdAt() { return room.meta?.createdAt; },
    get settings() { return room.meta?.settings; },
    get testRoom() { return room.meta?.testRoom; },
    get testMode() { return room.meta?.testMode; },
    get discardedAttempts() { return room.meta?.discardedAttempts; },
    get players() { return room.roster?.players; },
    get judges() { return room.roster?.judges; },
    get god() { return room.roster?.god; },
    get creator() { return room.roster?.creator; },
    get hostName() { return room.roster?.hostName; },
    get formerPlayers() { return room.roster?.formerPlayers; },
    get seatHistory() { return room.roster?.seatHistory; },
    get offlineDepartures() { return room.roster?.offlineDepartures; },
    get lastMembershipChange() { return room.roster?.lastMembershipChange; },
    get games() { return room.games; },
    get records() { return room.current?.records; },
    get draft() { return room.current?.records?.draft; },
    get declarations() { return room.current?.records?.declarations; },
    get facts() { return room.current?.records?.facts; },
    get decisions() { return room.current?.records?.decisions; },
    get receipts() { return room.current?.records?.receipts; },
    get observations() { return room.current?.records?.observations; },
    get binding() { return room.current?.god; },
    get live() { return room.current; },
    /** Projected cumulative totals and winners; live scores of the current game are `live.skillResults`. */
    get totals() { return room.totals; },
    get winnerIds() { return room.winnerIds; },
    get uses() { return room.current?.records?.declarations?.uses ?? []; },
    /** One declaration with its review decision and the live execution state the rules derived for it. */
    use(id) { return room.current?.records?.declarations?.uses?.find(use => use.id === id); },
    review(id) { return room.current?.records?.decisions?.declarationReviews?.find(review => review.id === id); },
    execution(id) { return room.current?.ruleProjection?.executionStates?.[id]; },
    /**
     * Saved reports of one fact collection (combatEvents, combatClaims, battleClaims, damageClaims …): the participant's
     * claim with the judge decision recorded against it. History entries describe the measurement and come from the claim.
     */
    reports(collection) {
      return factRecordRows(room, collection).map(({ claim, review, source }) => ({
        ...(source && !claim ? { id: source.reference.key.id } : {}), ...claim, ...review,
        ...Object.fromEntries(CLAIM_HISTORY.filter(key => claim?.[key]).map(key => [key, claim[key]])) }));
    },
  };
}

/** Write one room fact by name, the counterpart of `stored` for fixtures that change a built room. */
export function setStored(room, name, value) {
  if (['phase', 'revision', 'title', 'settings', 'testRoom', 'testMode', 'plannedGames', 'baseScores', 'discardedAttempts'].includes(name)) room.meta[name] = value;
  else if (name === 'game') room.meta.gameNumber = value;
  else if (ROSTER.includes(name)) (room.roster ??= {})[name] = value;
  else if (name === 'players') (room.roster ??= {}).players = value;
  else if (name === 'games') room.games = value;
  else if (name === 'binding') room.current.god = value;
  else throw new TypeError(`Unknown stored room field: ${name}`);
  return room;
}

/** A shallow copy of a stored room with some facts replaced; the original is not changed. */
export function withStored(room, changes) {
  const copy = { ...room, meta: { ...room.meta }, roster: { ...room.roster }, current: { ...room.current } };
  for (const [name, value] of Object.entries(changes)) setStored(copy, name, value);
  return copy;
}
