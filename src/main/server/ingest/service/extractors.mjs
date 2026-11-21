import { contentHash } from "./store.mjs";

const own = (value, key) => Object.hasOwn(value ?? {}, key);
// SourceReducer deep-freezes every event before extraction and freezes each
// round summary afterwards, so summaries share immutable event subtrees
// instead of cloning them on every re-extraction of a dirty round.
const copy = value => value;
const pick = (value, fields) => Object.fromEntries(fields.filter(k => own(value, k)).map(k => [k, copy(value[k])]));
const playerFields = ['playerId', 'name', 'fullBattleTag', 'battleTag', 'accountHi', 'accountLo', 'heroCardId',
  'heroPowerCardId', 'health', 'armor', 'tavernTier', 'tavernLevel', 'leaderboardPlace', 'placement', 'rank',
  'finalPlacement', 'final', 'terminalEvidence', 'playState', 'placementStatus', 'eliminated', 'evidence',
  'settlement', 'eliminationRound', 'eliminationEvidence', 'opponentPlayerId',
  'nextOpponentPlayerId', 'endHealth', 'endHealthConfirmed', 'handCount', 'trinketCardId', 'trinketDbId',
  'heroPowerDbId', 'heroPowers', 'lesserTrinketDbId', 'greaterTrinketDbId', 'questReward', 'heroPowerQuestReward',
  'quality', 'boundary', 'complete',
  'damageCap', 'damageCapEnabled', 'immune', 'iceBlock', 'iceBlockEntityIds'];
const cardId = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : null;
const boardFields = ['entityId', 'controller', 'cardType', 'cardId', 'dbId', 'zone', 'position', 'definitionComplete',
  'attack', 'health', 'maxHealth', 'damage', 'armor', 'tier', 'tavernTier', 'races', 'race', 'tribes',
  'golden', 'premium', 'darkGifts', 'effects', 'keywordFlags', 'tags'];
const RESOURCE_COUNTS = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const minion = value => ['MINION', '4'].includes(value);
const spell = value => ['SPELL', '5', 'BATTLEGROUND_SPELL', '42'].includes(value);
const resourceTypes = new Set(['MINION', '4', 'SPELL', '5', 'BATTLEGROUND_SPELL', '42', 'HERO', '3',
  'WEAPON', '7', 'HERO_POWER', '10', 'ENCHANTMENT', '6', 'LOCATION', '39']);
// Validate the already-captured private entities once, then discard their
// identities. An uploaded resourceProof is never read or trusted here.
function upgradeResourceProof(event) {
  const value = event.payload, missing = [], seen = new Set(), counts = Object.fromEntries(RESOURCE_COUNTS.map(key => [key, 0]));
  const playerId = Number.isSafeInteger(value.playerId) && value.playerId >= 1 ? value.playerId : null;
  if (!Number.isSafeInteger(value.playerId) || value.playerId < 1) missing.push('playerId:unknown');
  const inputs = {};
  for (const [field, zone, alias, maximum] of [['board', 'PLAY', '1', 7], ['hand', 'HAND', '3', 20]]) {
    if (value[`${field}Complete`] !== true) missing.push(`${field}Complete:unproven`);
    const cards = value[field];
    if (!Array.isArray(cards) || cards.length > maximum) { missing.push(`${field}:invalid`); inputs[field] = null; continue; }
    inputs[field] = Array.from(cards, (entity, index) => {
      const path = `${field}.${index}`, object = entity && typeof entity === 'object' && !Array.isArray(entity);
      const input = Object.fromEntries(['entityId', 'controller', 'owner', 'ownerPlayerId', 'cardId', 'cardType', 'zone', 'definitionComplete']
        .map(key => [key, object && (typeof entity[key] === 'string' || typeof entity[key] === 'boolean'
          || typeof entity[key] === 'number' && Number.isFinite(entity[key])) ? entity[key] : null]));
      if (!object) { missing.push(`${path}:invalid`); return input; }
      if (!Number.isSafeInteger(entity.entityId) || entity.entityId < 1 || entity.entityId > 1_000_000) missing.push(`${path}.entityId:invalid`);
      else if (seen.has(entity.entityId)) missing.push(`${path}.entityId:duplicate`); else seen.add(entity.entityId);
      if (entity.controller !== value.playerId || ['owner', 'ownerPlayerId'].some(key => own(entity, key) && entity[key] !== value.playerId))
        missing.push(`${path}.controller:mismatch`);
      if (entity.definitionComplete !== true) missing.push(`${path}.definitionComplete:unproven`);
      if (!cardId(entity.cardId)) missing.push(`${path}.cardId:unknown`);
      if (!resourceTypes.has(entity.cardType) || field === 'board' && !minion(entity.cardType)) missing.push(`${path}.cardType:unknown`);
      if (![zone, alias].includes(entity.zone)) missing.push(`${path}.zone:mismatch`);
      if (minion(entity.cardType)) counts[field === 'board' ? 'boardMinionCount' : 'handMinionCount']++;
      if (field === 'hand' && spell(entity.cardType)) {
        if (['TB_BaconShop_HP_008a', 'BG28_810'].includes(entity.cardId)) counts.coinSpellCount++;
        if (entity.cardId === 'BG28_571') counts.bloodCoinSpellCount++;
        if (entity.cardId === 'BG36_303') counts.corruptedCoinSpellCount++;
      }
      return input;
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return { version: 1, validated: true, complete: missing.length === 0, playerId,
    counts: missing.length ? null : counts, missing: [...new Set(missing)].sort(),
    inputDigest: contentHash({ playerId,
      boardComplete: value.boardComplete === true, handComplete: value.handComplete === true, ...inputs }),
    inputProof: { eventId: reference(event).eventId } };
}
function compactEntity(value) {
  const result = pick(value, boardFields);
  if (value.metadata && typeof value.metadata === 'object') result.metadata = pick(value.metadata,
    ['race', 'races', 'tavernTier', 'raceSource', 'tavernTierSource', 'catalogBuild', 'catalogSourceSha256',
      'gameBuild', 'catalogVersionStatus']);
  return result;
}
function compact(_event, value) {
  if (_event.kind === 'public_combat_memory') return { ...pick(value, ['gameUuid', 'quality']),
    entries: Array.isArray(value.entries) ? value.entries.slice(0, 256).filter(item => item && typeof item === 'object')
      .map(item => pick(item, ['ownerId', 'opponentId', 'listOrdinal', 'damage', 'damageTarget'])) : [] };
  const result = pick(value, ['gameUuid', 'gameType', 'round', 'boundary', 'terminalEvidence', 'reason', 'from', 'to',
    'lastCompleteSeq', 'complete', 'quality', 'phase', 'playerId', 'localPlayerId', 'opponentPlayerId', 'playerIds',
    'outcome', 'result', 'damage', 'damageApplied', 'damageDealt', 'healthLost', 'armorLost', 'attackValue',
    'attackerEntityId', 'defenderEntityId', 'issues', 'lethal', 'source', 'observedRound',
    'targetRound', 'killerPlayerId', 'victimPlayerId', 'trigger', 'localBoardComplete', 'friendlyBoardComplete',
    'opponentBoardComplete', 'viewPlayerId', 'action', 'fromValue', 'toValue', 'fromTier', 'toTier', 'canUpgrade', 'tier', 'gold',
    'coinCap', 'coinCapEvidence', 'stateQuality', 'final', 'cost', 'resources', 'upgradeCost', 'availableCoins', 'boardMinionCount', 'handMinionCount', 'coinSpellCount',
    'bloodCoinSpellCount', 'corruptedCoinSpellCount', 'shortfall', 'boardComplete', 'handComplete',
    'tavernTier', 'maximumTavernTier', 'choiceId', 'selectionId', 'category', 'choiceType', 'origin', 'opportunity',
    'offered', 'selected', 'countMin', 'countMax', 'build',
    'catalogHash', 'catalogStatus', 'processRunning', 'scene', 'stage', 'spectating', 'basis', 'health', 'armor',
    'immune', 'iceBlock', 'damageCap', 'protection', 'localProtection', 'opponentProtection', 'pairingScope', 'evidence']);
  for (const field of ['board', 'friendlyBoard', 'opponentBoard']) if (_event.kind !== 'tavern_upgrade_affordability' && Array.isArray(value[field]))
    result[field] = value[field].map(compactEntity);
  if (_event.kind === 'tavern_upgrade_affordability') result.resourceProof = upgradeResourceProof(_event);
  if (['selection_snapshot', 'selection_picked'].includes(_event.kind)) {
    for (const field of ['candidates', 'selected']) if (Array.isArray(value[field]))
      result[field] = value[field].map(entity => entity && typeof entity === 'object' ? compactEntity(entity) : entity);
    if (value.source && typeof value.source === 'object') result.source = compactEntity(value.source);
    if (value.origin && typeof value.origin === 'object') result.origin = pick(value.origin,
      ['kind', 'sourceEntityId', 'sourceCardId', 'round', 'order', 'evidence']);
    if (value.opportunity && typeof value.opportunity === 'object') result.opportunity = pick(value.opportunity,
      ['playerId', 'buttonEntityId', 'remaining', 'used', 'evidence']);
  }
  if (Array.isArray(value.players)) result.players = value.players.map(p => pick(p, playerFields));
  // The seq/eventRef can reload additional raw evidence from SQLite for a rule
  // audit; unknown/private shop payload is never copied into a round summary.
  return result;
}
export const CONTEXT_KINDS = new Set(['session_context', 'role_changed', 'perspective_changed']);
export const IDENTITY_KINDS = new Set(['identity_observed', 'player_registered', 'player_name_observed', 'player_names_restored']);
function exactPlayerIdentity(player) {
  // Current Core preserves the complete observed BattleTag in name. Promote
  // only that exact syntax; a display name alone never establishes a tag.
  if (player && typeof player.name === 'string' && player.fullBattleTag == null
      && /^.+#[0-9]{4,10}$/.test(player.name)) return { ...player, fullBattleTag: player.name };
  return player;
}
export function playerRows(event) {
  const p = event.payload;
  if (Array.isArray(p.players)) return p.players.map(exactPlayerIdentity);
  if (p.after && p.playerId != null) return [exactPlayerIdentity({ ...p.after, playerId: p.playerId })];
  if (p.player && typeof p.player === 'object') return [exactPlayerIdentity(p.player)];
  if (p.playerId != null || event.subjectPlayerId != null)
    return [exactPlayerIdentity({ ...p, playerId: p.playerId ?? event.subjectPlayerId })];
  return [];
}
export function eventSubjects(event) {
  const p = event.payload;
  return [...new Set([event.subjectPlayerId, p.playerId, p.localPlayerId, p.opponentPlayerId,
    p.viewPlayerId, ...playerRows(event).map(x => x.playerId)].filter(x => x != null))];
}
function reference(event) {
  return { ...copy(event.evidence ?? {}), eventId: event.evidence?.eventId ?? `${event.captureId}:${event.seq}`,
    ...(typeof event.observedAt === 'string' && event.observedAt.length <= 64 && Number.isFinite(Date.parse(event.observedAt))
      ? { observedAt: event.observedAt } : {}) };
}
function record(event, value, context) {
  return { seq: event.seq, phase: event.phase, observedRound: event.gameRound, value: copy(value),
    evidence: reference(event), visibility: event.visibility, ownerPlayerId: event.evidence?.ownerPlayerId ?? null,
    sourceContext: recordContext(context) };
}
// Per-event extraction output is a pure function of the frozen event, its
// round, source and context object (memoized per context generation).
// Re-extracting a dirty round therefore only reassembles cached pieces.
const eventPieces = new WeakMap();
const LIST_FIELDS = ['boundaries', 'continuity', 'battles', 'combatOpenings',
  'protections', 'recruitment', 'affordability', 'activities', 'buildObservations', 'coinCaps'];
const PLAYER_KINDS = new Set(['player_snapshot', 'player_changed', 'player_outcome', 'game_started', 'game_ended',
  'board_snapshot', ...IDENTITY_KINDS]);
const COMBAT_KINDS = new Set(['combat_pairing', 'combat_result', 'public_combat_history', 'public_combat_memory']);

const CONTEXT_FIELDS = ['gameUuid', 'physicalGameUuid', 'gameType', 'gameTypeRaw', 'localRole', 'role', 'localPlayer',
  'localPlayerId', 'perspectiveOwner', 'intervalId', 'generation', 'bindingConflict', 'gameTypeConflict',
  'perspectiveOwnerOutsideRoom', 'watchedPlayerInRoom', 'isSpectating'];
// Every record from one context interval shares one frozen sourceContext.
const recordContexts = new WeakMap();
function recordContext(context) {
  let value = Object.isFrozen(context) ? recordContexts.get(context) : null;
  if (!value) {
    value = Object.freeze({ ...pick(context, CONTEXT_FIELDS), perspectiveOwner: copy(context.perspectiveOwner ?? null) });
    if (Object.isFrozen(context)) recordContexts.set(context, value);
  }
  return value;
}
function extractEvent(event, scope) {
  const pieces = { players: [], selections: [] };
  const occurrence = value => record(event, value, scope.context);
  for (const field of LIST_FIELDS) pieces[field] = [];
  const observePlayer = p => {
    if (p.playerId == null) return;
    const observed = pick(p, playerFields);
    observed.kind = event.kind;
    if (event.kind === 'player_snapshot' && Array.isArray(event.payload.players)) {
      const frame = event.payload.players;
      // Compute before summary/snapshot deduplication. An identical ninth row
      // must not turn a malformed frame into an apparently atomic eight-player one.
      observed.framePlayerCount = frame.length;
      observed.framePlayerIdsUnique = Object.keys(frame).length === frame.length
        && frame.every(player => player && !Array.isArray(player) && Number.isSafeInteger(player.playerId) && player.playerId >= 0)
        && new Set(frame.map(player => player.playerId)).size === frame.length;
      observed.frameBoundary = event.payload.boundary ?? null;
      observed.frameQuality = event.payload.quality ?? null;
      if (own(event.payload, 'complete')) observed.frameComplete = event.payload.complete;
    }
    if (!own(observed, 'boundary')) {
      const boundary = event.payload.boundary ?? (event.kind === 'board_snapshot' ? event.payload.trigger : null);
      if (typeof boundary === 'string') observed.boundary = boundary;
    }
    if (!own(observed, 'quality') && own(event.payload, 'quality')) observed.quality = event.payload.quality;
    pieces.players.push([p.playerId, occurrence(observed), observed]);
  };
  const p = compact(event, event.payload);
  if (event.kind === 'coin_cap_snapshot') pieces.coinCaps.push({ ...occurrence({ ...pick(p,
    ['playerId', 'coinCap', 'coinCapEvidence', 'trigger', 'stateQuality', 'final']), kind: event.kind }),
    subjectPlayerId: event.subjectPlayerId ?? null });
  if (['game_started', 'game_ended', 'round_changed'].includes(event.kind)) pieces.boundaries.push(occurrence({ ...p, kind: event.kind }));
  if (['coverage_gap', 'session_interrupted', 'spectator_ended'].includes(event.kind)) pieces.continuity.push(occurrence({ ...p, kind: event.kind }));
  if (CONTEXT_KINDS.has(event.kind)) {
    const fields = ['gameUuid', 'gameType', 'gameTypeRaw', 'localRole', 'role', 'localPlayerId', 'perspectiveOwner'];
    const beforeContext = pick(scope.previousContext, fields), afterContext = pick(scope.context, fields);
    if (contentHash(beforeContext) !== contentHash(afterContext)) pieces.continuity.push(occurrence({ kind: event.kind,
      reason: 'source_context_changed', beforeContext, afterContext,
      ...pick(event.payload, ['appliesFromSeq', 'appliesThroughSeq']) }));
  }
  if (PLAYER_KINDS.has(event.kind)) for (const player of playerRows(event)) observePlayer(player);
  if (COMBAT_KINDS.has(event.kind)) pieces.battles.push(occurrence({ ...p, kind: event.kind }));
  if (event.kind === 'board_snapshot') pieces.combatOpenings.push(occurrence(p));
  if (event.kind === 'combat_start_protection') pieces.protections.push(occurrence(p));
  if (event.kind === 'recruitment_snapshot') pieces.recruitment.push(occurrence(p));
  if (event.kind === 'tavern_upgrade_affordability') pieces.affordability.push(occurrence(p));
  if (['tavern_upgraded', 'player_activity'].includes(event.kind)) pieces.activities.push(occurrence({ ...p, kind: event.kind }));
  if (['selection_snapshot', 'selection_picked'].includes(event.kind)) {
    const key = p.choiceId ?? p.selectionId ?? `${p.category ?? 'unknown'}:${p.origin ?? 'unknown'}`;
    pieces.selections.push([key, occurrence({ kind: event.kind, ...p })]);
  }
  if (event.kind === 'game_build_observed') pieces.buildObservations.push(occurrence({ ...p, kind: event.kind }));
  return pieces;
}

/** Rows of the client's public combat list (PlayerLeaderboardManager
 * m_combatHistory, read by the memory bridge). Entry k of a player's list is
 * that player's (k+1)-th combat. Every player fights once per round from
 * round 1 until eliminated (a ghost fight included), so the entry is round
 * k+1. Live captures matched the Power log's own opponent and the damaged
 * hero's health and armor loss for every comparable entry.
 * Only rounds finished before the read count. Two rows of one fight that
 * disagree in the same read are both dropped. Both sides of a fight are
 * appended together, so a row whose opponent has no row of that round in the
 * same read is a fight against a ghost: an eliminated player's list stops.
 * damageTarget names the hero that took the damage (100000 means a tie). The
 * game's isDefeated flag does not say who died, so it is never used. */
export function memoryCombatRows(event) {
  const observed = event.gameRound, entries = event.payload?.entries;
  if (!Number.isSafeInteger(observed) || observed < 2 || !Array.isArray(entries)) return [];
  const player = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
  const rows = new Map(), dropped = new Set();
  for (const entry of entries.slice(0, 256)) {
    if (!entry || !player(entry.ownerId) || !player(entry.opponentId) || entry.ownerId === entry.opponentId
        || !Number.isSafeInteger(entry.listOrdinal) || entry.listOrdinal < 0
        || entry.listOrdinal + 1 > observed || entry.listOrdinal + 1 === observed && event.phase !== 'complete'
        || !Number.isSafeInteger(entry.damage) || entry.damage < 0 || entry.damage > 1_000_000) continue;
    const taken = entry.damageTarget === entry.ownerId, dealt = entry.damageTarget === entry.opponentId;
    if (entry.damage > 0 && !taken && !dealt) continue;
    const key = `${entry.ownerId}:${entry.listOrdinal}`;
    if (rows.has(key)) { dropped.add(key); continue; }
    rows.set(key, { playerId: entry.ownerId, gameRound: entry.listOrdinal + 1, opponentPlayerId: entry.opponentId,
      damageTaken: taken ? entry.damage : 0, damageDealt: dealt ? entry.damage : 0 });
  }
  for (const [key, row] of rows) {
    const mirror = rows.get(`${row.opponentPlayerId}:${row.gameRound - 1}`);
    if (!mirror && !dropped.has(`${row.opponentPlayerId}:${row.gameRound - 1}`)) row.ghost = true;
    if (mirror && (mirror.opponentPlayerId !== row.playerId || mirror.damageTaken !== row.damageDealt
        || mirror.damageDealt !== row.damageTaken)) dropped.add(key).add(`${row.opponentPlayerId}:${row.gameRound - 1}`);
  }
  return [...rows].filter(([key]) => !dropped.has(key)).map(([, row]) => row);
}

function cachedPieces(event, scope) {
  const cached = Object.isFrozen(event) ? eventPieces.get(event) : null;
  if (cached && cached.round === scope.round && cached.captureId === scope.captureId
      && cached.context === scope.context && cached.previousContext === scope.previousContext) return cached.pieces;
  const pieces = extractEvent(event, scope);
  if (Object.isFrozen(event)) eventPieces.set(event, { round: scope.round, captureId: scope.captureId,
    context: scope.context, previousContext: scope.previousContext, pieces });
  return pieces;
}

export function extractRound(events, { round, captureId, contextAt, confirmedBy = null }) {
  const summary = { round, players: {}, selections: {}, ...Object.fromEntries(LIST_FIELDS.map(field => [field, []])),
    closed: confirmedBy != null, confirmedBy, firstSeq: events[0]?.seq ?? null, lastSeq: events.at(-1)?.seq ?? null };
  for (const event of events) {
    const pieces = cachedPieces(event, { round, captureId, context: contextAt(event.seq),
      previousContext: CONTEXT_KINDS.has(event.kind) ? contextAt(event.seq - 1) : null });
    for (const [playerId, observation, observed] of pieces.players) {
      const player = summary.players[playerId] ??= { playerId, observations: [], latest: {} };
      player.observations.push(observation);
      Object.assign(player.latest, observed);
    }
    for (const field of LIST_FIELDS) for (const value of pieces[field]) summary[field].push(value);
    for (const [key, value] of pieces.selections) (summary.selections[key] ??= []).push(value);
  }
  return summary;
}
