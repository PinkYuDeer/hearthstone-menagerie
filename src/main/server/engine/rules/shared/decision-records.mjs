/** Direct access to J leaves; typed O measurements retain separate provenance. */
import { sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
export const decisionRecords = room => room.current?.records?.decisions ?? null;

export function executionEvidenceRows(room) {
  return [...(decisionRecords(room)?.observationReviews?.formalExecutionEvidence ?? [])
    .map(decision => ({ claim: null, review: null, decision, source: null })),
  ...sourcesOf(room, 'execution-assessment').map(source => ({ claim: null, review: null, source }))];
}
