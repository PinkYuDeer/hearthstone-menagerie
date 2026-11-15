/** Pending ingest review queues as public-safe blockers. Replaces the three
 * tournament reads without importing old ingest rule modules.
 * Source: beta-new-engine-20261107 stage 08 cutover
 * (settlementEvidenceBlockers / combatEvidenceBlockers / lionEvidenceBlockers). */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';

const clone = value => value === undefined ? undefined : structuredClone(value);
const pick = (row, fields) => Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, clone(row[key])]));
const settlementFields = ['id', 'requirement', 'playerId', 'requestId', 'hitIndex', 'gameRound', 'status',
  'reason', 'digest', 'canUseCurrent', 'canKeep', 'currentValue'];
const lionFields = [...['id', 'canUseCurrent', 'canKeep'], 'requestId', 'playerId', 'gameRound', 'state',
  'reason', 'currentTargetId', 'previousTargetId', 'evidenceDigest', 'authority'];
const combatReview = item => item?.version === 1 && item?.kind === 'combat_evidence';

/** Settlement, combat and lion review queues split so callers can classify. */
export function pendingReviewBlockers(room) {
  const current = room?.current ?? {};
  const resolvedSettlement = new Set((decisionRecords(room ?? {})?.observationReviews?.ingestSettlementReviews ?? [])
    .filter(review => review.status === 'resolved').map(review => review.id));
  const settlement = (current.ingestSettlementReviews ?? [])
    .filter(item => item.status === 'pending' && !resolvedSettlement.has(item.id) && item.requirement !== 'panda_order')
    .map(item => pick(item, settlementFields));
  const combat = (current.ingestCombatReviews ?? [])
    .filter(item => combatReview(item) && item.status === 'pending').map(clone);
  const lion = (current.ingestLionReviews ?? [])
    .filter(item => item.status === 'pending').map(item => pick(item, lionFields));
  const battle = (current.ingestBattleReviews ?? []).filter(item => item.status === 'pending').map(clone);
  const rule = (current.ingestRuleReviews ?? []).filter(item => item.status === 'pending').map(clone);
  return immutable({ settlement, combat, lion, battle, rule,
    total: settlement.length + combat.length + lion.length + battle.length + rule.length });
}
