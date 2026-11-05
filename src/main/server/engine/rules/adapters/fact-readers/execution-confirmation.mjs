/** A completed execution is a real judge receipt, not a predicted rule outcome. */
import { known, unknown, conflict, selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const executionConfirmationKeys = room => (room.current?.skills ?? []).flatMap(request =>
  (request.collaboration?.completions ?? []).map(receipt => ({ requestId: request.id, playerId: receipt.playerId })));

export function executionConfirmation(room, key) {
  if (key?.requestId == null || key.playerId == null) return unknown('execution_identity_missing', 'human');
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
