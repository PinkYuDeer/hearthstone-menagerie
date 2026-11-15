/** Canonical execution evidence. An instruction's derived state, notification,
 * old collaboration or unbound receipt never proves a physical execution. */
import { known, unknown, roomScope, sameScope, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const encoded = value => canonicalText(value);
const text = value => typeof value === 'string' && value.length > 0;
const same = (left, right) => encoded(left) === encoded(right);
const uniqueAudience = ids => Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length;
export function finiteExecution(row) {
  const range = row.content?.executionRange;
  return !range || range.state === 'known' && Number.isSafeInteger(range.fromRound) && range.fromRound >= 1
    && Number.isSafeInteger(range.throughRound) && range.throughRound >= range.fromRound && range.throughRound <= 100;
}
export function currentExecution(row) {
  if (!row || !['open', 'completed'].includes(row.state) || row.kind !== 'confirmExecution'
      || !text(row.useId ?? row.instanceId) || !text(row.instanceId) || !Number.isSafeInteger(row.generation)
      || row.generation < 1 || !uniqueAudience(row.audience) || !finiteExecution(row)) return false;
  try {
    const definition = defineObligation(row);
    return definition.key === row.key && definition.digest === row.digest;
  } catch { return false; }
}
function bound(room, row, evidence) {
  return currentExecution(row) && evidence?.key === row.key && evidence.digest === row.digest
    && evidence.generation === row.generation && evidence.useId === row.useId && evidence.instanceId === row.instanceId
    && sameScope(evidence.scope, roomScope(room)) && same(evidence.audience, row.audience)
    && (row.content.executionRange ? same(evidence.executionRange, row.content.executionRange) : evidence.executionRange == null);
}
const judge = (room, id) => text(id) && (room.judges ?? []).some(row => row.id === id);
export function executionEventMatches(room, row, event) {
  return bound(room, row, event) && event.state === 'active' && event.kind === 'executionConfirmation'
    && event.source === 'complete_skill_collaboration' && text(event.id) && text(event.at)
    && event.actor?.role === 'judge' && judge(room, event.actor.id) && uniqueAudience(event.playerIds)
    && event.playerIds.every(id => row.audience.includes(id));
}
export function executionReceiptMatches(room, row, receipt) {
  return bound(room, row, receipt) && text(receipt.id) && text(receipt.at) && receipt.kind === 'confirmExecution'
    && receipt.actorRole === 'judge' && judge(room, receipt.actorId);
}
function executionRows(room) {
  return Object.values(room.current?.obligations ?? {}).filter(currentExecution);
}
export function executionConfirmationKeys(room) {
  return executionRows(room).flatMap(row => row.audience.map(playerId => ({ requestId: row.useId ?? row.instanceId,
    playerId, obligationKey: row.key, obligationDigest: row.digest, obligationGeneration: row.generation, instanceId: row.instanceId })));
}
export function executionConfirmation(room, key = {}, obligations = room.current?.obligations ?? {}) {
  if (key.requestId == null || key.playerId == null || !text(key.obligationKey) || !text(key.obligationDigest))
    return unknown('execution_identity_missing', 'human');
  const row = obligations[key.obligationKey];
  if (!currentExecution(row) || (row.useId ?? row.instanceId) !== key.requestId || row.digest !== key.obligationDigest
      || !row.audience.includes(key.playerId) || key.obligationGeneration != null && key.obligationGeneration !== row.generation
      || key.instanceId != null && key.instanceId !== row.instanceId) return unknown('execution_obligation_mismatch', 'human');
  const receipts = (row.receipts ?? []).filter(receipt => executionReceiptMatches(room, row, receipt));
  const events = (room.current?.executionConfirmations ?? []).filter(event => executionEventMatches(room, row, event)
    && event.playerIds.includes(key.playerId));
  const refs = [...receipts.map(receipt => ({ kind: 'execution.confirmed', source: 'human',
    identity: { receiptId: receipt.id }, key: { ...key }, obligationKey: row.key, digest: row.digest, generation: row.generation })),
  ...events.map(event => ({ kind: 'execution.confirmed', source: 'human', identity: { eventId: event.id },
    key: { ...key }, obligationKey: row.key, digest: row.digest, generation: row.generation }))];
  return refs.length ? known({ confirmed: true }, 'human', { refs: uniqueRefs(refs) })
    : unknown('judge_execution_receipt_missing', 'human');
}
