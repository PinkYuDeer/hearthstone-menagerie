import { bindGamePlayer, classifySource, websitePlayerId } from "./classification.mjs";
import { canonicalJson, contentHash } from "./store.mjs";
import { ruleSnapshotContentHash } from "./rule-snapshot-storage.mjs";
import { actualBattleValue, combatResultBoundaryValue } from "./battle-claims.mjs";
import { memoryCombatRows } from "./extractors.mjs";

// Server-only evidence. This is deliberately independent of declarations,
// verdicts and public room events. Its caller must persist the returned value
// with the seal, rather than reconstructing an old seal from newer summaries.
export const RULE_SNAPSHOT_VERSION = 1;
export const RULE_SNAPSHOT_EXTRACTION_REVISION = 11;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256
  && !/[\u0000-\u001f\u007f]/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => text(value) || integer(value);
const fail = field => { throw new TypeError(`invalid_rule_snapshot:${field}`); };
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};
const compare = (left, right) => { const a = canonicalJson(left), b = canonicalJson(right); return a < b ? -1 : a > b ? 1 : 0; };
const ordered = values => [...new Map(values.map(value => [canonicalJson(value), value])).values()].sort(compare);
// Only frozen SourceReducer rounds are memoized; mutable fixture inputs always
// take the pure path. A context/identity correction invalidates authorization.
const normalizedRounds = new WeakMap();
const scalar = value => value === null || typeof value === 'boolean' || text(value)
  || typeof value === 'number' && Number.isFinite(value);
const strings = value => Array.isArray(value) && value.length <= 128 && value.every(text);
const numbers = value => Array.isArray(value) && value.length <= 128 && value.every(integer);
const fields = (names, type = scalar) => Object.fromEntries(names.split(' ').filter(Boolean).map(name => [name, type]));
const PROOF_FIELDS = {
  ...fields('eventId sourceEventId observedAt sessionId sourceId', text),
  ...fields('sourceSequence seq fromSeq throughSeq offset lineStart lineEnd', integer),
};
const ENTITY_FIELDS = {
  ...fields('entityId position dbId', integer),
  ...fields('cardId cardType zone race tribe keywordFlags', text),
  ...fields('attack health maxHealth damage armor tier tavernTier', value => value === null || typeof value === 'number' && Number.isFinite(value)),
  ...fields('golden premium definitionComplete', value => value === null || typeof value === 'boolean'),
  ...fields('races tribes darkGifts', strings),
};
const ENTITY_TAGS = new Set(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'MEGA_WINDFURY', 'REBORN', 'POISONOUS',
  'VENOMOUS', 'STEALTH', 'IMMUNE', 'HAS_DARK_GIFT', 'CANT_ATTACK', 'PREMIUM', 'TECH_LEVEL', 'CARDRACE']);
const PLAYER_FIELDS = {
  ...fields('framePlayerCount', integer), ...fields('framePlayerIdsUnique', value => typeof value === 'boolean'),
  ...fields('frameBoundary frameQuality', value => value === null || text(value)),
  ...fields('frameComplete', value => value === null || typeof value === 'boolean'),
  ...fields('placement leaderboardPlace', value => value === null || Number.isSafeInteger(value) && value >= 1 && value <= 8),
  ...fields('health armor endHealth tavernTier damageCap', value => value === null || typeof value === 'number' && Number.isFinite(value)),
  ...fields('complete endHealthConfirmed immune iceBlock damageCapEnabled final', value => value === null || typeof value === 'boolean'),
  ...fields('eliminated', value => value === null || typeof value === 'boolean'),
  ...fields('eliminationRound', value => Number.isSafeInteger(value) && value >= 1 && value <= 100),
  ...fields('kind boundary quality playState placementStatus terminalEvidence', value => value === null || text(value)),
  ...fields('evidence', value => value === null || text(value) || strings(value)),
};
const COMMON = {
  ...fields('quality trigger boundary reason kind phase source', value => value === null || text(value)),
  ...fields('round observedRound', value => value === null || integer(value)),
  ...fields('complete', value => value === null || typeof value === 'boolean'),
};
const COMBAT_COMMON = Object.fromEntries(Object.entries(COMMON).filter(([key]) => key !== 'source'));
const loss = value => value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0;
const SCHEMAS = {
  publicCombats: { ...COMMON, ...fields('gameRound damageTaken damageDealt', integer),
    ...fields('ghost', value => typeof value === 'boolean') },
  coinCaps: { ...COMMON, ...fields('coinCap', value => value === null || Number.isSafeInteger(value) && value >= 0 && value <= 1000),
    ...fields('coinCapEvidence', value => value === null || text(value)), ...fields('stateQuality', text), ...fields('final', value => typeof value === 'boolean') },
  combatResults: { ...COMBAT_COMMON, ...fields('pairingScope outcome', value => value === null || text(value)),
    ...fields('healthLost armorLost damageApplied attackValue damageCap', loss),
    ...fields('attackerEntityId defenderEntityId', value => value === null || integer(value)),
    ...fields('lethal ghost', value => value === null || typeof value === 'boolean'), ...fields('issues', strings) },
  outcomes: { ...COMMON, ...fields('rank', value => Number.isSafeInteger(value) && value >= 1 && value <= 8),
    ...fields('placementStatus playState terminalEvidence', value => value === null || text(value)),
    ...fields('eliminated final', value => value === null || typeof value === 'boolean'),
    ...fields('eliminationRound', value => Number.isSafeInteger(value) && value >= 1 && value <= 100),
    ...fields('outcomeEvidence', strings) },
  pairings: { ...COMMON, ...fields('pairingScope', value => value === null || text(value)),
    ...fields('ghost', value => value === null || typeof value === 'boolean') },
  combatOpenings: { ...COMMON, ...fields('localBoardComplete friendlyBoardComplete opponentBoardComplete', value => value === null || typeof value === 'boolean') },
  protections: { ...COMMON, ...PLAYER_FIELDS },
  affordability: { ...COMMON, ...fields('canUpgrade boardComplete handComplete', value => value === null || typeof value === 'boolean'),
    ...fields('upgradeCost availableCoins boardMinionCount handMinionCount coinSpellCount bloodCoinSpellCount corruptedCoinSpellCount tavernTier maximumTavernTier', value => value === null || integer(value)),
    ...fields('shortfall', value => value === null || Number.isSafeInteger(value)), ...fields('evidence', strings) },
  activities: { ...COMMON, ...fields('action evidence', text), ...fields('fromValue toValue fromTier toTier', value => value === null || integer(value)) },
  selections: { ...COMMON, ...fields('choiceId selectionId', identifier), ...fields('category choiceType', text), ...fields('countMin countMax', value => value === null || integer(value)) },
  recruitment: { ...COMMON, ...fields('tavernTier', value => value === null || integer(value)), ...fields('boardComplete', value => value === null || typeof value === 'boolean') },
  buildObservations: { ...COMMON, ...fields('build catalogBuild catalogHash catalogStatus catalogSourceSha256 gameBuild catalogVersionStatus', value => value === null || identifier(value)) },
  boundaries: { ...COMMON, ...fields('gameUuid gameType terminalEvidence', value => value === null || text(value)) },
  continuity: { ...COMMON, ...fields('from to lastCompleteSeq appliesFromSeq appliesThroughSeq', value => value === null || integer(value)) },
};
const PRIVATE = new Set(['combatOpenings', 'protections', 'affordability', 'selections', 'recruitment', 'coinCaps']);
const REQUIRED = {
  publicCombats: ['kind', 'playerId', 'opponentPlayerId', 'gameRound', 'damageTaken', 'damageDealt', 'ghost'],
  coinCaps: ['kind', 'playerId', 'coinCap', 'coinCapEvidence', 'trigger', 'stateQuality', 'final'],
  combatResults: ['kind', 'quality', 'localPlayerId', 'opponentPlayerId', 'outcome', 'healthLost',
    'armorLost', 'damageApplied', 'lethal', 'issues', 'source'],
  outcomes: ['kind', 'rank'],
  pairings: ['kind', 'localPlayerId', 'opponentPlayerId'],
  combatOpenings: ['quality', 'trigger'], protections: ['quality', 'trigger'],
  affordability: ['trigger', 'quality', 'canUpgrade', 'upgradeCost', 'availableCoins', 'boardMinionCount',
    'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount', 'shortfall',
    'boardComplete', 'handComplete', 'tavernTier', 'maximumTavernTier'],
  activities: ['action'], selections: ['kind', 'choiceId', 'category', 'quality'],
  recruitment: ['board', 'tavernTier', 'quality'], buildObservations: ['build', 'catalogStatus'],
  boundaries: [], continuity: ['reason'],
};

/** Same roster binding the website can recompute without ingest account or
 * source binding details. Only active seats should be supplied by callers. */
export function ruleSnapshotRosterDigest(players) {
  if (!Array.isArray(players)) fail('roster');
  const rows = players.map(player => {
    checkedObject(player, 'roster.player');
    const id = websitePlayerId(player), name = player.fullBattleTag ?? player.name ?? null;
    if (!text(id) || name !== null && !text(name)) fail('roster.player');
    return { playerId: id, name: name === null ? null : name.normalize('NFC') };
  });
  if (new Set(rows.map(row => row.playerId)).size !== rows.length) fail('roster.duplicate');
  return contentHash(rows.sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}

// Separate evidence identity from the website's mutation counter. Consuming a
// notification increments that counter and must not manufacture another seal.
export function ruleSnapshotContextSignature(context) {
  const players = (context.players ?? []).map(player => ({ id: websitePlayerId(player),
    name: (player.fullBattleTag ?? player.name ?? null)?.normalize('NFC') ?? null,
    accountId: player.accountId ?? null, gamePlayerId: player.gamePlayerId ?? null,
    accountHi: player.accountHi ?? null, accountLo: player.accountLo ?? null })).sort(compare);
  return contentHash({ roomId: context.roomId, roomRound: context.roomRound ?? null,
    gameUuid: context.gameUuid ?? null, attemptId: context.attemptId ?? null,
    active: context.active !== false, players, bindings: context.bindings ?? {}, sourceGameUuids: context.sourceGameUuids ?? {},
    ...(context.sourceRosterAliases ? { sourceRosterAliases: context.sourceRosterAliases } : {}),
    ...(context.lobbyFingerprint ? { lobbyFingerprint: context.lobbyFingerprint,
      sourceLobbyFingerprints: context.sourceLobbyFingerprints ?? {},
      sourceRosterBindingConflicts: context.sourceRosterBindingConflicts ?? {} } : {}) });
}

function checkedObject(value, label) {
  if (!object(value)) fail(label);
  // Trusted inputs still cannot execute accessors while we select fields.
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string'
      || !own(Object.getOwnPropertyDescriptor(value, key), 'value'))) fail(`${label}.accessor`);
}

function pick(value, schema, missing, prefix = '') {
  checkedObject(value, prefix || 'value');
  const result = {};
  for (const [key, valid] of Object.entries(schema)) if (own(value, key)) {
    if (valid(value[key])) result[key] = Array.isArray(value[key]) ? [...value[key]] : value[key];
    else missing.push(`${prefix}${key}:invalid`);
  }
  return result;
}

function optionalObject(value, missing, path) {
  if (value == null) { missing.push(`${path}:missing`); return false; }
  if (!object(value)) { missing.push(`${path}:invalid`); return false; }
  checkedObject(value, path); return true;
}

function mappedPlayer(room, source, raw) {
  if (raw == null) return null;
  const identity = object(raw) ? raw : source.summary.identities?.[raw] ?? raw;
  return bindGamePlayer(room, source.sourceId, identity);
}

function entity(value, env, missing, path) {
  const result = pick(value, ENTITY_FIELDS, missing, path);
  if (own(value, 'controller')) {
    result.controller = mappedPlayer(env.room, env.source, value.controller);
    if (result.controller === null) missing.push(`${path}controller:unbound`);
  }
  if (own(value, 'tags') && optionalObject(value.tags, missing, `${path}tags`)) {
    result.tags = {};
    for (const key of [...ENTITY_TAGS].sort()) if (own(value.tags, key)) {
      if (scalar(value.tags[key])) result.tags[key] = value.tags[key]; else missing.push(`${path}tags.${key}:invalid`);
    }
  }
  if (own(value, 'effects')) {
    if (!Array.isArray(value.effects) || value.effects.length > 128)
      missing.push(`${path}effects:${value.effects == null ? 'missing' : 'invalid'}`);
    else if (value.effects.every((effect, index) => optionalObject(effect, missing, `${path}effects.${index}`)))
      result.effects = value.effects.map((effect, index) => pick(effect,
        { ...fields('kind cardId', text), ...fields('entityId sourceEntityId', integer) }, missing, `${path}effects.${index}.`));
  }
  if (own(value, 'metadata') && optionalObject(value.metadata, missing, `${path}metadata`)) result.metadata = pick(value.metadata, {
    ...fields('race raceSource tavernTierSource catalogBuild catalogSourceSha256 gameBuild catalogVersionStatus', value => value === null || text(value)),
    ...fields('races', strings), ...fields('tavernTier', value => value === null || integer(value)),
  }, missing, `${path}metadata.`);
  return result;
}

function entityList(value, env, missing, path, maximum = 7) {
  if (!Array.isArray(value) || value.length > maximum || Object.keys(value).length !== value.length
      || value.some(item => !object(item))) { missing.push(`${path}:invalid`); return null; }
  return value.map((item, index) => entity(item, env, missing, `${path}.${index}.`));
}

function mapIds(value, result, env, missing, prefix = '') {
  for (const key of ['playerId', 'localPlayerId', 'viewPlayerId', 'opponentPlayerId']) if (own(value, key)) {
    result[key] = mappedPlayer(env.room, env.source, value[key]);
    if (result[key] === null) missing.push(`${prefix}${key}:unbound`);
  }
}

function sanitizeResourceProof(value, env, missing) {
  if (!optionalObject(value, missing, 'resourceProof')) return null;
  const result = pick(value, { ...fields('version', integer), ...fields('validated complete', value => typeof value === 'boolean'),
    ...fields('missing', strings), ...fields('inputDigest', value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) }, missing, 'resourceProof.');
  mapIds(value, result, env, missing, 'resourceProof.');
  if (value.counts === null) result.counts = null;
  else if (optionalObject(value.counts, missing, 'resourceProof.counts')) result.counts = pick(value.counts,
    fields('boardMinionCount handMinionCount coinSpellCount bloodCoinSpellCount corruptedCoinSpellCount', integer), missing, 'resourceProof.counts.');
  if (own(value, 'inputProof') && optionalObject(value.inputProof, missing, 'resourceProof.inputProof'))
    result.inputProof = pick(value.inputProof, PROOF_FIELDS, missing, 'resourceProof.inputProof.');
  return result;
}

function sanitizeSettlement(value, env, missing) {
  if (!optionalObject(value, missing, 'settlement')) return null;
  const result = pick(value, { id: text, observationRound: value => Number.isSafeInteger(value) && value >= 1 && value <= 100 }, missing, 'settlement.');
  if (Object.keys(value).some(key => !['id', 'observationRound', 'players'].includes(key))) missing.push('settlement:unknown_fields');
  for (const key of ['id', 'observationRound']) if (!own(result, key)) missing.push(`settlement.${key}:missing`);
  if (!Array.isArray(value.players) || value.players.length < 2 || value.players.length > 7
      || Object.keys(value.players).length !== value.players.length) { missing.push('settlement.players:invalid'); return result; }
  const seen = new Set();
  result.players = value.players.map((player, index) => {
    const path = `settlement.players.${index}.`;
    if (!optionalObject(player, missing, path.slice(0, -1))) return null;
    if (Object.keys(player).some(key => !['playerId', 'rank', 'previousRank', 'eliminationRound'].includes(key)))
      missing.push(`${path}unknown_fields`);
    const item = pick(player, { ...fields('rank previousRank', value => Number.isSafeInteger(value) && value >= 2 && value <= 8),
      eliminationRound: value => Number.isSafeInteger(value) && value >= 1 && value <= 100 }, missing, path);
    item.playerId = mappedPlayer(env.room, env.source, player.playerId);
    if (item.playerId === null) missing.push(`${path}playerId:unbound`);
    else if (seen.has(item.playerId)) missing.push(`${path}playerId:duplicate`);
    seen.add(item.playerId);
    for (const key of ['rank', 'previousRank', 'eliminationRound']) if (!own(item, key)) missing.push(`${path}${key}:missing`);
    return item;
  }).filter(Boolean).sort(compare);
  return result;
}

function sanitizeOutcome(value, result, env, missing) {
  if (own(value, 'settlement')) result.settlement = sanitizeSettlement(value.settlement, env, missing);
  sanitizeEliminationEvidence(value, result, missing);
}

function sanitizeEliminationEvidence(value, result, missing) {
  if (value.eliminationEvidence != null && optionalObject(value.eliminationEvidence, missing, 'eliminationEvidence')) {
    const schema = { ...fields('heroEntityId transitionRound transitionLine confirmationRound confirmationLine', integer),
      ...fields('healthBefore healthAfter', value => Number.isSafeInteger(value)),
      ...fields('transitionTag confirmationBoundary', text) };
    result.eliminationEvidence = pick(value.eliminationEvidence, schema, missing, 'eliminationEvidence.');
    if (Object.keys(value.eliminationEvidence).some(key => !own(schema, key))) missing.push('eliminationEvidence:unknown_fields');
    for (const key of Object.keys(schema)) if (!own(result.eliminationEvidence, key)) missing.push(`eliminationEvidence.${key}:missing`);
  }
}

function sanitizeCombat(value, result, env, missing) {
  if (optionalObject(value.source, missing, 'source')) {
    result.source = pick(value.source, fields('kind evidence', text), missing, 'source.');
    for (const key of ['kind', 'evidence']) if (!own(result.source, key)) missing.push(`source.${key}:missing`);
  }
  if (own(value, 'perspective') && optionalObject(value.perspective, missing, 'perspective')) {
    result.perspective = pick(value.perspective, { ...fields('isSpectating', value => value === null || typeof value === 'boolean'),
      ...fields('source', value => value === null || text(value)) }, missing, 'perspective.');
    if (own(value.perspective, 'watchedPlayerId')) {
      result.perspective.watchedPlayerId = mappedPlayer(env.room, env.source, value.perspective.watchedPlayerId);
      if (value.perspective.watchedPlayerId != null && result.perspective.watchedPlayerId === null)
        missing.push('perspective.watchedPlayerId:unbound');
    }
  }
  // Validation uses original numeric IDs and exact Core source proof. Keep an
  // incomplete observation, rather than manufacturing actual loss or a tie.
  if (!actualBattleValue({ kind: value.kind, gameRound: env.round, phase: env.phase, payload: value }))
    missing.push('actual:unproven');
  // Computed from the original payload, never copied from a client flag. A
  // ghost result can close recruitment without proving damage to a live rival.
  result.resultBoundaryProven = !!combatResultBoundaryValue({ kind: value.kind,
    gameRound: env.round, phase: env.phase, payload: value });
}

function sanitizeOpeningPlayers(value, result, env, missing) {
  if (!own(value, 'players')) return;
  if (!Array.isArray(value.players) || value.players.length > 8 || Object.keys(value.players).length !== value.players.length) {
    missing.push('players:invalid'); return;
  }
  const seen = new Set();
  result.players = value.players.map((player, index) => {
    const path = `players.${index}.`;
    if (!optionalObject(player, missing, path.slice(0, -1))) return null;
    const playerId = mappedPlayer(env.room, env.source, player.playerId);
    if (playerId === null) { missing.push(`${path}playerId:unbound`); return null; }
    if (seen.has(playerId)) missing.push(`${path}playerId:duplicate`);
    seen.add(playerId);
    const item = { playerId, ...pick(player, fields('health armor tavernTier',
      value => value === null || typeof value === 'number' && Number.isFinite(value)), missing, path) };
    for (const key of ['health', 'armor']) if (!own(item, key) || item[key] === null) missing.push(`${path}${key}:unknown`);
    return item;
  }).filter(Boolean).sort(compare);
}

function sanitizeValue(section, value, env, missing) {
  const result = pick(value, SCHEMAS[section], missing);
  mapIds(value, result, env, missing);
  if (section === 'outcomes') sanitizeOutcome(value, result, env, missing);
  if (section === 'combatResults') sanitizeCombat(value, result, env, missing);
  if (section === 'combatOpenings') sanitizeOpeningPlayers(value, result, env, missing);
  if (section === 'pairings') {
    if (own(value, 'players')) {
      if (!Array.isArray(value.players) || value.players.length > 8 || Object.keys(value.players).length !== value.players.length)
        missing.push('players:invalid');
      else {
        const seen = new Set();
        result.players = value.players.map((player, index) => {
          if (!optionalObject(player, missing, `players.${index}`)) return null;
          const playerId = mappedPlayer(env.room, env.source, player.playerId);
          if (playerId === null) { missing.push(`players.${index}.playerId:unbound`); return null; }
          if (seen.has(playerId)) missing.push(`players.${index}.playerId:duplicate`);
          seen.add(playerId);
          const item = { playerId, ...pick(player, {
            health: value => value === null || typeof value === 'number' && Number.isFinite(value),
            playState: value => value === null || text(value),
          }, missing, `players.${index}.`) };
          if (!own(item, 'health') || item.health === null) missing.push(`players.${index}.health:unknown`);
          return item;
        }).filter(Boolean).sort(compare);
      }
    } else missing.push('players:missing');
    if (result.localPlayerId === result.opponentPlayerId) missing.push('opponentPlayerId:self');
    if (!own(result, 'pairingScope') || result.pairingScope === null) missing.push('pairingScope:missing');
    if (!own(result, 'ghost') || result.ghost === null) missing.push('ghost:unknown');
  }
  if (section === 'affordability' && own(value, 'resourceProof')) result.resourceProof = sanitizeResourceProof(value.resourceProof, env, missing);
  if (section === 'continuity') for (const field of ['beforeContext', 'afterContext']) if (own(value, field)
      && optionalObject(value[field], missing, field)) {
    result[field] = pick(value[field], fields('gameUuid gameType gameTypeRaw localRole role', value => value === null || text(value)), missing, `${field}.`);
    for (const key of ['localPlayerId', 'perspectiveOwner']) if (own(value[field], key))
      result[field][key] = mappedPlayer(env.room, env.source, value[field][key]);
  }
  for (const key of ['board', 'friendlyBoard', 'opponentBoard']) if (own(value, key)
      && ['combatOpenings', 'recruitment'].includes(section)) result[key] = entityList(value[key], env, missing, key);
  if (section === 'protections' && own(value, 'players')) {
    if (!Array.isArray(value.players) || value.players.length > 8) missing.push('players:invalid');
    else result.players = value.players.map((player, index) => {
      if (mappedPlayer(env.room, env.source, player?.playerId) === null) { missing.push(`players.${index}.playerId:unbound`); return null; }
      const item = pick(player, PLAYER_FIELDS, missing, `players.${index}.`);
      mapIds(player, item, env, missing, `players.${index}.`);
      if (!own(item, 'playerId')) missing.push(`players.${index}.playerId:missing`);
      if (own(player, 'iceBlockEntityIds')) {
        if (numbers(player.iceBlockEntityIds)) item.iceBlockEntityIds = [...player.iceBlockEntityIds];
        else missing.push(`players.${index}.iceBlockEntityIds:invalid`);
      }
      for (const key of ['health', 'armor', 'damageCap', 'immune', 'iceBlock', 'tavernTier'])
        if (!own(item, key) || item[key] === null) missing.push(`players.${index}.${key}:missing`);
      return item;
    }).filter(Boolean).sort(compare);
  }
  if (section === 'protections') for (const key of ['localProtection', 'opponentProtection']) if (own(value, key)) {
    const expected = key === 'localProtection' ? result.localPlayerId : result.opponentPlayerId;
    const owner = mappedPlayer(env.room, env.source, value[key]?.playerId);
    if (!expected || owner !== expected || key === 'opponentProtection' && expected === result.localPlayerId) {
      missing.push(`${key}.playerId:unbound`); continue;
    }
    result[key] = pick(value[key], PLAYER_FIELDS, missing, `${key}.`);
    result[key].playerId = owner;
    for (const field of ['health', 'armor', 'damageCap', 'immune', 'iceBlock', 'tavernTier'])
      if (!own(result[key], field) || result[key][field] === null) missing.push(`${key}.${field}:missing`);
  }
  if (section === 'selections') {
    // Selection source is an optional entity, unlike the scalar source field
    // used by other sections. Null is unknown, never an observed empty entity.
    delete result.source;
    for (const key of ['candidates', 'selected']) if (own(value, key)) {
      if (Array.isArray(value[key]) && value[key].every(item => object(item))) result[key] = entityList(value[key], env, missing, key, 128);
      else if (identifier(value[key])) result[key] = value[key];
      else if (Array.isArray(value[key]) && value[key].length <= 128 && value[key].every(identifier)) result[key] = [...value[key]];
      else missing.push(`${key}:invalid`);
    }
    if (own(value, 'source') && optionalObject(value.source, missing, 'source')) result.source = entity(value.source, env, missing, 'source.');
    if (own(value, 'origin') && optionalObject(value.origin, missing, 'origin')) result.origin = pick(value.origin, {
      ...fields('kind sourceCardId', text), ...fields('sourceEntityId round order', integer),
    }, missing, 'origin.');
    if (own(value, 'opportunity') && optionalObject(value.opportunity, missing, 'opportunity')) {
      result.opportunity = pick(value.opportunity, fields('buttonEntityId remaining used', value => value === null || integer(value)), missing, 'opportunity.');
      mapIds(value.opportunity, result.opportunity, env, missing, 'opportunity.');
    }
  }
  for (const key of REQUIRED[section]) if (!own(result, key) || result[key] === null) missing.push(`${key}:missing`);
  if (section === 'combatOpenings') {
    if (!own(result, 'friendlyBoard') && !own(result, 'board')) missing.push('friendlyBoard:missing');
    if (result.friendlyBoardComplete !== true && result.localBoardComplete !== true) missing.push('friendlyBoardComplete:unproven');
    if (result.opponentBoardComplete !== true) missing.push('opponentBoardComplete:unproven');
  }
  if (section === 'affordability') for (const key of ['boardComplete', 'handComplete'])
    if (result[key] !== true) missing.push(`${key}:unproven`);
  if (section === 'protections' && !own(result, 'players') && !own(result, 'localProtection')
      && !own(result, 'opponentProtection') && !own(result, 'health')) missing.push('protection:missing');
  if (['coverage_gap', 'unknown'].includes(result.quality) || result.complete === false) missing.push('quality:incomplete');
  return result;
}

function authorized(record, section, value, env, fallbackSubject) {
  const context = record.sourceContext;
  if (section === 'coinCaps' && record.visibility !== 'owner_private') return { reason: 'coin_cap_requires_private' };
  if (!object(context) || !own(context, 'perspectiveOwner') || context.perspectiveOwner === null)
    return { reason: 'event_owner_unknown' };
  checkedObject(context, 'sourceContext');
  if (own(context, 'accountId') && context.accountId !== env.source.accountId) return { reason: 'event_account_mismatch' };
  const scoped = { ...env.source, summary: { context, identities: env.source.summary.identities ?? {} } };
  const classification = classifySource(env.room, scoped);
  if (classification.classification !== 'player_primary') return { reason: classification.reason };
  const local = mappedPlayer(env.room, env.source, context.localPlayerId ?? context.localPlayer);
  if (local === null || local !== classification.perspectiveOwner) return { reason: 'local_owner_mismatch' };
  const rawSubject = fallbackSubject ?? value.localPlayerId ?? value.viewPlayerId ?? value.playerId;
  if (section === 'protections' && Array.isArray(value.players)
      && value.players.filter(player => object(player) && mappedPlayer(env.room, env.source, player.playerId) === local).length > 1)
    return { reason: 'duplicate_local_protection' };
  const coreProtection = section === 'protections' && record.visibility === 'public' && record.ownerPlayerId == null
    && !own(value, 'localPlayerId') && Array.isArray(value.players)
    && value.players.filter(player => object(player) && mappedPlayer(env.room, env.source, player.playerId) === local).length === 1;
  const subject = rawSubject == null && (!PRIVATE.has(section) || coreProtection) ? local : mappedPlayer(env.room, env.source, rawSubject);
  if (PRIVATE.has(section) || record.visibility === 'owner_private') {
    const subjects = [record.subjectPlayerId, value.playerId, value.viewPlayerId, value.localPlayerId].filter(value => value != null);
    if (subjects.some(value => mappedPlayer(env.room, env.source, value) !== local)) return { reason: 'private_subject_mismatch' };
    const owner = mappedPlayer(env.room, env.source, record.ownerPlayerId);
    // This one public BaseKind is emitted without owner metadata. Its explicit
    // localPlayerId must prove the same own-view binding; no other private
    // section can use its public visibility bit to bypass an unknown owner.
    const publicProtection = section === 'protections' && record.visibility === 'public'
      && record.ownerPlayerId == null && (own(value, 'localPlayerId')
        && mappedPlayer(env.room, env.source, value.localPlayerId) === local || coreProtection);
    if (owner === null && !publicProtection) return { reason: 'private_owner_unknown' };
    if ((!publicProtection && owner !== local) || subject !== local) return { reason: 'private_owner_mismatch' };
  } else if (record.visibility !== 'public') return { reason: 'visibility_unknown' };
  // Public player observations may describe the other seven players, but only
  // their small public stat whitelist is retained below.
  if (!['players', 'outcomes', 'publicCombats'].includes(section) && subject !== local) return { reason: 'subject_owner_mismatch' };
  if (subject === null) return { reason: 'subject_unbound' };
  return { playerId: subject, context: {
    gameUuid: context.gameUuid, gameType: classification.gameType,
    localRole: 'player', localPlayerId: local, perspectiveOwner: local,
    ...(identifier(context.intervalId) ? { intervalId: context.intervalId } : {}),
  } };
}

function normalizeRecord(record, section, round, env, fallbackSubject) {
  checkedObject(record, 'record');
  const rejected = reason => { env.issue({ round, section, seq: integer(record.seq) ? record.seq : null, reason }); return null; };
  if (!integer(record.seq) || record.seq < 1 || record.seq > env.source.summary.throughSeq) return rejected('sequence_outside_watermark');
  if (!object(record.value)) return rejected('value_missing');
  checkedObject(record.value, 'record.value');
  const auth = authorized(record, section, record.value, env, fallbackSubject);
  if (auth.reason) return rejected(auth.reason);
  if (!object(record.evidence) || !text(record.evidence.eventId)) return rejected('event_proof_missing');
  const missing = section === 'outcomes' ? [...(record.outcomeMissing ?? [])] : [];
  const proof = pick(record.evidence, PROOF_FIELDS, missing, 'proof.');
  const value = section === 'players' ? pick(record.value, PLAYER_FIELDS, missing)
    : sanitizeValue(section, record.value, { ...env, round, phase: record.phase }, missing);
  if (section === 'players') {
    sanitizeEliminationEvidence(record.value, value, missing);
    if (value.kind !== 'player_outcome' && !own(value, 'health') && !own(value, 'armor')
      && !own(value, 'endHealth') && !own(value, 'tavernTier')) return null;
    value.playerId = auth.playerId;
    for (const key of ['health', 'armor', 'endHealth']) if (own(value, key) && value[key] === null) missing.push(`${key}:unknown`);
  }
  if (!['hero_select', 'recruit', 'combat', 'complete'].includes(record.phase)) missing.push('phase:unknown');
  if (record.observedRound != null && record.observedRound !== round) missing.push('observedRound:mismatch');
  const result = { seq: record.seq, playerId: auth.playerId,
    phase: ['hero_select', 'recruit', 'combat', 'complete'].includes(record.phase) ? record.phase : null,
    observedRound: record.observedRound ?? null, sourceContext: auth.context,
    proof, value, missing: [...new Set(missing)].sort() };
  for (const reason of result.missing) env.issue({ round, section, seq: record.seq, reason });
  return result;
}

function recordsFor(round, section) {
  if (section === 'publicCombats') return (round.battles ?? []).filter(record => record.value?.kind === 'public_combat_memory')
    .flatMap(record => memoryCombatRows({ gameRound: record.observedRound, phase: record.phase, payload: record.value }).map(row => ({
      ...record, value: { kind: 'public_combat_memory', ...row, ghost: row.ghost === true } })));
  if (section === 'outcomes') {
    checkedObject(round.players ?? {}, 'players');
    const playerObservations = Object.values(round.players ?? {}).flatMap(player => {
      checkedObject(player, 'player');
      return player.observations ?? [];
    });
    return (round.placements ?? []).flatMap(record => {
      checkedObject(record, 'outcome');
      if (record.value != null) checkedObject(record.value, 'outcome.value');
      const rawId = record.value?.playerId;
      const observations = playerObservations.filter(row => {
        checkedObject(row, 'observation'); if (row.value != null) checkedObject(row.value, 'observation.value');
        return row.seq === record.seq && row.value?.playerId === rawId;
      });
      if (!observations.length) return [{ ...record, outcomeMissing: ['observation:missing'] }];
      return observations.map(observation => {
        // A summary's placement and its original player observation must refer
        // to this exact event, never a nearby event or the mutable latest row.
        const missing = [];
        for (const row of [record, observation]) for (const key of ['evidence', 'sourceContext'])
          if (row[key] != null) checkedObject(row[key], `outcome.${key}`);
        if (record.evidence?.eventId !== observation.evidence?.eventId) missing.push('observation:event_mismatch');
        if (canonicalJson(record.sourceContext ?? null) !== canonicalJson(observation.sourceContext ?? null)) missing.push('observation:context_mismatch');
        const value = { ...record.value };
        const rank = observation.value.finalPlacement ?? observation.value.placement ?? observation.value.rank ?? observation.value.leaderboardPlace;
        if (rank !== record.value.rank) missing.push('observation:rank_mismatch');
        for (const key of ['kind', 'boundary', 'quality', 'complete', 'final', 'placementStatus', 'eliminated', 'playState',
          'terminalEvidence', 'eliminationRound', 'eliminationEvidence', 'settlement'])
          if (own(observation.value, key)) value[key] = observation.value[key];
        if (own(observation.value, 'evidence')) value.outcomeEvidence = observation.value.evidence;
        // Undefined occurrence fields are absence, not fabricated null evidence.
        for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
        return { ...record, value, outcomeMissing: missing };
      });
    });
  }
  if (['pairings', 'combatResults'].includes(section)) return Array.isArray(round.battles)
    ? round.battles.filter(record => record.value?.kind === (section === 'pairings' ? 'combat_pairing' : 'combat_result')) : [];
  const value = round[section];
  if (section === 'selections' && object(value)) return Object.values(value).flatMap(rows => Array.isArray(rows) ? rows : []);
  return Array.isArray(value) ? value : [];
}

function sourceRounds(source) {
  const values = source.rounds ?? source.summary.rounds ?? {};
  if (Array.isArray(values)) return values.map(value => [value.round, value]);
  checkedObject(values, 'rounds');
  return Object.entries(values).map(([round, value]) => [Number(round), value]);
}

/** Build a detached canonical server-private snapshot. Unknown fields are
 * discarded at every retained payload level. Missing facts remain explicit;
 * this module never decides that an animal is satisfied or has no trigger. */
export function createRuleSnapshot({ context, sources } = {}) {
  checkedObject(context, 'context');
  if (!text(context.roomId) || !integer(context.roomRound) || !text(context.gameUuid)
      || !integer(context.contextRevision ?? context.revision)
      || own(context, 'contextRevision') && own(context, 'revision') && context.contextRevision !== context.revision
      || context.attemptId != null && !text(context.attemptId) || !Array.isArray(context.players)) fail('context.binding');
  if (!Array.isArray(sources)) fail('sources');
  const playerIds = context.players.map(websitePlayerId);
  if (playerIds.some(id => !text(id)) || new Set(playerIds).size !== playerIds.length) fail('context.players');
  const room = { ...context }, missing = [], conflicts = [], sourceWatermarks = {}, results = [];
  const contextSignature = ruleSnapshotContextSignature(context);
  for (const source of sources) {
    checkedObject(source, 'source'); checkedObject(source.summary, 'summary');
    if (!text(source.sourceId) || !text(source.accountId) || !integer(source.summary.throughSeq)
        || own(source.summary, 'captureId') && source.summary.captureId !== source.sourceId
        || own(sourceWatermarks, source.sourceId)) fail('source.binding');
    Object.defineProperty(sourceWatermarks, source.sourceId, { value: source.summary.throughSeq, enumerable: true });
    const issue = value => missing.push({ sourceId: source.sourceId, ...value });
    const env = { room, source, issue }, rounds = [], roundIds = new Set();
    const authorityKey = contentHash({ contextSignature, sourceId: source.sourceId, accountId: source.accountId,
      identities: source.summary.identities ?? {} });
    for (const [roundNumber, round] of sourceRounds(source)) {
      if (!integer(roundNumber) || roundNumber > 100 || roundIds.has(roundNumber)) fail('round.binding');
      roundIds.add(roundNumber); checkedObject(round, 'round');
      const cacheKey = `${authorityKey}:${roundNumber}:${Math.min(source.summary.throughSeq, round.lastSeq ?? source.summary.throughSeq)}`;
      const cached = Object.isFrozen(round) ? normalizedRounds.get(round) : null;
      if (cached?.key === cacheKey) {
        rounds.push(cached.result); missing.push(...cached.missing); conflicts.push(...cached.conflicts); continue;
      }
      const missingFrom = missing.length, conflictFrom = conflicts.length;
      const sections = {}, result = { round: roundNumber, closed: round.closed === true, sections, players: [] };
      result.sectionCoverage = {};
      for (const key of ['firstSeq', 'lastSeq']) if (own(round, key)) {
        if (integer(round[key]) && round[key] <= source.summary.throughSeq) result[key] = round[key];
        else issue({ round: roundNumber, reason: `${key}:outside_watermark` });
      }
      if (round.slim === true) { issue({ round: roundNumber, reason: 'full_round_required' }); rounds.push(result); continue; }
      if (round.closed === true && object(round.confirmedBy) && text(round.confirmedBy.eventId))
        result.confirmedBy = pick(round.confirmedBy, PROOF_FIELDS, [], 'confirmedBy.');
      else if (round.closed === true) issue({ round: roundNumber, reason: 'closure_proof_missing' });
      for (const section of Object.keys(SCHEMAS)) {
        const original = recordsFor(round, section);
        const records = original.map(record => normalizeRecord(record, section, roundNumber, env)).filter(Boolean);
        const present = own(round, ['pairings', 'combatResults', 'publicCombats'].includes(section) ? 'battles' : section === 'outcomes' ? 'placements' : section);
        result.sectionCoverage[section] = { observed: present ? original.length : null, accepted: records.length };
        if (!present) issue({ round: roundNumber, section, reason: 'section_missing' });
        const identities = new Map();
        for (const record of records) {
          const key = `${record.seq}:${record.playerId}`, values = identities.get(key) ?? [];
          values.push(record); identities.set(key, values);
        }
        for (const values of identities.values()) if (ordered(values).length > 1) conflicts.push({ sourceId: source.sourceId,
          round: roundNumber, section, seq: values[0].seq, reason: 'observation_conflict',
          refs: ordered(values.map(value => value.proof.eventId)), valueDigests: ordered(values.map(contentHash)) });
        sections[section] = ordered(records);
      }
      checkedObject(round.players ?? {}, 'players');
      for (const [rawId, player] of Object.entries(round.players ?? {})) {
        checkedObject(player, 'player');
        for (const record of player.observations ?? []) {
          const value = normalizeRecord(record, 'players', roundNumber, env, player.playerId ?? rawId);
          if (value) result.players.push(value);
        }
      }
      result.players = ordered(result.players); rounds.push(result);
      if (Object.isFrozen(round)) normalizedRounds.set(round, { key: cacheKey, result,
        missing: missing.slice(missingFrom), conflicts: conflicts.slice(conflictFrom) });
    }
    results.push({ sourceId: source.sourceId, accountId: source.accountId, throughSeq: source.summary.throughSeq,
      rounds: rounds.sort((a, b) => a.round - b.round) });
  }
  const result = { version: RULE_SNAPSHOT_VERSION, roomId: context.roomId, roomRound: context.roomRound,
    gameUuid: context.gameUuid, attemptId: context.attemptId ?? null,
    contextRevision: context.contextRevision ?? context.revision,
    rosterDigest: ruleSnapshotRosterDigest(context.players),
    sourceWatermarks: Object.fromEntries(Object.entries(sourceWatermarks).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
    sources: results.sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0),
    missing: ordered(missing), conflicts: ordered(conflicts) };
  freeze(result);
  return freeze({ ...result, digest: ruleSnapshotContentHash(result) });
}
