/** Temporary qualification bridge for saved human postgame attestations.
 * Stage 5 removes the old request producer; this adapter never creates receipts. */
import { currentPostgameCheck } from '#server/engine/postgame-coverage-state.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

export function readObligationReviews(room, provenance) {
  const decisions = [];
  for (const check of room.current?.postgameCombatChecks ?? []) {
    const human = check.ingestCombat ? check.ingestCombat.authority === 'human' : check.submittedBy?.role !== 'system';
    if (!human || !['pending', 'approved'].includes(check.status) || !currentPostgameCheck(room, check)) continue;
    const sources = provenance.filter(row => row.useId === check.skillRequestId && !row.relationState);
    if (sources.length !== 1) continue;
    decisions.push({ useId: check.skillRequestId, instanceId: sources[0].instanceId,
      kind: 'postgameReview', current: true, status: check.status, authority: 'human',
      checkId: check.id, noTrigger: check.noTrigger, fingerprint: check.fingerprint });
  }
  return immutable(decisions);
}
