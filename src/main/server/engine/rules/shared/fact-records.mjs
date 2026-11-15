/** Human inputs, judge state and automatic observations remain separate records. */
import { observationScope, automaticObservationField } from './observation-inputs.mjs';
/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} FactRoom */
/** @typedef {import('../../room/records/fact-record-types.js').FactRecords} FactRecords */
/** @typedef {import('../../room/records/decision-record-types.js').ReportReviews} ReportReviews */
/** @typedef {import('../../room/records/decision-record-types.js').ReportReview} FactReview */
/** @typedef {'combatEvents'|'combatClaims'|'battleClaims'|'damageClaims'|'achievementClaims'|'coverageClaims'|'settlementClaims'} FactCollection */
/** @typedef {{ id?:string,status?:string,withdrawn?:boolean,authority?:string,source?:string,
 * ingestCombat?:{authority?:string,state?:string,refs?:unknown[]},evidenceRefs?:unknown[],
 * resolvedAt?:string,reviewedAt?:string,manualHistory?:unknown[],manualRevisionHistory?:unknown[] }} FactObservation */
/** @template T @template [J=FactReview] @template [O=T & FactObservation]
 * @typedef {{claim:T|null,review:J|null,observation:O|null}} FactRecord */
/** @typedef {import('../../room/records/observation-input-types.js').AutomaticObservationValues} AutomaticValues */
/** @typedef {{combatEvents:NonNullable<AutomaticValues['combatEvents']>,
 * combatClaims:NonNullable<AutomaticValues['combatReports']>,battleClaims:NonNullable<AutomaticValues['battleReports']>,
 * damageClaims:NonNullable<AutomaticValues['damageReports']>,achievementClaims:NonNullable<AutomaticValues['achievementReports']>,
 * coverageClaims:never[],settlementClaims:never[]}} AutomaticCollections */
const residualFields = /** @type {const} */ ({ combatEvents: 'combatEvents', combatClaims: 'combatReports', battleClaims: 'battleReports',
  damageClaims: 'damageReports', achievementClaims: 'achievementReports', coverageClaims: 'postgameCombatChecks',
  settlementClaims: 'settlementFacts' });
/** @param {FactRoom} room @returns {FactRecords|null} */
export function factRecords(room) { return room.current?.records?.facts ?? null; }
/** Explicit provenance only; an orphan judge row cannot supply original input. */
export function isAutomaticFactRecord(row) {
  return row?.authority === 'ingest_auto' || row?.ingestCombat?.authority === 'ingest_auto'
    || row?.source === 'companion' || row?.source === 'ingest_auto';
}
/** @param {FactRoom} room @returns {AutomaticCollections} */
function automaticCollections(room) {
  const scope = observationScope(room);
  return { combatEvents: automaticObservationField(room, scope, 'combatEvents').value ?? [],
    combatClaims: automaticObservationField(room, scope, 'combatReports').value ?? [],
    battleClaims: automaticObservationField(room, scope, 'battleReports').value ?? [],
    damageClaims: automaticObservationField(room, scope, 'damageReports').value ?? [],
    achievementClaims: automaticObservationField(room, scope, 'achievementReports').value ?? [],
    coverageClaims: [], settlementClaims: [] };
}
/** @template {FactCollection} K @param {FactRoom} room @param {K} collection
 * @returns {FactRecord<FactRecords[K][number],NonNullable<ReportReviews[K]>[number],AutomaticCollections[K][number]>[]} */
export function factRecordRows(room, collection) {
  const claims = factRecords(room)?.[collection] ?? [];
  const reviews = room.current?.records?.decisions?.reportReviews?.[collection] ?? [];
  // Coverage and settlement claims have no current automatic observation collection.
  const source = /** @type {AutomaticCollections[K][number][]} */ (automaticCollections(room)[collection]);
  const observations = source.filter(isAutomaticFactRecord);
  const ids = new Set(claims.map(claim => claim.id));
  return [...claims.map(claim => ({ claim, review: reviews.find(row => row.id === claim.id) ?? null,
    observation: observations.find(row => row.id === claim.id) ?? null })),
  ...observations.filter(row => !ids.has(row.id) && (collection !== 'combatEvents'
    || reviews.find(review => review.id === row.id)?.status !== 'withdrawn')).map(observation => ({ claim: null,
    review: reviews.find(row => row.id === observation.id) ?? null, observation }))];
}
/** @template {FactCollection} K @param {FactRoom} room @param {K} collection @param {string} id */
export function factRecordFor(room, collection, id) {
  return factRecordRows(room, collection).find(record => factInput(record).id === id) ?? null;
}
/** Physical projections may carry their originating record without copying its judge fields.
 * @template T @overload @param {{record:FactRecord<unknown>,value:T}} record @returns {T} */
/** @template T @template J @template O @overload @param {FactRecord<T,J,O>} record @returns {T|O} */
/** @param {FactRecord<unknown,unknown,unknown>|{record:FactRecord<unknown>,value:unknown}} record @returns {unknown} */
export function factInput(record) { if (record && 'record' in record && record.record) return record.value;
  if (!record || !('claim' in record) || !('observation' in record)
    || !Object.hasOwn(record, 'claim') || !Object.hasOwn(record, 'observation'))
    throw new TypeError('Expected an explicit fact record');
  return record.claim ?? record.observation; }
export function factReview(record) { return (record?.record ?? record)?.review ?? null; }
export function factObservation(record) { return (record?.record ?? record)?.observation ?? null; }
export function factReviewState(record) { return factReview(record)?.status ?? factObservation(record)?.status; }
export function factWithdrawn(record) { const review = factReview(record);
  return review?.status != null ? review.status === 'withdrawn' : factObservation(record)?.withdrawn === true; }
/** @returns {FactCollection|null} */
export function factCollectionFor(field) {
  return (/** @type {FactCollection[]} */ (Object.keys(residualFields))).find(key => residualFields[key] === field) ?? null;
}

/** Semantic physical coordinates select human inputs before automatic observations. */
export function placementValues(room) {
  const facts = factRecords(room), ownership = facts?.settlementOwnership;
  const automatic = automaticObservationField(room, observationScope(room), 'ingestSettlementLedger').value?.automaticPlacements ?? [];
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
  const automatic = automaticObservationField(room, observationScope(room),
    'ingestSettlementLedger').value?.automaticEliminationRounds ?? {};
  return Object.fromEntries([...new Set([...Object.keys(automatic), ...Object.keys(manual),
    ...Object.keys(facts?.settlementOwnership?.eliminations ?? {})])].map(id => [id,
    Object.hasOwn(facts?.settlementOwnership?.eliminations ?? {}, id) ? manual[id] ?? null
      : Object.hasOwn(manual, id) ? manual[id] : automatic[id]]));
}

/** Wrap a known non-F observation explicitly at its own source boundary. Never used for claim collections. */
export function observedFact(observation) { return { claim: null, review: null, observation }; }
