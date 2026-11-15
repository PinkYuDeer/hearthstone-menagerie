/** Direct access to J leaves; missing historical records remain absent. */
/** @param {{current?:{records?:{decisions?:import('../../room/records/decision-record-types.js').DecisionRecords}}}} room
 * @returns {import('../../room/records/decision-record-types.js').DecisionRecords|null} */
export const decisionRecords = room => room.current?.records?.decisions ?? null;

/** Explicit judge rulings and companion observations retain their own recorded provenance. */
export function executionEvidenceRows(room) {
  return [...(decisionRecords(room)?.observationReviews?.formalExecutionEvidence ?? []),
    ...(room.current?.formalExecutionEvidence ?? []).filter(row => row.source === 'companion'
      || row.source === 'ingest_auto' || row.authority === 'ingest_auto')];
}
