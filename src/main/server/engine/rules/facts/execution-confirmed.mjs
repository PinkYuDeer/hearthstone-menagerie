import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const executionConfirmationKeys = room => (room.current?.skills ?? []).flatMap(request =>
  (request.collaboration?.completions ?? []).map(receipt => ({ requestId: request.id, playerId: receipt.playerId })));

function executionConfirmation(room, key) {
  if (key?.requestId == null || key.playerId == null) return unknown('execution_identity_missing', 'human');
  if (key.obligationKey != null) {
    const obligation = room.current?.obligations?.[key.obligationKey];
    if (!obligation || !['open', 'completed'].includes(obligation.state) || obligation.kind !== 'confirmExecution'
      || obligation.useId !== key.requestId || obligation.digest !== key.obligationDigest
      || !obligation.audience.includes(key.playerId)) return unknown('execution_obligation_mismatch', 'human');
    const receipts = (obligation.receipts ?? []).filter(receipt => receipt.key === obligation.key
      && receipt.digest === obligation.digest && receipt.generation === obligation.generation
      && receipt.kind === 'confirmExecution' && receipt.actorRole === 'judge' && receipt.at);
    return receipts.length ? known({ confirmed: true }, 'human', { refs: receipts.map(receipt => ({
      kind: 'execution.confirmed', requestId: key.requestId, playerId: key.playerId,
      obligationKey: obligation.key, digest: obligation.digest, receiptId: receipt.id })) })
      : unknown('judge_execution_receipt_missing', 'human');
  }
  const requests = (room.current?.skills ?? []).filter(request => selected({ requestId: request.id }, { requestId: key.requestId }));
  const receipts = [];
  for (const request of requests) {
    if (request.status !== 'approved' || request.withdrawn || request.withdrawnAt || request.withdrawnWithRequestId) continue;
    if (request.executionStatus === 'conflict') return conflict('execution_confirmation_conflict', 'human');
    const collaboration = request.collaboration;
    if (!collaboration?.playerIds?.includes(key.playerId)) continue;
    for (const receipt of collaboration.completions ?? []) if (receipt.playerId === key.playerId
      && receipt.completedAt && receipt.completedBy?.role === 'judge' && !receipt.automatic
      && !['notification_acknowledged', 'own_declaration', 'judge_notification_confirmation'].includes(receipt.reason))
      receipts.push({ kind: 'execution.confirmed', requestId: request.id, playerId: receipt.playerId,
        completedAt: receipt.completedAt });
  }
  return receipts.length ? known({ confirmed: true }, 'human', { refs: receipts })
    : unknown('judge_execution_receipt_missing', 'human');
}

/** Source: complete_skill_collaboration judge receipt, architecture §7, 2026-11-05. */

export default defineFact({
  receipt: { form: { reportType: 'complete_skill_collaboration', fields: ['collaborationKey', 'obligationDigest'] } },
  kind: 'execution.confirmed', scope: 'turnPlayer', shape: { confirmed: 'boolean' },
  boundary: 'effectWindow', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'execution-confirmation', authority: 'judge' } },
  read: executionConfirmation, keys: executionConfirmationKeys, sourceModule: import.meta.url,
});
