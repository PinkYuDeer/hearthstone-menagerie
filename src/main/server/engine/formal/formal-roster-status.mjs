import { formalPlayerEvidenceStreams } from "./formal-shared-player-evidence.mjs";
import { eliminationRoundFor } from "#server/engine/skills.mjs";
import { settledEliminationOutcome, settledEliminationProofs } from "#server/engine/settled-eliminations.mjs";

const own = (value, key) => Object.hasOwn(value ?? {}, key);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const rank = value => integer(value, 1, 8) ? value : null;
const phaseOrder = { hero_selection: 0, recruit: 1, combat: 2, complete: 3 };
const stage = event => event.gameRound * 4 + phaseOrder[event.phase];
const cardId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
const cardName = value => typeof value === 'string' && value.trim() && value.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(value) ? value.trim() : null;
const dbId = value => integer(value, 0, Number.MAX_SAFE_INTEGER) ? value : null;
const names = ['hero', 'heroPower', 'lesserTrinket', 'greaterTrinket'];

function heroPowers(value) {
  if (!Array.isArray(value) || value.length > 9) return undefined;
  const powers = [], seen = new Set();
  for (const item of value) {
    if (!object(item)) return undefined;
    const id = dbId(item.dbId), card = cardId(item.cardId);
    if (!(id > 0) && !card) return undefined;
    const power = { dbId: id > 0 ? id : null, cardId: card };
    const key = id > 0 ? `db:${id}` : `card:${card}`;
    if (!seen.has(key)) { powers.push(power); seen.add(key); }
  }
  return powers;
}

function loadout(state, kind) {
  const rawCard = `${kind}CardId`, rawDb = `${kind}DbId`, rawName = `${kind}Name`;
  if (!own(state, rawCard) && (kind === 'hero' || !own(state, rawDb))) return undefined;
  const value = { [rawCard]: cardId(state[rawCard]) };
  if (kind !== 'hero') value[rawDb] = dbId(state[rawDb]);
  if (own(state, rawName)) value[rawName] = cardName(state[rawName]);
  if (kind !== 'hero' && value[rawDb] === 0) {
    value[rawCard] = null;
    if (own(value, rawName)) value[rawName] = null;
  }
  return value;
}

function statesFor(fact) {
  const data = fact.payload.data;
  if (['player_snapshot', 'board_snapshot', 'game_started', 'game_ended', 'identity_observed'].includes(fact.kind) && Array.isArray(data.players)) return data.players;
  if (fact.kind === 'player_changed' && object(data.after)) return [{ ...data.after, playerId: data.playerId }];
  if (fact.kind === 'player_outcome') return [data];
  if (fact.kind === 'player_names_restored' && data.expectedSessionId === fact.payload.sessionId && Array.isArray(data.players)) return data.players;
  return [];
}

function publicGiftBoards(fact, stream) {
  const event = fact.payload, data = event.data;
  // UUID-less owner observations cannot establish a shared game's board. A
  // cached snapshot must also describe the event's own round, not its send time.
  if (!stream.gameUuid || stream.ownObservation || data.round !== event.gameRound) return [];
  if (fact.kind === 'board_snapshot' && event.phase === 'combat'
      && data.localPlayerId === stream.projection.localGamePlayerId
      && data.opponentPlayerId !== data.localPlayerId && data.trigger === 'combat_setup_complete') return [
    { playerId: data.localPlayerId, board: data.friendlyBoard, complete: data.friendlyBoardComplete },
    { playerId: data.opponentPlayerId, board: data.opponentBoard, complete: data.opponentBoardComplete },
  ];
  if (fact.kind === 'recruitment_snapshot' && event.phase === 'recruit'
      && data.viewPlayerId === stream.projection.localGamePlayerId)
    return [{ playerId: data.viewPlayerId, board: data.board, complete: data.quality === 'observed_entities' }];
  return [];
}

function boardDarkGifts({ playerId, board, complete }, round) {
  if (!integer(playerId, 1, 100) || complete !== true || !Array.isArray(board) || board.length > 7) return undefined;
  const entities = new Set(), positions = new Set(), counts = new Map();
  let unknown = false;
  for (const minion of board) {
    // Controller is already resolved to the real game player by the collector,
    // including combat dummy sides. Never assign a mismatched/hidden entity.
    if (!object(minion) || !integer(minion.entityId, 1, Number.MAX_SAFE_INTEGER)
        || entities.has(minion.entityId) || minion.controller !== playerId
        || !['MINION', '4'].includes(minion.cardType) || !cardId(minion.cardId)
        || !['PLAY', '1'].includes(minion.zone) || minion.definitionComplete !== true
        || !integer(minion.position, 1, 7) || positions.has(minion.position)) return undefined;
    entities.add(minion.entityId); positions.add(minion.position);
    if (String(minion.tags?.HAS_DARK_GIFT) === '0') continue;
    const flagsKnown = typeof minion.keywordFlags === 'string' && /^[0-9a-f]{1,8}$/i.test(minion.keywordFlags);
    const effects = Array.isArray(minion.effects)
      ? minion.effects.filter(effect => object(effect) && effect.kind === 'dark_gift') : [];
    // Current complete snapshots omit null optional fields when a normal
    // minion has no keywords or gifts. Omission therefore cannot reject the
    // whole board. Explicit null from an unavailable source stays conservative.
    const unavailable = own(minion, 'darkGifts') && minion.darkGifts === null
      || own(minion, 'keywordFlags') && minion.keywordFlags === null;
    if (unavailable && !flagsKnown && !Array.isArray(minion.darkGifts) && !effects.length
        && !(Number(minion.tags?.HAS_DARK_GIFT) > 0)) return undefined;
    const ids = new Set();
    const add = value => {
      const id = cardId(value);
      if (id) ids.add(id); else unknown = true;
    };
    if (Array.isArray(minion.darkGifts)) {
      if (minion.darkGifts.length > 32) return undefined;
      minion.darkGifts.forEach(add);
    }
    // Older captures carried the explicit gift link in effects. Names and
    // descriptions from captures are intentionally excluded from public rows.
    if (Array.isArray(minion.effects)) {
      if (minion.effects.length > 32) return undefined;
      effects.forEach(effect => add(effect.cardId));
    }
    const flags = flagsKnown ? Number.parseInt(minion.keywordFlags, 16) : 0;
    if (!ids.size && (flags & 0x4000 || Number(minion.tags?.HAS_DARK_GIFT) > 0)) unknown = true;
    // This counts carriers, not stacks. Multiple links/effects on one minion
    // cannot duplicate that minion's contribution to a gift's carrier count.
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return { darkGifts: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([cardId, count]) => ({ cardId, count })),
    darkGiftsUnknown: unknown, darkGiftsRound: round };
}

function putField(fields, key, value, metadata) {
  const prior = fields.get(key);
  if (!prior || metadata.stage >= prior.stage
      && !(metadata.at !== null && prior.at !== null && metadata.at < prior.at)) fields.set(key, { value, ...metadata });
}

// Sequences order one capture only. Across witnesses, use the game stage and
// observation time; an unresolved disagreement stays unknown, independent of
// source IDs, insertion order, or the time an HTTP batch arrived.
function reconcile(candidates) {
  if (!candidates.length) return undefined;
  const latestStage = Math.max(...candidates.map(candidate => candidate.stage));
  let latest = candidates.filter(candidate => candidate.stage === latestStage);
  if (new Set(latest.map(candidate => JSON.stringify(candidate.value))).size === 1) return latest[0].value;
  if (latest.some(candidate => candidate.at === null)) return undefined;
  const latestAt = Math.max(...latest.map(candidate => candidate.at));
  latest = latest.filter(candidate => candidate.at === latestAt);
  return new Set(latest.map(candidate => JSON.stringify(candidate.value))).size === 1 ? latest[0].value : undefined;
}

/** Current game facts safe for every formal room member. This is a read-only
 * projection: animal assignments, skill targets and raw journals never leave it.
 * Missing observations stay unknown, including placement and elimination.
 */
export function projectFormalRosterStatus(room, projections = [], { ownObservations = [] } = {}) {
  if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return { players: [] };
  // A gap cannot prove whole-game totals, but does not invalidate an actually
  // observed hero or current health. Keep strict coverage for scoring callers.
  const streams = formalPlayerEvidenceStreams(room, projections, { allowObservationGaps: true });
  // The authority separately authenticates activity, freshness and capture scope.
  // Validate each UUID-less owner in isolation, retaining only its own binding.
  // This path never contributes to a shared game round or any scoring stream.
  const ownRoom = { ...room, current: { ...room.current, formalCompanion: {} } };
  for (const projection of ownObservations) {
    if (projection?.gameUuid || projection?.roomId !== room.id || projection?.roundNumber !== room.roundNumber
        || Object.keys(projection.bindings ?? {}).length !== 1) continue;
    for (const stream of formalPlayerEvidenceStreams(ownRoom, [projection], { allowObservationGaps: true }))
      streams.push({ ...stream, ownObservation: true });
  }
  const players = (room.players ?? []).filter(player => !player.managed);
  const candidates = new Map(players.map(player => [player.id, new Map()]));
  let gameRound;
  for (const stream of streams) {
    const current = new Map();
    const settledFacts = new Set(settledEliminationProofs(stream.journal, [...stream.accepted])
      .flatMap(group => group.players.map(p => p.outcomeFactId)));
    let latestRound = 0;
    for (const fact of stream.journal) {
      const event = fact.payload, data = event.data;
      if (!integer(event.gameRound, 0, 100) || !own(phaseOrder, event.phase)
          || data.quality === 'coverage_gap') continue;
      // A delayed earlier round must not replace a loadout after the capture
      // has already advanced, even if that newer snapshot omitted the loadout.
      if (event.gameRound < latestRound) continue;
      latestRound = Math.max(latestRound, event.gameRound);
      if (!stream.ownObservation) gameRound = Math.max(gameRound ?? 0, event.gameRound);
      const observedAt = typeof event.observedAt === 'string' ? Date.parse(event.observedAt) : NaN;
      const metadata = { stage: stage(event), at: Number.isFinite(observedAt) ? observedAt : null, ownObservation: stream.ownObservation === true };
      for (const board of publicGiftBoards(fact, stream)) {
        const playerId = stream.bindings[board.playerId], value = boardDarkGifts(board, event.gameRound);
        if (!candidates.has(playerId) || value === undefined) continue;
        const fields = current.get(playerId) ?? new Map(); current.set(playerId, fields);
        putField(fields, 'darkGiftState', value, metadata);
      }
      for (const state of statesFor(fact)) {
        if (!object(state) || state.account?.hi === '0' && state.account?.lo === '0') continue;
        const playerId = stream.bindings[state.playerId];
        if (!candidates.has(playerId) || stream.ownObservation && (playerId !== stream.projection.ownerPlayerId || metadata.at === null)) continue;
        const fields = current.get(playerId) ?? new Map(); current.set(playerId, fields);
        const put = (key, value) => putField(fields, key, value, metadata);
        for (const [key, min, max] of [['health', -1000000, 1000000], ['armor', 0, 1000000], ['tavernTier', 1, 7]])
          if (own(state, key)) put(key, integer(state[key], min, max) ? state[key] : null);
        if (own(state, 'placement')) put('gameRank', rank(state.placement));
        for (const kind of names) {
          const value = loadout(state, kind);
          if (value !== undefined) put(kind, value);
        }
        // This is a complete ordered list. Omission/null means unavailable,
        // while [] explicitly removes all powers. Legacy scalar reports never
        // restore a power that an observed modern list has removed.
        const powers = heroPowers(state.heroPowers);
        if (powers !== undefined) put('heroPowers', powers);
        // Parser participants can mark death from a zero-health snapshot. Only
        // explicit outcomes and confirmed engine facts establish grey status.
        if (fact.kind === 'player_outcome') {
          const finalRank = rank(state.finalPlacement) ?? (state.placementStatus === 'final' ? rank(state.placement) : null);
          if (finalRank !== null && (!settledEliminationOutcome(fact) || settledFacts.has(fact.factId))) put('finalRank', finalRank);
          if (typeof state.eliminated === 'boolean') put('eliminated', state.eliminated);
        }
      }
    }
    for (const [playerId, fields] of current) for (const [key, candidate] of fields) {
      const pool = candidates.get(playerId), values = pool.get(key) ?? [];
      values.push(candidate); pool.set(key, values);
    }
  }
  const confirmedRank = playerId => {
    const places = (room.current?.rankings ?? []).flatMap((id, index) => id === playerId && index < 8 ? [index + 1] : []);
    return places.length === 1 ? places[0] : null;
  };
  const rows = players.map(player => {
    const fields = candidates.get(player.id), read = key => {
      const values = fields.get(key) ?? [], ownValues = values.filter(value => value.ownObservation);
      // Replayed parser runs share observation times. HTTP arrival and run IDs
      // cannot make an older copy replace this authenticated owner's latest state.
      if (ownValues.length) {
        const latestAt = Math.max(...ownValues.map(value => value.at));
        return reconcile(ownValues.filter(value => value.at === latestAt));
      }
      return reconcile(values);
    };
    const confirmed = confirmedRank(player.id), final = read('finalRank');
    const gameRank = confirmed ?? final ?? read('gameRank') ?? null;
    let eliminated = read('eliminated') === true;
    if (confirmed !== null) eliminated = confirmed > 1;
    else if (final !== undefined && final !== null) eliminated = final > 1;
    else {
      try { eliminated ||= eliminationRoundFor(room, player.id) != null; } catch { /* Invalid saved timing is not evidence. */ }
    }
    const row = { playerId: player.id, gameRank, eliminated };
    for (const key of ['health', 'armor', 'tavernTier']) {
      const value = read(key);
      if (value !== undefined) row[key] = value;
    }
    for (const kind of names) Object.assign(row, read(kind));
    const powers = read('heroPowers');
    if (powers !== undefined) row.heroPowers = powers;
    Object.assign(row, read('darkGiftState'));
    return row;
  });
  // Partial independent updates may temporarily claim the same current place.
  // Keep confirmed final records; do not choose another witness by source ID.
  const counts = new Map();
  for (const row of rows) if (row.gameRank !== null) counts.set(row.gameRank, (counts.get(row.gameRank) ?? 0) + 1);
  for (const row of rows) if (counts.get(row.gameRank) > 1 && confirmedRank(row.playerId) === null) row.gameRank = null;
  const seats = new Map(players.map(player => [player.id, player.number ?? player.seat ?? 9]));
  rows.sort((a, b) => (a.gameRank ?? 9) - (b.gameRank ?? 9) || seats.get(a.playerId) - seats.get(b.playerId));
  return { players: rows, ...(gameRound === undefined ? {} : { gameRound }) };
}
