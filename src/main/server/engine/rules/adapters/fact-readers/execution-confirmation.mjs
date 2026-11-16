/** Canonical execution evidence. An instruction's derived state, notification,
 * old collaboration or unbound receipt never proves a physical execution. */
/** @typedef {import('../../../room/records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('../../../room/records/receipt-record-types.js').RAMProjectedObligation} RAMProjectedObligation */
/** @typedef {import('../../../room/records/receipt-record-types.js').RAMProjectedObligations} RAMProjectedObligations */
/** @typedef {import('../../../room/records/receipt-record-types.js').ExecutionConfirmationEvent} ExecutionConfirmation */
/** @typedef {import('../../../room/records/receipt-record-types.js').ObligationReceipt} ObligationReceipt */
import { obligationExecutionRange, isFiniteExecutionRange } from '#server/engine/rules/shared/receipt-records.mjs';
import { receiptRecords } from '#server/engine/rules/shared/receipt-records.mjs';
import { known, unknown, roomScope, sameScope, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { verifiedStoredObligation } from '#server/engine/rules/kernel/obligations.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const encoded = value => canonicalText(value);
/** @param {unknown} value @returns {value is string} */
const text = value => typeof value === 'string' && value.length > 0;
const same = (left, right) => encoded(left) === encoded(right);
const uniqueAudience = ids => Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length;
/** @param {RAMProjectedObligation} row */
export function finiteExecution(row) {
  const range = obligationExecutionRange(row.content);
  return !range || isFiniteExecutionRange(range) && range.state === 'known' && Number.isSafeInteger(range.fromRound) && range.fromRound >= 1
    && Number.isSafeInteger(range.throughRound) && range.throughRound >= range.fromRound && range.throughRound <= 100;
}
/** @param {RAMProjectedObligation|undefined} row @returns {row is RAMProjectedObligation} */
export function currentExecution(row) {
  if (!row || !['open', 'completed'].includes(row.state) || row.kind !== 'confirmExecution'
      || !text(row.useId ?? row.instanceId) || !text(row.instanceId) || !Number.isSafeInteger(row.generation)
      || row.generation < 1 || !uniqueAudience(row.audience) || !finiteExecution(row)) return false;
  try {
    const definition = verifiedStoredObligation(row);
    return definition.key === row.key && definition.digest === row.digest;
  } catch { return false; }
}
/** @param {DraftRoom} room @param {RAMProjectedObligation} row
 * @param {ExecutionConfirmation|ObligationReceipt} evidence */
function bound(room, row, evidence) {
  return currentExecution(row) && evidence?.key === row.key && evidence.digest === row.digest
    && evidence.generation === row.generation && evidence.useId === row.useId && evidence.instanceId === row.instanceId
    && sameScope(evidence.scope, roomScope(room)) && same(evidence.audience, row.audience)
    && (obligationExecutionRange(row.content) ? same(evidence.executionRange, obligationExecutionRange(row.content)) : evidence.executionRange == null);
}
const judge = (room, id) => text(id) && (room.roster?.judges ?? []).some(row => row.id === id);
/** @param {DraftRoom} room @param {RAMProjectedObligation} row @param {ExecutionConfirmation} event */
export function executionEventMatches(room, row, event) {
  return bound(room, row, event) && event.state === 'active' && event.kind === 'executionConfirmation'
    && event.source === 'complete_skill_collaboration' && text(event.id) && text(event.at)
    && event.actor?.role === 'judge' && judge(room, event.actor.id) && uniqueAudience(event.playerIds)
    && event.playerIds.every(id => row.audience.includes(id));
}
/** @param {DraftRoom} room @param {RAMProjectedObligation} row @param {ObligationReceipt} receipt */
export function executionReceiptMatches(room, row, receipt) {
  return bound(room, row, receipt) && text(receipt.id) && text(receipt.at) && receipt.kind === 'confirmExecution'
    && receipt.actorRole === 'judge' && judge(room, receipt.actorId);
}
/** @param {DraftRoom} room */
function executionRows(room) {
  return Object.values(room.current?.obligations ?? {}).filter(currentExecution);
}
/** @param {DraftRoom} room */
export function executionConfirmationKeys(room) {
  return executionRows(room).flatMap(row => row.audience.map(playerId => ({ requestId: row.useId ?? row.instanceId,
    playerId, obligationKey: row.key, obligationDigest: row.digest, obligationGeneration: row.generation, instanceId: row.instanceId })));
}
/** @param {DraftRoom} room
 * @param {import('../../../room/records/receipt-record-types.js').ExecutionConfirmationKey} [key]
 * @param {RAMProjectedObligations} [obligations] */
export function executionConfirmation(room, key = {}, obligations = room.current?.obligations ?? {}) {
  if (key.requestId == null || key.playerId == null || !text(key.obligationKey) || !text(key.obligationDigest))
    return unknown('execution_identity_missing', 'human');
  const playerId = key.playerId, row = obligations[key.obligationKey];
  if (!currentExecution(row) || (row.useId ?? row.instanceId) !== key.requestId || row.digest !== key.obligationDigest
      || !row.audience.includes(key.playerId) || key.obligationGeneration != null && key.obligationGeneration !== row.generation
      || key.instanceId != null && key.instanceId !== row.instanceId) return unknown('execution_obligation_mismatch', 'human');
  const receipts = (row.receipts ?? []).filter(receipt => executionReceiptMatches(room, row, receipt));
  const events = (receiptRecords(room)?.executionConfirmations ?? []).filter(event => executionEventMatches(room, row, event)
    && event.playerIds.includes(playerId));
  const refs = [...receipts.map(receipt => ({ kind: 'execution.confirmed', source: 'human',
    identity: { receiptId: receipt.id }, key: { ...key }, obligationKey: row.key, digest: row.digest, generation: row.generation })),
  ...events.map(event => ({ kind: 'execution.confirmed', source: 'human', identity: { eventId: event.id },
    key: { ...key }, obligationKey: row.key, digest: row.digest, generation: row.generation }))];
  return refs.length ? known({ confirmed: true }, 'human', { refs: uniqueRefs(refs) })
    : unknown('judge_execution_receipt_missing', 'human');
}
