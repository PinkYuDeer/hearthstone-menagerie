/** Human claims, current judge reviews and typed source measurements stay separate. */
import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { automaticCoinCapReports } from '#server/engine/rules/automatic-coin-cap.mjs';
import { isDeepStrictEqual } from 'node:util';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

export const factRecords = room => room.current?.records?.facts ?? null;
const collectionKinds = { combatEvents: 'combat-event', combatClaims: 'combat-claim', battleClaims: 'battle-report',
  damageClaims: 'damage-report', achievementClaims: 'coin-cap' };
const collectionFields = { combatEvents: 'combatEvents', combatClaims: 'combatReports', battleClaims: 'battleReports',
  damageClaims: 'damageReports', achievementClaims: 'achievementReports', coverageClaims: 'postgameCombatChecks',
  settlementClaims: 'settlementFacts' };

/** F is the original human carrier. Matching O only adds independently recorded proof/state. */
export function factRecordRows(room, collection) {
  const claims = factRecords(room)?.[collection] ?? [];
  const reviews = room.current?.records?.decisions?.reportReviews?.[collection] ?? [];
  const originalInputs = collectionKinds[collection] ? sourcesOf(room, collectionKinds[collection]) : [];
  // One current report per real identity; repeated admissions retain the latest original source reference.
  const inputs = collection === 'achievementClaims'
    ? [...new Map(originalInputs.map(input => [input.reference.key.id, input])).values()] : originalInputs;
  const projections = collection === 'achievementClaims' ? automaticCoinCapReports(room) : [];
  const projectionFor = id => {
    const projection = projections.find(report => report.id === id);
    return projection ? { projection } : {};
  };
  const ids = new Set(claims.map(claim => claim.id));
  const reviewFor = id => reviews.find(review => review.id === id) ?? null;
  return [...claims.map(claim => ({ claim, review: reviewFor(claim.id),
    source: inputs.find(input => input.reference.key.id === claim.id) ?? null, ...projectionFor(claim.id) })),
  ...inputs.filter(input => !ids.has(input.reference.key.id)
    && (collection !== 'combatEvents' || reviewFor(input.reference.key.id)?.status !== 'withdrawn'))
    .map(source => ({ claim: null, review: reviewFor(source.reference.key.id), source,
       ...projectionFor(source.reference.key.id) }))];
}
export function factRecordFor(room, collection, id) {
  return factRecordRows(room, collection).find(record => factId(record) === id) ?? null;
}
const carrier = record => record?.record ?? record;
/** Measurements only. O binding, coordinates, state and reference are deliberately not merged here. */
export function factInput(record) {
  if (record && 'record' in record && record.record) return record.value;
  if (!record || !Object.hasOwn(record, 'claim')) throw new TypeError('Expected an explicit fact record');
  return record.claim ?? record.projection ?? record.decision ?? record.source?.data ?? record.observation;
}
export const factSource = record => carrier(record)?.source ?? null;
export const factReview = record => carrier(record)?.review ?? null;
export const factProjection = record => carrier(record)?.projection ?? null;
/** Metadata of an actual report projection is independent of its original source event. */
export const factReportMetadata = record => factClaim(record) ?? factProjection(record) ?? factSource(record)?.metadata ?? {};
export const factObservation = factSource;
export const factClaim = record => carrier(record)?.claim ?? null;
export const factId = record => record?.record && Object.hasOwn(record.value, 'id') ? record.value.id
  : factClaim(record)?.id ?? factSource(record)?.reference.key.id ?? factInput(record)?.id;
export const factPlayerId = record => record?.record && Object.hasOwn(record.value, 'playerId') ? record.value.playerId : factClaim(record) ? factClaim(record).playerId
  : factSource(record) ? factSource(record).binding.playerId : factInput(record)?.playerId;
export const factGameRound = record => record?.record && record.value && Object.hasOwn(record.value, 'gameRound')
  ? record.value.gameRound : factClaim(record) ? factClaim(record).gameRound
    : factSource(record) ? factSource(record).coordinates.gameRound : factInput(record)?.gameRound;
export const factRequestId = record => record?.record && Object.hasOwn(record.value, 'requestId') ? record.value.requestId : factClaim(record) ? factClaim(record).skillRequestId
  : factSource(record) ? factSource(record).binding.requestId : factInput(record)?.skillRequestId ?? factInput(record)?.requestId;
export const factReviewState = record => factReview(record)?.status ?? factProjection(record)?.status ?? factSource(record)?.sourceState.status
  ?? (factSource(record) ? null : factInput(record)?.status);
/** A judge status can supersede source status, never source withdrawal. */
export const factWithdrawn = record => factReview(record)?.status === 'withdrawn'
  || factSource(record)?.sourceState.withdrawal === 'withdrawn'
  || !factSource(record) && (factInput(record)?.withdrawn === true
    || carrier(record)?.decision?.verdict === 'withdrawn');
export function factReportedDispute(record) {
  const dispute = factSource(record)?.sourceState.reportedDispute;
  return dispute === 'always' || dispute === 'without-status' && factReviewState(record) == null;
}
export function factCollectionFor(field) {
  return Object.keys(collectionFields).find(key => collectionFields[key] === field) ?? null;
}

/** Physical ownership is selected without rebuilding the historical settlement ledger. */
export function placementValues(room) {
  const facts = factRecords(room), ownership = facts?.settlementOwnership;
  const automatic = sourcesOf(room, 'physical-positions')[0]?.data.placements ?? [];
  const manual = facts?.physicalPlacements ?? [];
  return Array.from({ length: Math.max(manual.length, automatic.length) }, (_, index) => {
    if (Object.hasOwn(ownership?.slots ?? {}, index + 1)) return manual[index] ?? null;
    if (manual[index] != null) return manual[index];
    const id = automatic[index];
    return id == null || Object.hasOwn(ownership?.placements ?? {}, id) ? null : id;
  });
}
export function eliminationValues(room) {
  const facts = factRecords(room), manual = facts?.eliminationRounds ?? {};
  const automatic = sourcesOf(room, 'physical-deaths')[0]?.data.eliminationRounds ?? {};
  return Object.fromEntries([...new Set([...Object.keys(automatic), ...Object.keys(manual),
    ...Object.keys(facts?.settlementOwnership?.eliminations ?? {})])].map(id => [id,
    Object.hasOwn(facts?.settlementOwnership?.eliminations ?? {}, id) ? manual[id] ?? null
      : Object.hasOwn(manual, id) ? manual[id] : automatic[id]]));
}
/** Explicit pure rule projection; never a source adapter. */
export const observedFact = observation => ({ claim: null, review: null, observation });

const arrayIndex = value => Number.isSafeInteger(value) && value >= 0;
function signaturePath(facts, path) {
  if (!Array.isArray(path)) return false;
  const [collection, index, field, nested, leaf] = path;
  if (path.length === 2 && collection === 'eliminationRounds') return typeof index === 'string';
  if (path.length === 4 && collection === 'settlementOwnership' && index === 'eliminations')
    return typeof field === 'string' && nested === 'value';
  if (!arrayIndex(index)) return false;
  if (path.length === 3) {
    if (['combatEvents', 'combatClaims', 'battleClaims'].includes(collection) && field === 'gameRound') return true;
    if (collection === 'combatEvents' && field === 'triggerEvidence') return true;
    if (['combatClaims', 'battleClaims', 'damageClaims', 'coverageClaims'].includes(collection)
      && ['requestId', 'skillRequestId'].includes(field)) return true;
    if (collection === 'coverageClaims' && ['fromRound', 'throughRound'].includes(field)) return true;
    return collection === 'settlementClaims' && field === 'roundNumber';
  }
  if (path.length === 5 && collection === 'damageClaims' && field === 'entries'
    && arrayIndex(nested) && leaf === 'gameRound') return true;
  if (path.length !== 4) return false;
  if (collection === 'settlementClaims' && field === 'fact' && nested === 'gameRound') return true;
  if (collection === 'entries') return field === 'key' && ['gameRound', 'fromRound', 'throughRound'].includes(nested)
    || field === 'value' && nested === 'gameRound';
  if (collection !== 'abilityInputs') return false;
  const input = facts.abilityInputs?.[index];
  if (typeof input?.animalKey !== 'string') return false;
  let definition;
  try { definition = animalDefinitionFor(input.animalKey); }
  catch (error) { if (error instanceof RangeError) return false; throw error; }
  return definition?.records?.signaturePath?.(input, path.slice(2)) === true;
}
const signatureParent = (facts, path) => {
  let parent = facts;
  for (const key of path.slice(0, -1)) {
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, key)) return null;
    parent = parent[key];
  }
  return parent && typeof parent === 'object' ? parent : null;
};
/** Hash-only original F material, never a rule input or legacy-source reconstruction.
 * Restore a finite conversion patch only while the current leaf still exactly equals its normalized value.
 * The independent clone prevents signature readers from changing F, O, or saved audit values. */
export function factSignatureMaterial(room) {
  const facts = factRecords(room);
  if (!facts) return null;
  const material = structuredClone(facts);
  delete material.signatureOriginals;
  for (const patch of facts.signatureOriginals ?? []) {
    if (!signaturePath(facts, patch.path)) continue;
    const current = signatureParent(facts, patch.path), target = signatureParent(material, patch.path),
      key = patch.path.at(-1);
    if (!current || !target || Object.hasOwn(current, key) !== patch.normalized.present
      || patch.normalized.present && !isDeepStrictEqual(current[key], patch.normalized.value)) continue;
    if (patch.original.present) Object.defineProperty(target, key,
      { value: structuredClone(patch.original.value), enumerable: true, configurable: true, writable: true });
    else delete target[key];
  }
  return material;
}
