/** Empty observation references for a new game; never fills a historical record. */
/** @returns {import('./observation-record-types.js').InitializedObservationRecords} */
export function createObservationRecords() {
  return { scope: null, sources: [], admissions: [], watermarks: {}, attempt: null };
}
