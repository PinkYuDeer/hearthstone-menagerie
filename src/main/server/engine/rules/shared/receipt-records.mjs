/** Direct Q reads. Missing historical leaves stay absent; no derived cache becomes a receipt. */
/** @typedef {import('../../room/records/receipt-record-types.js').ReceiptRecords} ReceiptRecords */
/** @typedef {{current?:{records?:{receipts?:ReceiptRecords}}}} ReceiptReadRoom */
/** @param {ReceiptReadRoom} room
 * @returns {ReceiptRecords|null} */
export const receiptRecords = room => room.current?.records?.receipts ?? null;

/** @param {ReceiptReadRoom} room
 * @param {string|null|undefined} useId
 * @returns {import('../../room/records/receipt-record-types.js').DeclarationReceipt|null} */
export const declarationReceipt = (room, useId) =>
  (receiptRecords(room)?.declarationReceipts ?? []).find(row => row.id === useId) ?? null;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @returns {value is import('../../room/records/receipt-record-types.js').ReceiptIdentity} */
const identity = value => typeof value === 'string' || typeof value === 'number' && Number.isFinite(value);

/** Read original fields without branding a saved historical definition as a modern definition.
 * @param {unknown} content @returns {import('../../room/records/receipt-record-types.js').ExecutionMode|undefined} */
export function obligationExecutionMode(content) {
  const value = object(content) ? content.mode : undefined;
  return value === 'notification' || value === 'acknowledgement' || value === 'two_step' ? value : undefined;
}
/** @param {unknown} content @returns {number|undefined} */
export function obligationEvidenceRevision(content) {
  const value = object(content) ? content.evidenceRevision : undefined;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
/** Absence and an invalid/pending original range must remain distinguishable.
 * @param {unknown} content @returns {unknown} */
export const obligationExecutionRange = content => object(content) ? content.executionRange : undefined;

/** @param {unknown} value
 * @returns {value is import('../../room/records/receipt-record-types.js').FiniteExecutionRange} */
export function isFiniteExecutionRange(value) {
  return object(value) && value.kind === 'untilGameEnd' && value.state === 'known'
    && typeof value.fromRound === 'number' && Number.isSafeInteger(value.fromRound) && value.fromRound >= 1
    && typeof value.throughRound === 'number' && Number.isSafeInteger(value.throughRound)
    && value.throughRound >= value.fromRound;
}
/** @param {unknown} value
 * @returns {value is import('../../room/records/receipt-record-types.js').DeclarationPreparationContent['uses'][number]} */
function preparationUse(value) {
  return object(value) && typeof value.useId === 'string' && typeof value.status === 'string'
    && ['pending', 'approved', 'rejected', 'withdrawn', 'revoked'].includes(value.status);
}
/** @param {unknown} value
 * @returns {value is import('../../room/records/receipt-record-types.js').DeclarationPreparationContent} */
function preparation(value) {
  return object(value) && value.purpose === 'declaration' && typeof value.instanceId === 'string'
    && identity(value.ownerId) && typeof value.animalKey === 'string'
    && (value.origin === 'native' || value.origin === 'copy' || value.origin === 'symbiosis')
    && (value.stage === 'pre' || value.stage === 'post') && (value.kind === 'use' || value.kind === 'copy')
    && typeof value.charges === 'number' && Number.isSafeInteger(value.charges) && value.charges >= 0
    && typeof value.enforced === 'boolean' && Array.isArray(value.uses) && value.uses.every(preparationUse);
}
/** This recognizes content only. Its owning saved definition and digest keep their historical provenance.
 * @param {unknown} content
 * @returns {import('../../room/records/receipt-record-types.js').DeclarationPreparationContent|null} */
export const declarationPreparationContent = content => preparation(content) ? content : null;
