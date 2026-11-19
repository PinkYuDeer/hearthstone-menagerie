import { clockObservation } from '#server/engine/rules/facts/game-clock.mjs';

import { actualBattleValue } from '#server/engine/rules/facts/support/combat-result.mjs';
import { contentHash } from "./store.mjs";
import { nativeWarbandRows } from "./native-warband.mjs";

// The producer contract is enforced at makeClaim, including mapped field branches.
// It advertises existing observations and grants no animal-rule read permission.
export const EXTRACTED_CLAIM_KINDS = Object.freeze(['identity.name', 'identity.fullBattleTag',
  'player.health_observed', 'player.tavern_tier', 'player.armor', 'player.hero', 'player.hero_powers',
  'player.trinket_lesser', 'player.trinket_greater', 'player.quest_rewards', 'placement.final',
  'elimination.round', 'player.health_end', 'player.leaderboard_current', 'player.leaderboard_place',
  'game.ended', 'player.ended', 'game.clock', 'battle.pair', 'battle.result', 'battle.damage',
  'battle.actual', 'battle.ghost', 'battle.public', 'kill.actor', 'player.tribe', 'player.triples',
  'player.tribe_native', 'leaderboard.snapshot']);
const extractedClaimKinds = new Set(EXTRACTED_CLAIM_KINDS);
export const EXTRACTOR_CAPABILITIES = Object.freeze({ produce: extractRound, claimKinds: EXTRACTED_CLAIM_KINDS });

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
const dbId = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const cardId = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : null;
const portraitCardId = value => cardId(value) && !value.startsWith('TB_BaconShopBob')
  && !['TB_BaconShop_HERO_PH', 'TB_BaconShop_HERO_KelThuzad'].includes(value) ? value : null;
// The observed hero power list (Finley, multi-power heroes) or the single power.
function heroPowers(p) {
  const raw = Array.isArray(p.heroPowers) ? p.heroPowers
    : own(p, 'heroPowerDbId') || own(p, 'heroPowerCardId') ? [{ dbId: p.heroPowerDbId, cardId: p.heroPowerCardId }] : null;
  if (!raw) return undefined;
  const powers = raw.slice(0, 9).map(power => ({ dbId: dbId(power?.dbId), cardId: cardId(power?.cardId) }))
    .filter(power => power.dbId || power.cardId);
  return powers.length ? powers : null;
}
// The quest rewards the in-game leaderboard shows for every hero: a quest's
// (seasonal quests) and a hero power's (Denathrius), and whether each is earned.
function questRewards(p) {
  const rewards = [['questReward', 'quest'], ['heroPowerQuestReward', 'hero_power']].flatMap(([field, source]) => {
    const reward = p[field];
    return reward && typeof reward === 'object' && dbId(reward.dbId)
      ? [{ source, dbId: reward.dbId, cardId: cardId(reward.cardId), completed: reward.completed === true }] : [];
  });
  return rewards.length ? rewards : undefined;
}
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
    'attackerEntityId', 'defenderEntityId', 'issues', 'lethal', 'ghost', 'source', 'observedRound',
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
export const STATE_KINDS = new Set(['game_state', 'game_build_observed']);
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
    sourceContext: claimContext(context) };
}
const finalStates = new Set(['LOST', 'WON', 'TIED', 'CONCEDED']);
const TRIBES = ['BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL', 'MURLOC', 'NAGA', 'PIRATE', 'QUILBOAR', 'UNDEAD', 'ABERRATION'];
// An all-tribe minion counts toward every tribe; a board with no unique most
// common tribe (including an empty or tribeless one) is a mixed warband.
export function boardTribe(board) {
  const counts = new Map();
  let all = 0;
  for (const minion of board.slice(0, 7)) {
    const races = minion?.metadata?.races ?? minion?.races ?? (minion?.metadata?.race ? [minion.metadata.race] : []);
    if (!Array.isArray(races)) continue;
    if (races.includes('ALL')) { all++; continue; }
    for (const race of new Set(races)) if (TRIBES.includes(race)) counts.set(race, (counts.get(race) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[1]?.[1] === ranked[0][1]) return { tribe: null };
  return { tribe: ranked[0][0], count: ranked[0][1] + all };
}

// Per-event extraction output is a pure function of the frozen event, its
// round, source, context object (memoized per context generation) and, for
// combat events, whether the subject has a scheduled pairing in the round.
// Re-extracting a dirty round therefore only reassembles cached pieces.
const eventPieces = new WeakMap();
const LIST_FIELDS = ['boundaries', 'continuity', 'battles', 'eliminations', 'placements', 'combatOpenings',
  'protections', 'recruitment', 'affordability', 'activities', 'buildObservations', 'states', 'coinCaps'];
const PLAYER_KINDS = new Set(['player_snapshot', 'player_changed', 'player_outcome', 'game_started', 'game_ended',
  'board_snapshot', ...IDENTITY_KINDS]);
const COMBAT_KINDS = new Set(['combat_pairing', 'combat_result', 'public_combat_history', 'public_combat_memory']);

const CONTEXT_FIELDS = ['gameUuid', 'physicalGameUuid', 'gameType', 'gameTypeRaw', 'localRole', 'role', 'localPlayer',
  'localPlayerId', 'perspectiveOwner', 'intervalId', 'generation', 'bindingConflict', 'gameTypeConflict',
  'perspectiveOwnerOutsideRoom', 'watchedPlayerInRoom', 'isSpectating'];
// Every claim from one context interval shares one frozen sourceContext.
const claimContexts = new WeakMap();
function claimContext(context) {
  let value = Object.isFrozen(context) ? claimContexts.get(context) : null;
  if (!value) {
    value = Object.freeze({ ...pick(context, CONTEXT_FIELDS), perspectiveOwner: copy(context.perspectiveOwner ?? null) });
    if (Object.isFrozen(context)) claimContexts.set(context, value);
  }
  return value;
}
function makeClaim(event, kind, subjectPlayerId, value, extra, { round, captureId, context }) {
  if (!extractedClaimKinds.has(kind)) throw new Error(`Unknown extracted claim capability: ${kind}`);
  if (subjectPlayerId == null || value == null) return null;
  const gameScoped = kind.startsWith('identity.') || ['placement.final', 'elimination.round', 'game.ended', 'player.ended', 'player.tribe_native'].includes(kind);
  return { kind, subjectPlayerId, gameRound: gameScoped ? null : round || null, value: copy(value),
    evidenceRefs: [reference(event)], sourceId: captureId, perspectiveOwner: context.perspectiveOwner ?? null,
    sourceSeq: event.seq,
    sourceContext: claimContext(context),
    visibility: event.visibility ?? 'public', ownerPlayerId: event.evidence?.ownerPlayerId ?? null,
    quality: event.payload.quality ?? event.evidence?.quality ?? 'observed',
    completeness: event.payload.complete ?? event.evidence?.complete ?? null,
    observedRound: event.gameRound ?? null, ...extra };
}

function extractEvent(event, scope, scheduled) {
  const pieces = { claims: [], players: [], selections: [] };
  const occurrence = value => record(event, value, scope.context);
  for (const field of LIST_FIELDS) pieces[field] = [];
  const claim = (kind, subjectPlayerId, value, extra = {}) => {
    const value_ = makeClaim(event, kind, subjectPlayerId, value, extra, scope);
    if (value_) pieces.claims.push(value_);
  };
  const clock = clockObservation(event, scope.context);
  if (event.kind === 'native_warband_summary') for (const row of nativeWarbandRows(event, scope.context))
    claim('player.tribe_native', row.playerId, row.value, { nativeGameUuid: event.payload.gameUuid,
      visibility: 'public', ownerPlayerId: null, quality: 'supplementary', completeness: true,
      evidenceRefs: [{ eventId: event.evidence?.eventId ?? `${scope.captureId}:${event.seq}`, observedAt: event.observedAt }],
      roundAssociation: 'unknown', autoAdjudication: false });
  if (clock) claim('game.clock', clock.subjectPlayerId, clock.value, { requestId: clock.requestId,
    visibility: 'public', ownerPlayerId: null, quality: 'observed_boundary', completeness: true });
  if (event.kind === 'player_snapshot' && Array.isArray(event.payload.players)
      && (event.payload.boundary === 'lethal_combat' && Number.isSafeInteger(event.payload.victimPlayerId)
        || event.payload.boundary === 'round_start' && event.phase === 'recruit'
        || event.payload.boundary === 'game_end' && event.phase === 'complete')) {
    const players = event.payload.players;
    if (players.length === 8 && new Set(players.map(player => player.playerId)).size === 8
        && new Set(players.map(player => player.placement)).size === 8
        && players.every(player => Number.isSafeInteger(player.playerId)
          && Number.isSafeInteger(player.placement) && player.placement >= 1 && player.placement <= 8
          && Number.isSafeInteger(player.health))) {
      claim('leaderboard.snapshot', players.map(player => player.playerId).sort((a, b) => a - b)[0], {
        phase: event.phase, boundary: event.payload.boundary,
        ...(event.payload.boundary === 'lethal_combat' ? { victimPlayerId: event.payload.victimPlayerId } : {}),
        players: players.map(player => ({ playerId: player.playerId, place: player.placement, health: player.health,
          ...(Number.isSafeInteger(player.armor) && player.armor >= 0 ? { armor: player.armor } : {}) }))
          .sort((a, b) => a.place - b.place),
      }, { requestId: event.payload.boundary === 'lethal_combat' ? `lethal:${event.payload.victimPlayerId}` : event.payload.boundary });
    }
  }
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
    for (const [field, kind] of [['name', 'identity.name'], ['fullBattleTag', 'identity.fullBattleTag'],
      ['battleTag', 'identity.fullBattleTag'], ['health', 'player.health_observed'],
      ['tavernTier', 'player.tavern_tier'], ['tavernLevel', 'player.tavern_tier'], ['armor', 'player.armor'],
      ['opponentPlayerId', 'battle.pair']]) {
      if (own(p, field)) claim(kind, p.playerId, p[field]);
    }
    // The local player's hero-selection snapshots may still describe an
    // offered or placeholder hero; its choice is shown by the companion. Any
    // other player's hero is only revealed once chosen, so it is published as
    // soon as it appears and each seat completes on its own. Gameplay heroes
    // stay round-scoped so a later legitimate transformation is a new fact.
    const localId = scope.context.localPlayerId ?? scope.context.localPlayer?.playerId;
    if (portraitCardId(p.heroCardId) && (scope.round >= 1 && event.phase !== 'hero_select'
        || event.phase === 'hero_select' && localId != null && p.playerId !== localId))
      claim('player.hero', p.playerId, p.heroCardId);
    const powers = heroPowers(p);
    if (powers !== undefined) claim('player.hero_powers', p.playerId, powers);
    for (const [field, kind] of [['lesserTrinketDbId', 'player.trinket_lesser'], ['greaterTrinketDbId', 'player.trinket_greater']])
      if (own(p, field) && dbId(p[field])) claim(kind, p.playerId, dbId(p[field]));
    const rewards = questRewards(p);
    if (rewards) claim('player.quest_rewards', p.playerId, rewards);
    // Core's observed leaderboard is provisional even if a legacy terminal
    // flag accompanies it. Other statuses retain independently explicit proof.
    const finalOutcome = p.placementStatus !== 'observed_leaderboard'
      && (p.placementStatus === 'final' || p.final === true || p.terminalEvidence || finalStates.has(p.playState));
    if (finalOutcome) {
      const rank = p.finalPlacement ?? p.placement ?? p.rank ?? p.leaderboardPlace;
      if (rank != null) {
        const outcome = pick(p, ['placementStatus', 'eliminated', 'playState', 'settlement']);
        if (own(p, 'evidence')) outcome.outcomeEvidence = copy(p.evidence);
        claim('placement.final', p.playerId, rank, outcome);
        pieces.placements.push(occurrence({ playerId: p.playerId, rank,
          terminalEvidence: p.terminalEvidence ?? p.playState, ...outcome }));
      }
    }
    // An explicit producer round is independent of placement proof. Preserve
    // legacy terminal-loss timing while never deriving it from eliminated alone.
    if (p.eliminationRound != null || finalOutcome && ['LOST', 'CONCEDED'].includes(p.playState)) {
      const eliminationRound = p.eliminationRound ?? scope.round;
      const proof = pick(p, ['eliminationEvidence']);
      claim('elimination.round', p.playerId, eliminationRound, proof);
      pieces.eliminations.push(occurrence({ playerId: p.playerId, round: eliminationRound, ...proof }));
    }
    if (own(p, 'endHealth') && p.endHealthConfirmed === true)
      claim('player.health_end', p.playerId, p.endHealth);
    // Current display position can change during hero selection or a round.
    // Keep it separate from round-start places used by animal rules.
    const currentPlace = p.leaderboardPlace ?? (!finalOutcome ? p.placement : null);
    if (Number.isSafeInteger(currentPlace) && currentPlace >= 1 && currentPlace <= 8)
      claim('player.leaderboard_current', p.playerId, currentPlace);
    // The leaderboard as of the round's start boundary: one stable value
    // per round, also the ranking the server binds God to at round eight.
    const place = p.placement ?? p.leaderboardPlace;
    if (!finalOutcome && event.kind === 'player_snapshot' && event.payload.boundary === 'round_start'
        && Number.isSafeInteger(place) && place >= 1 && place <= 8) claim('player.leaderboard_place', p.playerId, place);
  };
  const p = compact(event, event.payload);
  if (event.kind === 'coin_cap_snapshot') pieces.coinCaps.push({ ...occurrence({ ...pick(p,
    ['playerId', 'coinCap', 'coinCapEvidence', 'trigger', 'stateQuality', 'final']), kind: event.kind }),
    subjectPlayerId: event.subjectPlayerId ?? null });
  if (['game_started', 'game_ended', 'round_changed'].includes(event.kind)) pieces.boundaries.push(occurrence({ ...p, kind: event.kind }));
  // An observed game boundary is a display fact, independent of the complete
  // eight-player placement proof used by settlement. The server binds its
  // subject to this source's paired local player before making it public.
  const local = scope.context.localPlayerId ?? scope.context.localPlayer?.playerId;
  const at = typeof event.observedAt === 'string' && event.observedAt.length <= 64 && Number.isFinite(Date.parse(event.observedAt))
    ? event.observedAt : null;
  if (event.kind === 'game_ended' && at && local != null) claim('game.ended', local, { ended: true });
  if (event.kind === 'player_outcome' && at) for (const player of playerRows(event)) {
    const ended = player.placementStatus !== 'observed_leaderboard'
      && (player.placementStatus === 'final' || player.final === true || player.terminalEvidence
        || finalStates.has(player.playState));
    const placement = player.finalPlacement ?? player.placement ?? player.rank ?? player.leaderboardPlace;
    // A terminal play state proves this player stopped, but its concurrent
    // leaderboard value is still provisional until a final outcome is proven.
    const ranked = player.placementStatus === 'final' || player.final === true || player.terminalEvidence;
    const knownPlacement = ranked && Number.isSafeInteger(placement) && placement >= 1 && placement <= 8;
    if (ended) claim('player.ended', player.playerId, { ended: true,
      ...(knownPlacement ? { placement } : {}) },
    { requestId: knownPlacement ? 'final_placement' : 'terminal' });
  }
  if (['coverage_gap', 'session_interrupted', 'spectator_ended'].includes(event.kind)) pieces.continuity.push(occurrence({ ...p, kind: event.kind }));
  if (CONTEXT_KINDS.has(event.kind)) {
    const fields = ['gameUuid', 'gameType', 'gameTypeRaw', 'localRole', 'role', 'localPlayerId', 'perspectiveOwner'];
    const beforeContext = pick(scope.previousContext, fields), afterContext = pick(scope.context, fields);
    if (contentHash(beforeContext) !== contentHash(afterContext)) pieces.continuity.push(occurrence({ kind: event.kind,
      reason: 'source_context_changed', beforeContext, afterContext,
      ...pick(event.payload, ['appliesFromSeq', 'appliesThroughSeq']) }));
  }
  if (PLAYER_KINDS.has(event.kind)) for (const player of playerRows(event)) observePlayer(player);
  if (COMBAT_KINDS.has(event.kind)) {
    pieces.battles.push(occurrence({ ...p, kind: event.kind }));
    const subject = p.localPlayerId ?? p.playerId ?? p.playerIds?.[0] ?? event.subjectPlayerId;
    const opponent = p.opponentPlayerId ?? p.playerIds?.[1];
    // NEXT_OPPONENT can change while the completed fight still has its old
    // round/phase, just before the next recruit boundary. That preview is not
    // this round's scheduled opponent; keep the original occurrence for rules
    // and wait for recruit or the explicit combat boundary to prove the pair.
    const anticipated = event.kind === 'combat_pairing' && (p.pairingScope === 'observed_in_combat'
      || p.source === 'next_opponent_player_id' && event.phase !== 'recruit');
    if (opponent != null && !anticipated && (event.kind === 'combat_pairing' || !scheduled))
      claim('battle.pair', subject, opponent, pick(p, ['pairingScope', 'boundary']));
    if (event.kind !== 'combat_pairing') {
      claim('battle.result', subject, p.outcome ?? p.result);
      claim('battle.damage', subject, p.damage ?? p.damageApplied ?? p.damageDealt);
      const actual = actualBattleValue(event);
      if (actual) claim('battle.actual', subject, actual);
      if (p.ghost === true) claim('battle.ghost', subject, true);
      if (p.lethal === true && p.ghost !== true && p.killerPlayerId != null && p.victimPlayerId != null)
        claim('kill.actor', p.victimPlayerId, p.killerPlayerId);
    }
  }
  // A persistent hero falling to zero or below is the round its player is
  // eliminated: in combat, or in the recruit phase when the player concedes.
  // The last eliminations of a game have no later boundary to confirm them.
  if (event.kind === 'player_changed' && Number.isSafeInteger(event.payload.before?.health)
      && Number.isSafeInteger(event.payload.after?.health) && event.payload.before.health > 0
      && event.payload.after.health <= 0 && scope.round >= 1)
    claim('elimination.round', event.payload.playerId, scope.round, { eliminationEvidence: 'persistent_hero_lethal_transition' });
  if (event.kind === 'board_snapshot') pieces.combatOpenings.push(occurrence(p));
  // The dominant tribe of each complete combat-start board, as on the
  // in-game leaderboard: a unique most common tribe, else a mixed warband.
  // The board itself stays private; the game shows every player this summary.
  if (event.kind === 'board_snapshot' && event.payload.trigger === 'combat_setup_complete') {
    for (const [playerId, board, complete] of [[event.payload.localPlayerId, event.payload.friendlyBoard, event.payload.friendlyBoardComplete],
      [event.payload.opponentPlayerId, event.payload.opponentBoard, event.payload.opponentBoardComplete]])
      if (playerId != null && complete === true && Array.isArray(board))
        claim('player.tribe', playerId, boardTribe(board), { visibility: 'public', ownerPlayerId: null });
  }
  if (event.kind === 'player_activity' && event.payload.action === 'triple' && Number.isSafeInteger(event.payload.toValue)
      && event.payload.toValue >= 1 && event.payload.toValue <= 100) claim('player.triples', event.payload.playerId, event.payload.toValue);
  // The game's own per-round history of every pairing (memory bridge): each
  // row is one player's opponent and the damage that player took.
  if (event.kind === 'public_combat_history' && Array.isArray(event.payload.players)) for (const row of event.payload.players.slice(0, 8)) {
    if (row?.playerId == null || !Number.isSafeInteger(row.damageTaken) || row.damageTaken < 0) continue;
    claim('battle.public', row.playerId, { opponentPlayerId: row.opponentPlayerId ?? null, damageTaken: row.damageTaken,
      dead: row.dead === true, diedThisRound: row.diedThisRound === true });
  }
  // The leaderboard's own combat list of every player (memory bridge). Each
  // row becomes that player's public battle of round listOrdinal + 1.
  if (event.kind === 'public_combat_memory') for (const row of memoryCombatRows(event)) {
    const value = makeClaim(event, 'battle.public', row.playerId, { opponentPlayerId: row.opponentPlayerId,
      damageTaken: row.damageTaken, damageDealt: row.damageDealt }, { publicMemory: true }, { ...scope, round: row.gameRound });
    if (value) pieces.claims.push(value);
    const ghost = row.ghost && makeClaim(event, 'battle.ghost', row.playerId, true, {}, { ...scope, round: row.gameRound });
    if (ghost) pieces.claims.push(ghost);
  }
  if (event.kind === 'combat_start_protection') pieces.protections.push(occurrence(p));
  if (event.kind === 'recruitment_snapshot') pieces.recruitment.push(occurrence(p));
  if (event.kind === 'tavern_upgrade_affordability') pieces.affordability.push(occurrence(p));
  if (['tavern_upgraded', 'player_activity'].includes(event.kind)) pieces.activities.push(occurrence({ ...p, kind: event.kind }));
  if (['selection_snapshot', 'selection_picked'].includes(event.kind)) {
    const key = p.choiceId ?? p.selectionId ?? `${p.category ?? 'unknown'}:${p.origin ?? 'unknown'}`;
    pieces.selections.push([key, occurrence({ kind: event.kind, ...p })]);
  }
  if (event.kind === 'game_build_observed') pieces.buildObservations.push(occurrence({ ...p, kind: event.kind }));
  if (event.kind === 'game_state') pieces.states.push(occurrence(p));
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

function cachedPieces(event, scope, scheduled) {
  const cached = Object.isFrozen(event) ? eventPieces.get(event) : null;
  if (cached && cached.round === scope.round && cached.captureId === scope.captureId
      && cached.context === scope.context && cached.previousContext === scope.previousContext && cached.scheduled === scheduled) return cached.pieces;
  const pieces = extractEvent(event, scope, scheduled);
  if (Object.isFrozen(event)) eventPieces.set(event, { round: scope.round, captureId: scope.captureId,
    context: scope.context, previousContext: scope.previousContext, scheduled, pieces });
  return pieces;
}

// An opponent already at zero health when combat starts (it conceded or
// died earlier) is only a ghost: the result is the local player's own, never
// damage to or a kill of that player. A lethal hero attack otherwise names
// the killer of the losing player.
function combatOutcomes(events, summary, { round, captureId, contextAt }) {
  const life = new Map();
  for (const event of events) {
    if (PLAYER_KINDS.has(event.kind) && event.kind !== 'player_outcome') for (const player of playerRows(event))
      if (player.playerId != null && Number.isSafeInteger(player.health)) life.set(player.playerId, player.health);
    if (event.kind !== 'combat_result') continue;
    const p = event.payload, local = p.localPlayerId ?? p.playerId, opponent = p.opponentPlayerId;
    if (local == null || opponent == null) continue;
    const scope = { round, captureId, context: contextAt(event.seq) };
    const ghost = p.ghost === true || life.has(opponent) && life.get(opponent) <= 0;
    const victim = p.outcome === 'win' ? opponent : p.outcome === 'loss' ? local : null;
    const value = ghost ? makeClaim(event, 'battle.ghost', local, true, {}, scope)
      : p.lethal === true && victim != null ? makeClaim(event, 'kill.actor', victim, victim === local ? opponent : local, {}, scope) : null;
    if (value) summary.claims.push(value);
  }
}

export function extractRound(events, { round, captureId, contextAt, confirmedBy = null }) {
  const scheduledSubjects = new Set(events.filter(e => e.kind === 'combat_pairing'
    && e.payload.boundary === 'scheduled_at_combat_boundary').map(e => e.payload.localPlayerId ?? e.payload.playerId));
  const summary = { round, claims: [], players: {}, boundaries: [], continuity: [], battles: [],
    eliminations: [], placements: [], combatOpenings: [], protections: [], recruitment: [],
    affordability: [], selections: {}, activities: [], buildObservations: [], states: [], coinCaps: [],
    closed: confirmedBy != null, confirmedBy, firstSeq: events[0]?.seq ?? null, lastSeq: events.at(-1)?.seq ?? null };
  for (const event of events) {
    let scheduled = false;
    if (COMBAT_KINDS.has(event.kind)) {
      const p = event.payload;
      scheduled = scheduledSubjects.has(p.localPlayerId ?? p.playerId ?? p.playerIds?.[0] ?? event.subjectPlayerId);
    }
    const pieces = cachedPieces(event, { round, captureId, context: contextAt(event.seq),
      previousContext: CONTEXT_KINDS.has(event.kind) ? contextAt(event.seq - 1) : null }, scheduled);
    for (const value of pieces.claims) summary.claims.push(value);
    for (const [playerId, observation, observed] of pieces.players) {
      const player = summary.players[playerId] ??= { playerId, observations: [], latest: {} };
      player.observations.push(observation);
      Object.assign(player.latest, observed);
    }
    for (const field of LIST_FIELDS) for (const value of pieces[field]) summary[field].push(value);
    for (const [key, value] of pieces.selections) (summary.selections[key] ??= []).push(value);
  }
  combatOutcomes(events, summary, { round, captureId, contextAt });
  // Only a later recruitment boundary confirms the final visible health of the
  // preceding round; the final game marker does not invent a health observation.
  if (confirmedBy && round > 0) for (const player of Object.values(summary.players)) {
    const health = player.observations.findLast(x => own(x.value, 'health'));
    if (health) {
      const event = events.find(x => x.seq === health.seq);
      const value = makeClaim(event, 'player.health_end', player.playerId, health.value.health,
        { confirmationEvidence: copy(confirmedBy), completeness: 'next_recruitment_boundary' },
        { round, captureId, context: contextAt(event.seq) });
      if (value) summary.claims.push(value);
    }
  }
  // Keep the full occurrence records above for rule queries; public claims use
  // last observation per key and preserve the chosen original evidence. One
  // memory read can carry several earlier rounds of a player, so the round is
  // part of the key.
  const latest = new Map();
  for (const value of summary.claims) latest.set(JSON.stringify([value.kind, value.subjectPlayerId,
    value.gameRound ?? null, value.requestId ?? value.pairId ?? null]), value);
  summary.claims = [...latest.values()].sort((a, b) => a.kind.localeCompare(b.kind)
    || String(a.subjectPlayerId).localeCompare(String(b.subjectPlayerId))
    || (a.gameRound ?? 0) - (b.gameRound ?? 0));
  return summary;
}
