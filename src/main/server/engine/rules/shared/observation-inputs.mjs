import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';

/** Pure reads over the selected current or historical carrier. The boundary resolves source documents once. */
/** @import { FactScope } from '../../room/records/fact-record-types.js' */
/** @import { ObservationRecords } from '../../room/records/observation-record-types.js' */
/** @import { ObservationInputs, ObservationInputRoom, ObservationInputResult, ObservationFieldResult,
 * AutomaticFactPool, SealedRuleSnapshot, AutomaticObservationValues, FormalObservationValues
 * } from '../../room/records/observation-input-types.js' */

/** Original coordinates only. A historical caller selects its own section before deriving the scope.
 * @param {{id:string,roundNumber?:number,current?:{records?:{observations?:ObservationRecords}}}} room
 * @returns {FactScope} */
export function observationScope(room) {
  const original = room.current?.records?.observations;
  return { roomId: room.id, roomRound: room.roundNumber ?? 0,
    attemptId: original?.attempt?.id ?? original?.scope?.attemptId ?? null, gameUuid: original?.scope?.gameUuid ?? null };
}

/** @param {FactScope | null | undefined} value */
const completeScope = value => !!value && typeof value.roomId === 'string' && Number.isSafeInteger(value.roomRound)
  && value.roomRound >= 0 && (value.attemptId === null || typeof value.attemptId === 'string')
  && (value.gameUuid === null || typeof value.gameUuid === 'string');

/** @param {FactScope | null | undefined} left @param {FactScope | null | undefined} right */
export function sameObservationAttempt(left, right) {
  return completeScope(left) && completeScope(right) && !!left && !!right
    && left.roomId === right.roomId && left.roomRound === right.roomRound && left.attemptId === right.attemptId;
}

/** @param {FactScope | null | undefined} left @param {FactScope | null | undefined} right */
export function sameObservationScope(left, right) {
  return sameObservationAttempt(left, right) && left?.gameUuid === right?.gameUuid;
}

/** The caller selects a historical round's carrier explicitly. There is no fallback to the current round.
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope
 * @returns {ObservationInputResult<ObservationInputs>} */
export function observationInputs(room, expectedScope) {
  const value = room?.observationInputs;
  if (!completeScope(expectedScope)) return { value: null, diagnostics: [{ code: 'observation_scope_missing' }] };
  if (!value) return { value: null, diagnostics: [{ code: 'observation_inputs_missing', expectedScope }] };
  const diagnostics = [...value.diagnostics];
  if (!value.scope) return { value: null, diagnostics: [...diagnostics,
    { code: 'observation_scope_missing', expectedScope, actualScope: null }] };
  if (!sameObservationScope(value.scope, expectedScope)) return { value: null, diagnostics: [...diagnostics,
    { code: 'observation_scope_mismatch', expectedScope, actualScope: value.scope }] };
  return { value, diagnostics };
}

/** No snapshot is a valid direct-only input. Original digest and all original rows remain untouched.
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope
 * @returns {ObservationInputResult<SealedRuleSnapshot>} */
export function observationSnapshot(room, expectedScope) {
  const input = observationInputs(room, expectedScope), value = input.value?.snapshot ?? null;
  if (value && !sameObservationScope(value, expectedScope)) return { value: null, diagnostics: [...input.diagnostics,
    { code: 'observation_snapshot_scope_mismatch', expectedScope, actualScope: value }] };
  return { value, diagnostics: input.diagnostics };
}

/** Reads the once-built pool, never rebuilds one from another round or from legacy formal fields.
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope
 * @returns {ObservationInputResult<AutomaticFactPool>} */
export function observationFactPool(room, expectedScope) {
  const input = observationInputs(room, expectedScope), value = input.value?.factPool ?? null;
  if (!input.value) return { value: null, diagnostics: input.diagnostics };
  if (!value) return { value: null, diagnostics: [...input.diagnostics, { code: 'observation_pool_missing', expectedScope }] };
  if (!sameObservationScope(value.scope, expectedScope)) return { value: null, diagnostics: [...input.diagnostics,
    { code: 'observation_pool_scope_mismatch', expectedScope, actualScope: value.scope }] };
  return { value, diagnostics: input.diagnostics };
}

/** A null original value remains null. Only an absent field is reported as missing.
 * @template {keyof AutomaticObservationValues} Field
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope @param {Field} field
 * @returns {ObservationFieldResult<AutomaticObservationValues[Field] | null>} */
export function automaticObservationField(room, expectedScope, field) {
  const input = observationInputs(room, expectedScope), value = input.value?.automatic[field];
  const diagnostics = input.value && value === undefined ? [...input.diagnostics,
    { code: /** @type {const} */ ('observation_automatic_field_missing'), field, expectedScope }] : input.diagnostics;
  return { value, diagnostics };
}

/** Historical formal measurements remain independent of the modern sealed snapshot.
 * @template {keyof FormalObservationValues} Field
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope @param {Field} field
 * @returns {ObservationFieldResult<FormalObservationValues[Field] | null>} */
export function formalObservationField(room, expectedScope, field) {
  const input = observationInputs(room, expectedScope), value = input.value?.formal[field];
  const diagnostics = input.value && value === undefined ? [...input.diagnostics,
    { code: /** @type {const} */ ('observation_formal_field_missing'), field, expectedScope }] : input.diagnostics;
  return { value, diagnostics };
}

/** @import { ObservationDocument } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { OriginalObservationValue, AutomaticObservationGuards, FormalObservationGuards,
 * ParsedLegacyObservationDocument, HistoricalAutomaticMetadata, HistoricalSettlementLedger, HistoricalScopedLedger,
 * HistoricalOpeningRegistration, HistoricalExecutionEvidence, HistoricalExecutionPenalty, HistoricalFormalClock,
 * HistoricalAutomaticRow, HistoricalAcceptedFact, HistoricalSettlementProof
 * } from '../../room/records/observation-input-types.js' */
/** @import { HistoricalObservationClockBinding } from '../../room/records/observation-record-types.js' */
/** @import { CombatEvent, CombatClaim, BattleClaim, DamageClaim, AchievementClaim } from '../../room/records/fact-record-types.js' */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const objectValue = value => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @returns {value is string} */
const stringValue = value => typeof value === 'string';
/** @param {unknown} value @returns {value is number} */
const numberValue = value => typeof value === 'number' && Number.isFinite(value);
/** @param {unknown} value @returns {value is boolean} */
const booleanValue = value => typeof value === 'boolean';
/** @param {unknown} value @returns {value is OriginalObservationValue} */
function originalValue(value) {
  return value === null || stringValue(value) || numberValue(value) || booleanValue(value)
    || Array.isArray(value) && value.every(originalValue)
    || objectValue(value) && Object.values(value).every(originalValue);
}
/** @param {unknown} value @param {(value: unknown) => boolean} test */
const arrayOf = (value, test) => Array.isArray(value) && value.every(test);
/** @param {unknown} value @param {(value: unknown) => boolean} test */
const dictionaryOf = (value, test) => objectValue(value) && Object.values(value).every(test);
/** Extra original fields are retained, never projected away. Only the declared historical view is narrowed.
 * @param {unknown} value @param {Record<string, (value: unknown) => boolean>} fields @param {string[]} [required] */
const originalShape = (value, fields, required = []) => objectValue(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.entries(fields).every(([key, test]) => !Object.hasOwn(value, key) || test(value[key]));
/** @param {unknown} value */
const nullableString = value => value === null || stringValue(value);
/** @param {unknown} value */
const nullableNumber = value => value === null || numberValue(value);
/** @param {unknown} value */
const strings = value => arrayOf(value, stringValue);
/** @param {unknown} value */
const originals = value => arrayOf(value, originalValue);
/** @param {unknown} value @returns {value is OriginalObservationValue} */
const structuredOriginal = value => (objectValue(value) || Array.isArray(value)) && originalValue(value);
/** @param {unknown} value */
const actorValue = value => originalShape(value, { role: stringValue, id: nullableString,
  name: nullableString, playerId: nullableString }, ['role']);
/** @param {unknown} value @returns {value is FactScope} */
const scopeValue = value => originalShape(value, { roomId: stringValue, roomRound: numberValue,
  attemptId: nullableString, gameUuid: nullableString }, ['roomId', 'roomRound', 'attemptId', 'gameUuid']);
/** @type {Record<string, (value: unknown) => boolean>} */
const metadataFields = { id: stringValue, scope: scopeValue, status: stringValue, withdrawn: booleanValue,
  authority: value => value === 'human' || value === 'ingest_auto', source: stringValue, createdAt: stringValue,
  updatedAt: stringValue, submittedBy: actorValue, evidenceDigest: stringValue,
  resolvedAt: stringValue, reviewedAt: stringValue, resolvedBy: actorValue, evidenceRefs: originals,
  ingestCombat: value => originalShape(value, { authority: stringValue, state: stringValue, refs: originals }) };
const inputFields = { ...metadataFields, killerId: stringValue, victimId: stringValue, gameRound: numberValue,
  lethal: booleanValue, damage: numberValue, alivePlayerIds: strings, killable: booleanValue,
  survivedKillable: booleanValue, couldBeKilled: booleanValue, hasIceBlock: booleanValue,
  skillRequestId: nullableString, playerId: stringValue, ownerId: stringValue, subjectId: stringValue };
/** @param {unknown} value @returns {value is HistoricalAutomaticRow<CombatEvent>[]} */
const combatEventsValue = value => arrayOf(value, row => originalShape(row, { ...inputFields,
  reportIds: strings, directRecorded: booleanValue }));
/** @param {unknown} value @returns {value is HistoricalAutomaticRow<CombatClaim>[]} */
const combatClaimsValue = value => arrayOf(value, row => originalShape(row, inputFields));
/** @param {unknown} value */
const battleOutcome = value => value === 'win' || value === 'loss' || value === 'tie';
/** @param {unknown} value */
const tribeValue = value => arrayOf(value, tribe => typeof tribe === 'string'
  && ['野兽', '恶魔', '龙', '元素', '机械', '鱼人', '畸变怪', '海盗', '野猪人', '亡灵', '中立'].includes(tribe));
/** @param {unknown} value */
const registeredBattleAnimal = value => typeof value === 'string' && loadAllAnimals().some(definition => definition.key === value
  && (definition.registrations ?? []).some(row => row.kind === 'battle-record' && row.command === 'record_skill_battle'));
/** @param {unknown} value @returns {value is HistoricalAutomaticRow<BattleClaim>[]} */
const battlesValue = value => arrayOf(value, row => originalShape(row, { ...inputFields,
  actorType: item => item === 'player' || item === 'god',
  animalKey: registeredBattleAnimal,
  opponentId: stringValue, outcome: battleOutcome, ghost: booleanValue,
  metric: item => typeof item === 'string' && ['courage', 'armored_win', 'survival'].includes(item),
  tribes: tribeValue, selfCount: numberValue, opponentCount: numberValue, selfHealth: numberValue,
  opponentHealth: numberValue, survived: booleanValue, armor: numberValue }));
/** @param {unknown} value @returns {value is HistoricalAutomaticRow<DamageClaim>[]} */
const damageClaimsValue = value => arrayOf(value, row => originalShape(row, { ...inputFields,
  actorType: item => item === 'player' || item === 'god', noTrigger: booleanValue, eventIds: strings,
  entries: item => arrayOf(item, entry => originalShape(entry, { gameRound: numberValue, targetId: stringValue,
    damage: numberValue }, ['gameRound', 'targetId', 'damage'])) }));
/** @param {unknown} value @returns {value is HistoricalAutomaticRow<AchievementClaim>[]} */
const achievementsValue = value => arrayOf(value, row => originalShape(row, { ...metadataFields, playerId: stringValue,
  playerName: stringValue, coinCap: numberValue, revision: numberValue }));
/** @param {unknown} value @param {(value: unknown) => boolean} measurement */
const acceptedFactValue = (value, measurement) => originalShape(value, { scope: scopeValue, status: stringValue,
  authority: stringValue, value: item => item === null || measurement(item), dispute: originalValue,
  eventId: stringValue, sealId: stringValue, cursor: numberValue, roomRev: numberValue, contextRevision: numberValue });
/** @param {unknown} value */
const boardValue = value => originalShape(value, { players: players => arrayOf(players, player => originalShape(player,
  { playerId: stringValue, place: place => numberValue(place) && place >= 1 && place <= 8,
    health: numberValue }, ['playerId', 'place', 'health'])) }, ['players']);
/** @param {unknown} value @returns {value is HistoricalSettlementProof} */
const settlementProofValue = value => originalShape(value, { scope: scopeValue, snapshotRef: item => originalShape(item,
  { digest: stringValue, snapshotId: stringValue }), conflicts: originals,
  verifiedOutcomes: item => arrayOf(item, row => originalShape(row, { playerId: stringValue, rank: numberValue,
    eliminationRound: numberValue, evidenceRefs: originals })) });
/** @param {unknown} value @returns {value is HistoricalSettlementLedger} */
const settlementLedgerValue = value => originalShape(value, { scope: scopeValue,
  automaticPlacements: item => arrayOf(item, nullableString),
  automaticEliminationRounds: item => dictionaryOf(item, entry => nullableNumber(entry) || stringValue(entry)),
  ownership: item => originalShape(item, {
    placements: rows => dictionaryOf(rows, row => originalShape(row, { authority: stringValue, value: nullableNumber })),
    slots: rows => dictionaryOf(rows, row => originalShape(row, { authority: stringValue, value: nullableString })),
    eliminations: rows => dictionaryOf(rows, row => originalShape(row, { authority: stringValue,
      value: entry => nullableNumber(entry) || stringValue(entry) })) }),
  acceptedFacts: item => originalShape(item, {
    placements: rows => dictionaryOf(rows, row => acceptedFactValue(row, numberValue)),
    eliminations: rows => dictionaryOf(rows, row => acceptedFactValue(row, numberValue)),
    roundStartBoards: rows => dictionaryOf(rows, row => acceptedFactValue(row, boardValue)) }),
  proof: settlementProofValue, registrations: item => dictionaryOf(item, originalValue) });
/** @param {unknown} value @returns {value is HistoricalScopedLedger} */
const scopedLedgerValue = value => originalShape(value, { scope: scopeValue, evaluations: originals, registrations: originalValue });
/** @param {unknown} value @returns {value is HistoricalOpeningRegistration[]} */
const openingRegistrationsValue = value => arrayOf(value, row => originalShape(row, { ...metadataFields,
  playerId: stringValue, gameRound: numberValue, requestId: stringValue,
  conclusion: item => originalShape(item, { opponentId: stringValue, ghost: booleanValue }) }));
const detailFields = { upgraded: booleanValue, fromTier: nullableNumber, toTier: nullableNumber, explicitEvent: booleanValue,
  windowClosed: booleanValue, cannotUpgrade: booleanValue, boardComplete: booleanValue, observedCount: numberValue,
  cannotPlay: booleanValue, used: numberValue, effectFromRound: numberValue, observedThroughRound: numberValue };
/** @param {unknown} value @returns {value is HistoricalExecutionEvidence[]} */
const executionEvidenceValue = value => arrayOf(value, row => originalShape(row, { ...metadataFields, playerId: stringValue,
  gameRound: numberValue, requestId: stringValue, requirement: stringValue, observedAt: stringValue,
  verdict: item => typeof item === 'string'
    && ['satisfied', 'violation', 'withdrawn', 'unknown', 'pending_evidence', 'conflict'].includes(item),
  details: item => originalShape(item, detailFields) }));
/** @param {unknown} value @returns {value is HistoricalExecutionPenalty[]} */
const executionPenaltiesValue = value => arrayOf(value, row => originalShape(row, { ...metadataFields, identity: stringValue,
  playerId: stringValue, gameRound: numberValue, requirement: stringValue, delta: numberValue, active: booleanValue,
  sourceRequestIds: strings, animalKey: stringValue, sourceAnimalKeys: strings,
  obligationBindings: originals, observationDigest: stringValue }));
/** @param {unknown} value @returns {value is HistoricalFormalClock} */
const formalClockValue = value => originalShape(value, { gameRound: numberValue, evidenceFactId: stringValue,
  version: numberValue, roomRound: numberValue,
  phase: item => typeof item === 'string' && ['hero_select', 'recruit', 'combat', 'complete'].includes(item) });
/** @param {unknown} value @returns {value is HistoricalObservationClockBinding} */
const clockBindingValue = value => originalShape(value, { roomRound: numberValue, gameUuid: stringValue,
  snapshotDigest: stringValue, refs: item => arrayOf(item, ref => originalShape(ref,
    { sourceId: stringValue, seq: numberValue, eventId: stringValue,
      intervalId: entry => entry === null || stringValue(entry) || numberValue(entry) },
    ['sourceId', 'seq', 'eventId', 'intervalId'])) }, ['roomRound', 'gameUuid']);
/** @type {AutomaticObservationGuards} */
const automaticGuards = { combatEvents: combatEventsValue, combatReports: combatClaimsValue, battleReports: battlesValue,
  damageReports: damageClaimsValue, achievementReports: achievementsValue, ingestSettlementLedger: settlementLedgerValue,
  ingestCombatLedger: scopedLedgerValue, ingestLionLedger: scopedLedgerValue, ingestHawkLedger: scopedLedgerValue,
  ingestCoinCapLedger: /** @returns {value is AutomaticObservationValues['ingestCoinCapLedger']} */ value =>
    originalShape(value, { scope: item => Array.isArray(item) && item.length === 4
      && stringValue(item[0]) && numberValue(item[1]) && nullableString(item[2]) && nullableString(item[3]),
      snapshotDigest: stringValue }),
  ingestOpeningRegistrations: openingRegistrationsValue,
  earlyGameEndObservations: /** @returns {value is AutomaticObservationValues['earlyGameEndObservations']} */ value =>
    originalShape(value, { scope: scopeValue, knownRound: numberValue }),
  formalExecutionEvidence: executionEvidenceValue, formalExecutionPenalties: executionPenaltiesValue,
  ingestRuleObservations: structuredOriginal,
  ingestSettlementReviews: /** @returns {value is AutomaticObservationValues['ingestSettlementReviews']} */ value => originals(value) };
/** @type {FormalObservationGuards} */
const formalGuards = { enabled: booleanValue, version: numberValue, roomRound: numberValue, gameUuid: nullableString,
  ingest: structuredOriginal, gameClock: formalClockValue, gameClockBinding: clockBindingValue, gameClockRevision: numberValue,
  gameNames: /** @returns {value is FormalObservationValues['gameNames']} */ value =>
    dictionaryOf(value, item => originalShape(item, { gameName: stringValue, evidenceFactId: stringValue })),
  leaderboards: structuredOriginal, actualBattles: structuredOriginal, battles: structuredOriginal,
  rosterStatus: structuredOriginal, coinCaps: structuredOriginal,
  gameOver: /** @returns {value is FormalObservationValues['gameOver']} */ value => booleanValue(value) || structuredOriginal(value),
  healthRounds: structuredOriginal, heroRounds: structuredOriginal, roundStartPlaces: structuredOriginal,
  reviewCount: numberValue, reviews: structuredOriginal, registrations: structuredOriginal,
  upgradeAssessments: structuredOriginal, executionPenalties: structuredOriginal,
  requirements: structuredOriginal, killObservedAt: structuredOriginal };

/** @template {keyof AutomaticObservationValues} Field @param {Field} field @param {unknown} value
 * @returns {ParsedLegacyObservationDocument} */
function parseAutomaticField(field, value) {
  if (value !== null && !automaticGuards[field](value)) return {
    diagnostics: [{ code: 'observation_legacy_value_unparsed', field }] };
  /** @type {NonNullable<ParsedLegacyObservationDocument['automatic']>} */
  const automatic = {};
  automatic[field] = value;
  return { automatic, diagnostics: [] };
}
/** @template {keyof FormalObservationValues} Field @param {Field} field @param {unknown} value
 * @returns {ParsedLegacyObservationDocument} */
function parseFormalField(field, value) {
  if (value !== null && !formalGuards[field](value)) return {
    diagnostics: [{ code: 'observation_legacy_value_unparsed', field }] };
  /** @type {NonNullable<ParsedLegacyObservationDocument['formal']>} */
  const formal = {};
  formal[field] = value;
  return { formal, diagnostics: [] };
}
/** Validate known embedded coordinates, retaining omitted historical coordinates as omitted.
 * @param {unknown} value @param {FactScope} scope */
function matchingCoordinates(value, scope) {
  if (value === null || value === undefined) return true;
  if (!objectValue(value)) return false;
  return ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => !Object.hasOwn(value, key) || value[key] === scope[key]);
}
/** @param {unknown} value @param {FactScope} scope */
function matchingEmbeddedScopes(value, scope) {
  if (Array.isArray(value)) return value.every(row => matchingEmbeddedScopes(row, scope));
  if (!objectValue(value)) return true;
  if (Object.hasOwn(value, 'scope')) {
    const rawScope = value.scope;
    const embedded = Array.isArray(rawScope) ? Object.fromEntries(
      ['roomId', 'roomRound', 'attemptId', 'gameUuid'].map((key, index) => [key, rawScope[index]])) : rawScope;
    // Rule windows also have a string `scope` (for example effect_window); it is not an evidence coordinate.
    if (typeof rawScope !== 'string' && !matchingCoordinates(embedded, scope)) return false;
  }
  return Object.entries(value).every(([key, entry]) => key === 'scope' || matchingEmbeddedScopes(entry, scope));
}

/** Narrow an explicitly scoped historical source; no old unscoped document fallback.
 * Only a verified selected seal permits an originally unbound game UUID to be used in the same attempt.
 * @param {ObservationDocument} document @param {FactScope} expectedScope
 * @param {{allowUnboundGame?: boolean}} [options] @returns {ParsedLegacyObservationDocument} */
export function parseLegacyObservationDocument(document, expectedScope, { allowUnboundGame = false } = {}) {
  const payload = document.payload;
  if (!objectValue(payload) || !Object.hasOwn(payload, 'value') || typeof payload.field !== 'string'
    || !scopeValue(payload.scope) || !(sameObservationScope(payload.scope, expectedScope)
      || allowUnboundGame && payload.scope.gameUuid === null && sameObservationAttempt(payload.scope, expectedScope))
    || !matchingEmbeddedScopes(payload.value, payload.scope)
    || document.kind === 'legacy_unique_formal' && (
      ['roomRound', 'gameUuid'].includes(payload.field) && payload.value !== null && payload.value !== payload.scope[payload.field]
      || ['gameClock', 'gameClockBinding'].includes(payload.field) && !matchingCoordinates(payload.value, payload.scope))) return {
    diagnostics: [{ code: 'observation_document_invalid' }] };
  if (document.kind === 'legacy_automatic') {
    const field = payload.field;
    if (Object.hasOwn(automaticGuards, field)) {
      for (const key of /** @type {(keyof AutomaticObservationValues)[]} */ (Object.keys(automaticGuards))) {
        if (field === key) return parseAutomaticField(key, payload.value);
      }
    }
  } else if (document.kind === 'legacy_unique_formal') {
    const field = payload.field;
    if (Object.hasOwn(formalGuards, field)) {
      for (const key of /** @type {(keyof FormalObservationValues)[]} */ (Object.keys(formalGuards))) {
        if (field === key) return parseFormalField(key, payload.value);
      }
    }
  }
  return { diagnostics: [{ code: 'observation_document_invalid' }] };
}
