/** Human inputs, judge state and automatic observations remain separate records. */
/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} FactRoom */
/** @typedef {import('../../room/records/fact-record-types.js').FactRecords} FactRecords */
/** @typedef {'combatEvents'|'combatClaims'|'battleClaims'|'damageClaims'|'achievementClaims'|'coverageClaims'|'settlementClaims'} FactCollection */
/** @typedef {{ id?:string,status?:string,withdrawn?:boolean,authority?:string,source?:string,
 * ingestCombat?:{authority?:string,state?:string,refs?:unknown[]},evidenceRefs?:unknown[],
 * resolvedAt?:string,resolvedBy?:{role?:string,id?:string,playerId?:string},judgeNote?:string,
 * invalidatedAt?:string,invalidatedReason?:string,reviewedAt?:string,manualHistory?:unknown[],manualRevisionHistory?:unknown[] }} FactReview */
/** @template T @typedef {{claim:T,review:FactReview|null,observation:null}|{claim:null,review:null,observation:T & FactReview}} FactRecord */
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
 * @returns {FactRecord<FactRecords[K][number]>[]} */
export function factRecordRows(room, collection) {
  const claims = factRecords(room)?.[collection] ?? [];
  const residual = /** @type {FactReview[]} */ (room.current?.[residualFields[collection]] ?? []);
  const ids = new Set(claims.map(claim => claim.id));
  return [...claims.map(claim => ({ claim, review: residual.find(row => row.id === claim.id) ?? null, observation: null })),
    ...residual.filter(row => !ids.has(row.id) && isAutomaticFactRecord(row))
      // Explicit O provenance is this input boundary; orphan J rows never enter it.
      .map(row => ({ claim: null, review: null, observation: /** @type {FactRecords[K][number] & FactReview} */ (row) }))];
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
export function factReview(record) { const source = record?.record ?? record;
  return source?.review ?? source?.observation ?? null; }
export function factReviewState(record) { return factReview(record)?.status; }
export function factWithdrawn(record) { return factReview(record)?.withdrawn === true; }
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
