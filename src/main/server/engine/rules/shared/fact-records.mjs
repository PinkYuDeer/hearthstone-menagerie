/** Human inputs, judge state and automatic observations remain separate records. */
/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} FactRoom */
/** @typedef {import('../../room/records/fact-record-types.js').FactRecords} FactRecords */
/** @typedef {import('../../room/records/decision-record-types.js').ReportReviews} ReportReviews */
/** @typedef {import('../../room/records/decision-record-types.js').ReportReview} FactReview */
/** @typedef {'combatEvents'|'combatClaims'|'battleClaims'|'damageClaims'|'achievementClaims'|'coverageClaims'|'settlementClaims'} FactCollection */
/** @typedef {{ id?:string,status?:string,withdrawn?:boolean,authority?:string,source?:string,
 * ingestCombat?:{authority?:string,state?:string,refs?:unknown[]},evidenceRefs?:unknown[],
 * resolvedAt?:string,reviewedAt?:string,manualHistory?:unknown[],manualRevisionHistory?:unknown[] }} FactObservation */
/** @template T @template [J=FactReview]
 * @typedef {{claim:T|null,review:J|null,observation:(T & FactObservation)|null}} FactRecord */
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
/** @template {FactCollection} K @param {FactRoom} room @param {K} collection
 * @returns {FactRecord<FactRecords[K][number],NonNullable<ReportReviews[K]>[number]>[]} */
export function factRecordRows(room, collection) {
  const claims = factRecords(room)?.[collection] ?? [];
  const reviews = room.current?.records?.decisions?.reportReviews?.[collection] ?? [];
  // Coverage and settlement claims have no current automatic observation collection.
  const source = collection === 'combatEvents' ? room.current?.combatEvents
    : collection === 'combatClaims' ? room.current?.combatReports
      : collection === 'battleClaims' ? room.current?.battleReports
        : collection === 'damageClaims' ? room.current?.damageReports
          : collection === 'achievementClaims' ? room.current?.achievementReports : [];
  const observations = (source ?? []).filter(isAutomaticFactRecord);
  const ids = new Set(claims.map(claim => claim.id));
  return [...claims.map(claim => ({ claim, review: reviews.find(row => row.id === claim.id) ?? null,
    observation: observations.find(row => row.id === claim.id) ?? null })),
  ...observations.filter(row => !ids.has(row.id)).map(observation => ({ claim: null,
    review: reviews.find(row => row.id === observation.id) ?? null, observation }))];
}
/** @template {FactCollection} K @param {FactRoom} room @param {K} collection @param {string} id */
export function factRecordFor(room, collection, id) {
  return factRecordRows(room, collection).find(record => factInput(record).id === id) ?? null;
}
/** Physical projections may carry their originating record without copying its judge fields.
 * @template T @param {FactRecord<T>|{record:FactRecord<unknown>,value:T}} record @returns {T} */
export function factInput(record) { if (record && 'record' in record && record.record) return record.value;
  if (!record || !('claim' in record) || !('observation' in record)
    || !Object.hasOwn(record, 'claim') || !Object.hasOwn(record, 'observation'))
    throw new TypeError('Expected an explicit fact record');
  return /** @type {T} */ (record.claim ?? record.observation); }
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
  const automatic = room.current?.ingestSettlementLedger?.automaticPlacements ?? [];
  const manual = facts?.physicalPlacements ?? [];
  return Array.from({ length: Math.max(manual.length, automatic.length) }, (_, index) => {
    if (Object.hasOwn(ownership?.slots ?? {}, index + 1)) return manual[index] ?? null;
    if (manual[index] != null) return manual[index];
    const id = automatic[index];
    return Object.hasOwn(ownership?.placements ?? {}, id) ? null : id ?? null;
  });
}
export function eliminationValues(room) {
  const facts = factRecords(room), manual = facts?.eliminationRounds ?? {};
  const automatic = room.current?.ingestSettlementLedger?.automaticEliminationRounds ?? {};
  return Object.fromEntries([...new Set([...Object.keys(automatic), ...Object.keys(manual),
    ...Object.keys(facts?.settlementOwnership?.eliminations ?? {})])].map(id => [id,
    Object.hasOwn(facts?.settlementOwnership?.eliminations ?? {}, id) ? manual[id] ?? null
      : Object.hasOwn(manual, id) ? manual[id] : automatic[id]]));
}

/** Wrap a known non-F observation explicitly at its own source boundary. Never used for claim collections. */
export function observedFact(observation) { return { claim: null, review: null, observation }; }
