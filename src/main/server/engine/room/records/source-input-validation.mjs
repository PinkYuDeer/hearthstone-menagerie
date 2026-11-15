import { isDeepStrictEqual } from 'node:util';
/** @import { SourceInputsDocument } from './source-input-types.js' */
/** @typedef {(value: unknown) => boolean} Check */
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
/** @param {...unknown} values @returns {Check} */
const one = (...values) => value => values.includes(value);
/** @type {Check} */ const text = value => typeof value === 'string';
/** @type {Check} */ const nonempty = value => text(value) && value !== '';
/** @type {Check} */ const number = value => typeof value === 'number' && Number.isFinite(value);
/** @type {Check} */ const integer = value => number(value) && Number.isSafeInteger(value) && Number(value) >= 0;
/** @type {Check} */ const boolean = value => typeof value === 'boolean';
const scalar = value => value === null || text(value) || number(value) || boolean(value);
/** @type {Check} */ const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** @param {Check} check @returns {Check} */ const nullable = check => value => value === null || check(value);
/** @param {Check} check @returns {Check} */ const array = check => value => Array.isArray(value) && value.every(check);
/** @param {Check} check @returns {Check} */ const dictionary = check => value => object(value) && Object.values(value).every(check);
/** @param {Record<string, Check>} fields @param {string[]} [required] @returns {Check} */
const shape = (fields, required = []) => value => object(value) && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => Object.hasOwn(fields, key) && fields[key](value[key]));
/** @param {string} names @param {Check} check @returns {Record<string, Check>} */
const fields = (names, check) => Object.fromEntries(names.split(' ').filter(Boolean).map(name => [name, check]));
const strings = array(text), numbers = array(number), nt = nullable(text), nn = nullable(number), nb = nullable(boolean);
const scope = shape({ roomId: nonempty, roomRound: integer, attemptId: nt, gameUuid: nt }, ['roomId', 'roomRound', 'attemptId', 'gameUuid']);
const rawRef = shape({ kind: one('sealed_snapshot', 'direct_companion', 'legacy_automatic', 'legacy_unique_formal'), documentHash: hash }, ['kind', 'documentHash']);
const path = array(value => text(value) || integer(value));
const pointer = shape({ source: rawRef, path }, ['source', 'path']);
const damageIdentity = shape({ ...fields('killerId', nt), ...fields('gameRound damage', nn), outcome: one('win', 'loss', 'tie', null) });
const key = shape({ ...fields('id eventId reportId entryId requestId factCollection key playerId killerId opponentId metric', nt), victimId: scalar,
  ...fields('gameRound occurrence', nn), entry: value => value === null || text(value) || number(value) || damageIdentity(value), entryIdentity: nullable(damageIdentity) });
const pair = shape({ identity: key, key }, ['identity', 'key']);
const reference = shape({ identity: key, key, evidenceRefs: array(pointer), dependencies: array(pointer), version: integer,
  commitment: shape({ ...fields('eventId sealId', nt), ...fields('cursor roomRev contextRevision', nn) }) }, ['identity', 'key', 'evidenceRefs']);
const sourceStatus = one('accepted', 'approved', 'pending', 'rejected', 'withdrawn', 'conflict', 'suspended', 'superseded', 'revoked', 'neutral', null);
const state = shape({ activity: one('active', 'inactive'), withdrawal: one('live', 'withdrawn'),
  status: sourceStatus, reportedDispute: one('none', 'always', 'without-status') }, ['activity', 'status', 'withdrawal', 'reportedDispute']);
const coordinates = shape(fields('gameRound hitIndex occurrence', nn));
const binding = shape({ ...fields('useId instanceId ownerId subjectId playerId requestId animalKey', nt), actorType: one('player', 'god', null) });
const combat = { ...fields('killerId victimId', text), ...fields('lethal killable survivedKillable couldBeKilled hasIceBlock', boolean),
  ...fields('damage ingestEvidenceVersion ingestKillCoverageThroughRound', number), alivePlayerIds: strings };
const outcome = one('win', 'loss', 'tie');
const damageEntry = shape({ ...fields('id killerId targetId', text), ...fields('gameRound damage', nn), outcome, occurrence: number, reference: pair }, ['reference']);
const unusable = shape({ kind: one('unusable') }, ['kind']);
const originalLeaf = value => scalar(value) || unusable(value);
const boardLeaf = originalLeaf;
const triggerEvidence = shape({ manual: boolean,
  trigger: value => value === false || value === 0 || value === '' || value === null
    || shape({ alivePlayerIds: value => text(value) || array(scalar)(value) }, ['alivePlayerIds'])(value) || unusable(value),
  marker: value => value === null || shape(fields('state authority scopeKey', originalLeaf))(value) || unusable(value),
  combatMarker: shape({ authority: originalLeaf }) }, ['manual']);
const board = shape({ gameRound: boardLeaf, phase: boardLeaf, boundary: boardLeaf,
  players: array(shape({ playerId: text, place: value => number(value) && Number(value) >= 1 && Number(value) <= 8,
    health: number, dead: boardLeaf }, ['playerId', 'place', 'health'])) }, ['players']);
const scopeClaim = value => shape({ kind: one('unscoped', 'coordinates', 'unusable'), value: scope }, ['kind'])(value) && object(value)
  && (value.kind === 'coordinates' ? Object.hasOwn(value, 'value') : Object.keys(value).length === 1);
const requirement = one('upgrade_tavern', 'do_not_upgrade_tavern', 'maximum_six_minions', 'play_minion', 'do_not_play_minion', 'maximum_two_dark_gifts');
const detail = shape({ ...fields('upgraded explicitEvent windowClosed cannotUpgrade boardComplete cannotPlay', boolean),
  ...fields('fromTier toTier', nn), ...fields('observedCount used effectFromRound observedThroughRound', number) });
const clock = shape({ ...fields('gameRound version roomRound', number), evidenceFactId: text, phase: one('hero_select', 'recruit', 'combat', 'complete') });
const clockBinding = shape({ roomRound: number, gameUuid: text, snapshotDigest: text,
  refs: array(shape({ sourceId: text, seq: number, eventId: text, intervalId: value => value === null || text(value) || number(value) },
    ['sourceId', 'seq', 'eventId', 'intervalId'])) }, ['roomRound', 'gameUuid']);
const proofFields = { ...fields('eventId sourceEventId observedAt sessionId sourceId', text),
  ...fields('sourceSequence seq fromSeq throughSeq offset lineStart lineEnd', integer) };
const proof = shape(proofFields, ['eventId']);
const mappedIds = fields('playerId localPlayerId viewPlayerId opponentPlayerId', nt);
const snapshotCommon = { ...fields('quality trigger boundary reason kind phase source', nt), ...fields('round observedRound', nn), complete: nb, ...mappedIds };
const eliminationEvidence = shape({ ...fields('heroEntityId transitionRound transitionLine confirmationRound confirmationLine', integer),
  ...fields('healthBefore healthAfter', number), ...fields('transitionTag confirmationBoundary', text) });
const playerFields = { ...snapshotCommon, framePlayerCount: integer, framePlayerIdsUnique: boolean,
  ...fields('frameBoundary frameQuality', nt), frameComplete: nb, ...fields('placement leaderboardPlace health armor endHealth tavernTier damageCap', nn),
  ...fields('endHealthConfirmed immune iceBlock damageCapEnabled final eliminated', nb), eliminationRound: integer, eliminationEvidence,
  ...fields('playState placementStatus terminalEvidence', nt), evidence: value => value === null || text(value) || strings(value), iceBlockEntityIds: numbers };
const entity = shape({ ...fields('entityId position dbId', integer), ...fields('cardId cardType zone race tribe keywordFlags', text),
  ...fields('attack health maxHealth damage armor tier tavernTier', nn), ...fields('golden premium definitionComplete', nb),
  ...fields('races tribes darkGifts', strings), controller: nt,
  tags: shape(fields('TAUNT DIVINE_SHIELD WINDFURY MEGA_WINDFURY REBORN POISONOUS VENOMOUS STEALTH IMMUNE HAS_DARK_GIFT CANT_ATTACK PREMIUM TECH_LEVEL CARDRACE',
    value => value === null || text(value) || number(value) || boolean(value))),
  effects: array(shape({ ...fields('kind cardId', text), ...fields('entityId sourceEntityId', integer) })),
  metadata: shape({ ...fields('race raceSource tavernTierSource catalogBuild catalogSourceSha256 gameBuild catalogVersionStatus', nt), races: strings, tavernTier: nn }) });
const boards = fields('board friendlyBoard opponentBoard', nullable(array(entity)));
const context = shape({ ...fields('gameUuid gameType gameTypeRaw localRole role localPlayerId perspectiveOwner', nt) });
const resource = shape({ version: integer, validated: boolean, complete: boolean, missing: strings, inputDigest: hash, ...mappedIds,
  counts: nullable(shape(fields('boardMinionCount handMinionCount coinSpellCount bloodCoinSpellCount corruptedCoinSpellCount', integer))), inputProof: shape(proofFields) });
const player = shape(playerFields);
const identifier = value => text(value) || integer(value);
const entitiesOrIds = value => array(entity)(value) || array(identifier)(value);
/** @type {Record<string, Check>} */
const snapshotValues = {
  players: player,
  publicCombats: shape({ ...snapshotCommon, ...fields('gameRound damageTaken damageDealt', integer), ghost: boolean }),
  coinCaps: shape({ ...snapshotCommon, coinCap: nn, coinCapEvidence: nt, stateQuality: text, final: boolean }),
  combatResults: shape({ ...Object.fromEntries(Object.entries(snapshotCommon).filter(([name]) => name !== 'source')),
    ...fields('pairingScope outcome', nt), ...fields('healthLost armorLost damageApplied attackValue damageCap', nn),
    ...fields('attackerEntityId defenderEntityId', nn), lethal: nb, ghost: nb, issues: strings,
    source: shape(fields('kind evidence', text)), perspective: shape({ isSpectating: nb, source: nt, watchedPlayerId: nt }), resultBoundaryProven: boolean }),
  outcomes: shape({ ...snapshotCommon, rank: integer, ...fields('placementStatus playState terminalEvidence', nt), eliminated: nb, final: nb,
    eliminationRound: integer, outcomeEvidence: strings,
    settlement: nullable(shape({ id: text, observationRound: integer,
      players: array(shape({ playerId: nt, ...fields('rank previousRank eliminationRound', integer) }, ['playerId'])) })),
    eliminationEvidence }),
  pairings: shape({ ...snapshotCommon, pairingScope: nt, ghost: nb,
    players: array(shape({ playerId: nt, health: nn, playState: nt }, ['playerId'])) }),
  combatOpenings: shape({ ...snapshotCommon, ...fields('localBoardComplete friendlyBoardComplete opponentBoardComplete', nb), ...boards,
    players: array(shape({ playerId: nt, ...fields('health armor tavernTier', nn) }, ['playerId'])) }),
  protections: shape({ ...playerFields, players: array(player), localProtection: player, opponentProtection: player }),
  affordability: shape({ ...snapshotCommon, ...fields('canUpgrade boardComplete handComplete', nb),
    ...fields('upgradeCost availableCoins boardMinionCount handMinionCount coinSpellCount bloodCoinSpellCount corruptedCoinSpellCount tavernTier maximumTavernTier shortfall', nn),
    evidence: strings, resourceProof: nullable(resource) }),
  activities: shape({ ...snapshotCommon, ...fields('action evidence', text), ...fields('fromValue toValue fromTier toTier', nn) }),
  selections: shape({ ...Object.fromEntries(Object.entries(snapshotCommon).filter(([name]) => name !== 'source')),
    choiceId: identifier, selectionId: identifier, category: text, choiceType: text, countMin: nn, countMax: nn,
    candidates: value => value === null || identifier(value) || entitiesOrIds(value),
    selected: value => value === null || identifier(value) || entitiesOrIds(value), source: entity,
    origin: shape({ kind: text, sourceCardId: text, ...fields('sourceEntityId round order', integer) }),
    opportunity: shape({ ...fields('buttonEntityId remaining used', nn), ...mappedIds }) }),
  recruitment: shape({ ...snapshotCommon, tavernTier: nn, boardComplete: nb, ...boards }),
  buildObservations: shape({ ...snapshotCommon, ...fields('build catalogBuild catalogHash catalogStatus catalogSourceSha256 gameBuild catalogVersionStatus',
    value => value === null || identifier(value)) }),
  boundaries: shape({ ...snapshotCommon, ...fields('gameUuid gameType terminalEvidence', nt) }),
  continuity: shape({ ...snapshotCommon, ...fields('from to lastCompleteSeq appliesFromSeq appliesThroughSeq', nn), beforeContext: context, afterContext: context }),
};
const snapshotContext = shape({ gameUuid: text, gameType: text, localRole: one('player'), localPlayerId: nt, perspectiveOwner: nt,
  intervalId: identifier }, ['gameUuid', 'gameType', 'localRole', 'localPlayerId', 'perspectiveOwner']);
/** @param {Check} value @returns {Check} */
const snapshotRecord = value => shape({ seq: integer, playerId: nt, phase: one('hero_select', 'recruit', 'combat', 'complete', null),
  observedRound: nn, sourceContext: snapshotContext, proof, value, missing: strings }, ['seq', 'playerId', 'phase', 'observedRound', 'sourceContext', 'proof', 'value', 'missing']);
const sectionNames = Object.keys(snapshotValues).filter(name => name !== 'players');
const snapshotRound = shape({ round: integer, closed: boolean,
  sections: shape(Object.fromEntries(sectionNames.map(name => [name, array(snapshotRecord(snapshotValues[name]))]))),
  players: array(snapshotRecord(player)), sectionCoverage: shape(Object.fromEntries(Object.keys(snapshotValues).map(name =>
    [name, shape({ observed: nn, accepted: integer }, ['observed', 'accepted'])]))), firstSeq: integer, lastSeq: integer, confirmedBy: proof },
['round', 'closed', 'sections', 'players', 'sectionCoverage']);
const issue = shape({ sourceId: text, round: nn, section: text, seq: nn, reason: text, refs: strings, valueDigests: strings }, ['sourceId', 'reason']);
const snapshot = shape({ version: one(1), roomId: nonempty, roomRound: integer, gameUuid: text, attemptId: nt, contextRevision: integer,
  rosterDigest: hash, sourceWatermarks: dictionary(integer), missing: array(issue), conflicts: array(issue), digest: hash,
  sources: array(shape({ sourceId: text, accountId: text, throughSeq: integer, rounds: array(snapshotRound) }, ['sourceId', 'accountId', 'throughSeq', 'rounds'])) },
['version', 'roomId', 'roomRound', 'gameUuid', 'attemptId', 'contextRevision', 'rosterDigest', 'sourceWatermarks', 'missing', 'conflicts', 'digest', 'sources']);
const boardEntity = shape({ tribes: array(one('ABERRATION', 'ALL', 'BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL', 'MURLOC',
  'NAGA', 'PIRATE', 'QUILBOAR', 'TOTEM', 'UNDEAD')), tavernTier: one(1, 2, 3, 4, 5, 6, 7, null) }, ['tribes', 'tavernTier']);
const physicalPlayerRound = { playerId: text, gameRound: number };
/** The maps mirror finite ManualFactValues key/value pairs; optional means missing, not a default. */
const physicalChecks = {
  'placement.final': [shape({ playerId: text }), shape({ rank: one(1, 2, 3, 4, 5, 6, 7, 8) })],
  eliminationRound: [shape({ playerId: text }), shape({ gameRound: number })],
  kill: [shape({ victimId: text, gameRound: number }), shape({ killerId: text, lethal: boolean, alivePlayerIds: strings })],
  damage: [shape({ ...physicalPlayerRound, occurrence: number }), shape({ killerId: text, damage: number, outcome })],
  'battle.result': [shape(physicalPlayerRound), shape({ opponentId: text, outcome, ghost: boolean, lethal: boolean })],
  'opponent.actual': [shape(physicalPlayerRound), shape({ opponentId: text, ghost: boolean })],
  'board.recruitStart': [shape({ gameRound: number }), shape({ players: array(shape({ playerId: text, place: one(1, 2, 3, 4, 5, 6, 7, 8), health: number }, ['playerId', 'place', 'health'])) })],
  'armor.initial': [shape({}), shape({ initialArmorByPlayer: dictionary(number) })],
  'armor.terminal': [shape(physicalPlayerRound), shape({ armor: number })],
  'survival.killable': [shape(physicalPlayerRound), shape({ opponentId: text, killable: nb, survived: boolean, hasIceBlock: nb, ghost: boolean })],
  'tribe.count': [shape({ ...physicalPlayerRound, tribes: array(one('野兽', '恶魔', '龙', '元素', '机械', '鱼人', '畸变怪', '海盗', '野猪人', '亡灵', '中立', '纳迦', '图腾')) }),
    shape({ opponentId: text, selfCount: number, opponentCount: number })],
  'tavern.upgrade': [shape(physicalPlayerRound), shape({ upgraded: boolean, fromTier: one(1, 2, 3, 4, 5, 6, 7, null), toTier: one(1, 2, 3, 4, 5, 6, 7, null), explicitEvent: boolean })],
  'tavern.affordability': [shape(physicalPlayerRound), shape({ canUpgrade: boolean, exceptionAccepted: boolean, shortfall: nn })],
  'darkGift.count': [shape(physicalPlayerRound), shape({ used: number })],
  'board.minionCount': [shape(physicalPlayerRound), shape({ count: one(0, 1, 2, 3, 4, 5, 6, 7), cannotPlay: boolean })],
  'game.terminal': [shape({ kind: one('rules') }), shape({ gameRound: number })],
  'kill.coverage': [shape({ playerId: text, metric: one('kills', 'damage', 'battles', 'survival', 'courage', 'activities', 'selections'), fromRound: number, throughRound: number }),
    shape({ closed: boolean, complete: boolean, noTrigger: boolean })],
  'battle.courage': [shape(physicalPlayerRound), shape({ opponentId: text, selfHealth: number, opponentHealth: number, damage: number })],
  'game.clock': [shape({}), shape({ gameRound: number, phase: one('recruit', 'combat', 'complete') })],
  'opponent.next': [shape(physicalPlayerRound), shape({ opponentId: text, ghost: boolean })],
  'board.combatStart': [shape(physicalPlayerRound), shape({ opponentId: text, ghost: nb, friendlyBoard: array(boardEntity), opponentBoard: array(boardEntity) })],
};
/** @type {Check} */
const physical = value => object(value) && typeof value.factKind === 'string' && Object.hasOwn(physicalChecks, value.factKind)
  && shape({ factKind: text, key: physicalChecks[value.factKind][0], value: nullable(physicalChecks[value.factKind][1]) }, ['factKind', 'key'])(value);
/** @type {Record<string, Check>} */
const dataChecks = {
  'physical-measurement': physical,
  'combat-event': shape({ ...combat, reportIds: strings, directRecorded: boolean, outcome: nullable(outcome), triggerEvidence }), 'combat-claim': shape(combat),
  'battle-report': shape({ opponentId: text, outcome, ghost: boolean, metric: one('courage', 'armored_win', 'survival'), tribes: strings,
    ...fields('selfCount opponentCount selfHealth opponentHealth damage armor', number), ...fields('survived killable hasIceBlock', boolean) }),
  'damage-report': shape({ noTrigger: boolean, entries: array(damageEntry), eventIds: strings, reportRevision: number }),
  'coin-cap': shape({ coinCap: number, revision: number, playerName: text, replaySeed: boolean, evidenceDigest: text }), 'opening-observation': shape({ opponentId: text, ghost: boolean }),
  'physical-positions': shape({ scope: nullable(scope), placements: nullable(array(nt)) }),
  'physical-deaths': shape({ scope: nullable(scope), eliminationRounds: nullable(dictionary(nn)) }),
  'source-ownership': value => shape({ category: one('placements', 'slots', 'eliminations'), value: value => value === null || text(value) || number(value),
    scope: nullable(scope), sourceAuthority: one('human', 'automatic', 'other') }, ['category'])(value) && object(value)
    && (!Object.hasOwn(value, 'value') || (value.category === 'slots' ? nt(value.value) : nn(value.value))),
  'accepted-physical': value => shape({ factKind: one('placement.final', 'eliminationRound', 'board.recruitStart'), scope: nullable(scope),
    value: value => value === null || number(value) || board(value) }, ['factKind'])(value) && object(value)
    && (!Object.hasOwn(value, 'value') || (value.factKind === 'board.recruitStart' ? nullable(board)(value.value) : nn(value.value))),
  'settlement-attestation': shape({ container: one('null', 'object'), scopeClaim, scope: nullable(scope),
    snapshotRef: nullable(shape({ digest: text, snapshotId: text })), conflicts: array(pointer),
    verifiedOutcomes: array(shape({ playerId: text, rank: number, eliminationRound: number, evidenceRefs: array(pointer) })) }, ['container', 'scopeClaim']),
  'execution-assessment': shape({ scopeClaim, terminationStatus: sourceStatus,
    requirement: value => requirement(value) || shape({ kind: one('other', 'unusable') }, ['kind'])(value),
    details: detail, observedAt: text, lethal: scalar, victimId: scalar }, ['scopeClaim', 'terminationStatus']),
  'upgrade-assessment': shape({ scopeClaim, ...fields('upgradeCost availableCoins boardMinionCount handMinionCount coinSpellCount bloodCoinSpellCount corruptedCoinSpellCount tavernTier maximumTavernTier', nn),
    atMaximumTier: nb, trigger: nt, quality: nt, evidenceDigest: nt, evidenceFactIds: strings,
    acceptedCannotUpgrade: boolean, reviewedEvidenceDigest: nt, suspended: boolean, invalidatedAt: nt }, ['scopeClaim']),
  'early-end': shape({ scope: nullable(scope), knownRound: number }),
  clock: shape({ clock: nullable(clock), binding: nullable(clockBinding), revision: nn }),
  context: shape({ ...fields('version roomRound', nn), gameUuid: nt, enabled: nb,
    gameNames: nullable(dictionary(shape(fields('gameName evidenceFactId', text)))) }), snapshot,
};
const metadata = shape({ createdAt: nt, updatedAt: nt, submittedBy: nullable(shape(fields('id name role playerId', nt))) });
const base = shape({ kind: text, origin: pointer, authority: one('human', 'automatic'), sourceState: state, coordinates, binding, reference, metadata,
  missing: strings, data: () => true }, ['kind', 'origin', 'authority', 'sourceState', 'coordinates', 'binding', 'reference', 'missing', 'data']);
const input = value => base(value) && object(value) && typeof value.kind === 'string' && Object.hasOwn(dataChecks, value.kind) && dataChecks[value.kind](value.data);
const owner = value => shape({ kind: one('conversion', 'admission'), id: nonempty, document: rawRef }, ['kind'])(value) && object(value)
  && (value.kind === 'conversion' ? Object.keys(value).length === 1 : Object.hasOwn(value, 'id') && Object.hasOwn(value, 'document'));
const legacyRef = shape({ kind: one('legacy_automatic', 'legacy_unique_formal'), documentHash: hash }, ['kind', 'documentHash']);
const documentShape = value => shape({ kind: one('source_inputs'), payload: shape({ version: one(1), scope, owner,
  originals: array(rawRef), legacySources: array(legacyRef), inputs: array(input) }, ['version', 'scope', 'owner', 'originals', 'inputs']) }, ['kind', 'payload'])(value)
  && object(value) && object(value.payload) && object(value.payload.owner)
  && (value.payload.owner.kind === 'conversion' ? Object.hasOwn(value.payload, 'legacySources') : !Object.hasOwn(value.payload, 'legacySources'));

/** Reject executable/non-JSON input before reading any value, including nested snapshot metadata.
 * @param {unknown} value @param {Set<object>} [ancestors] @returns {boolean} */
export function isSourceInputsJson(value, ancestors = new Set()) {
  if (value === null || text(value) || boolean(value) || number(value)) return true;
  if (typeof value !== 'object' || value === null || ancestors.has(value) || !Array.isArray(value) && !object(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value), keys = Reflect.ownKeys(descriptors);
  if (keys.some(key => typeof key !== 'string' || !Object.hasOwn(descriptors[key], 'value')
    || !(Array.isArray(value) && key === 'length') && descriptors[key].enumerable !== true)) return false;
  if (Array.isArray(value) && (keys.length !== value.length + 1
    || Array.from({ length: value.length }, (_, index) => index).some(index => !Object.hasOwn(value, index)))) return false;
  ancestors.add(value);
  const valid = keys.every(key => key === 'length' && Array.isArray(value) || isSourceInputsJson(descriptors[String(key)].value, ancestors));
  ancestors.delete(value);
  return valid;
}
/** Structural validation only. No old tags, ledger plans, animal modules or rule evaluation.
 * @param {unknown} value @returns {value is SourceInputsDocument} */
export function isSourceInputsDocument(value) { return isSourceInputsJson(value) && documentShape(value); }
/** @param {unknown} value @returns {asserts value is SourceInputsDocument} */
export function assertSourceInputsDocument(value) {
  if (!isSourceInputsDocument(value)) throw new TypeError('invalid_source_inputs:shape');
}
/** Validate an exact outer scope. Inner proof scopes are deliberately not repaired or qualified here.
 * @param {unknown} value @param {unknown} expected @param {boolean} [allowUnboundGame] */
export function sameSourceInputScope(value, expected, allowUnboundGame = false) {
  if (!scope(value) || !scope(expected) || !object(value) || !object(expected)) return false;
  return isDeepStrictEqual(value, expected) || allowUnboundGame && value.gameUuid === null && expected.gameUuid !== null
    && ['roomId', 'roomRound', 'attemptId'].every(key => value[key] === expected[key]);
}

export { triggerEvidence as isSourceTriggerEvidence };
