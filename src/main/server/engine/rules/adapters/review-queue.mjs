/** Pending ingest review queues as public-safe blockers. Replaces the three
 * tournament reads without importing old ingest rule modules.
 * Source: beta-completion 02-engine-switch step 1 missing interface
 * (settlementEvidenceBlockers / combatEvidenceBlockers / lionEvidenceBlockers). */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const clone = value => value === undefined ? undefined : structuredClone(value);
const pick = (row, fields) => Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, clone(row[key])]));
const settlementFields = ['id', 'requirement', 'playerId', 'requestId', 'hitIndex', 'gameRound', 'status',
  'reason', 'digest', 'canUseCurrent', 'canKeep', 'currentValue'];
const lionFields = [...['id', 'canUseCurrent', 'canKeep'], 'requestId', 'playerId', 'gameRound', 'state',
  'reason', 'currentTargetId', 'previousTargetId', 'evidenceDigest', 'authority'];
const combatReview = item => item?.version === 1 && item?.kind === 'combat_evidence';
const combatScope = item => ({ version: 1, kind: 'combat_scope', requestId: item.requestId, playerId: item.playerId,
  animalKey: item.animalKey, metric: item.metric, status: 'pending', state: item.verdict?.state,
  reason: item.verdict?.reason, evidenceDigest: item.evidenceDigest });

/** Settlement, combat and lion review queues split so callers can classify. */
export function pendingReviewBlockers(room) {
  const current = room?.current ?? {};
  const settlement = (current.ingestSettlementReviews ?? [])
    .filter(item => item.status === 'pending' && item.requirement !== 'panda_order')
    .map(item => pick(item, settlementFields));
  const combat = [...(current.ingestCombatReviews ?? [])
    .filter(item => combatReview(item) && item.status === 'pending').map(clone),
  ...(current.ingestCombatLedger?.evaluations ?? [])
    .filter(item => ['pending_evidence', 'conflict'].includes(item.verdict?.state)).map(combatScope)];
  const lion = (current.ingestLionReviews ?? [])
    .filter(item => item.status === 'pending').map(item => pick(item, lionFields));
  const battle = (current.ingestBattleReviews ?? []).filter(item => item.status === 'pending').map(clone);
  const rule = (current.ingestRuleReviews ?? []).filter(item => item.status === 'pending').map(clone);
  return immutable({ settlement, combat, lion, battle, rule,
    total: settlement.length + combat.length + lion.length + battle.length + rule.length });
}
