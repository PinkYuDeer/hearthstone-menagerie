/** Empty human inputs for a new game, never a reader for a previous shape. */
/** @returns {import('./fact-record-types.js').FactRecords} */
export function createFactRecords() {
  return { physicalPlacements: Array(8).fill(null), eliminationRounds: {},
    settlementOwnership: { scope: null, placements: {}, slots: {}, eliminations: {} },
    combatEvents: [], combatClaims: [], battleClaims: [], damageClaims: [], achievementClaims: [],
    coverageClaims: [], entries: [], settlementClaims: [], abilityInputs: [], abilityArmorInputs: [] };
}

/** Append the current value without losing its manual schema's key/value relation.
 * @template {import('./fact-record-types.js').FactKind} K
 * @param {import('./fact-record-types.js').FactEntryOf<K>} record
 * @param {Omit<import('./fact-record-types.js').FactHistory<K>, 'key'|'value'|'version'|'status'>} audit
 */
export function appendFactHistory(record, audit) {
  // Both coordinates come from this same K; TypeScript cannot preserve the indexed relation through object spread.
  record.history.push(/** @type {import('./fact-record-types.js').FactHistory<K>} */ ({
    ...audit, version: record.version, key: structuredClone(record.key),
    value: structuredClone(record.value), status: record.status }));
}
