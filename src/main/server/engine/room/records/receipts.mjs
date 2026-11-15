/** Empty receipts for a new game. Never fills missing leaves on a saved record. */
/** @returns {import('./receipt-record-types.js').InitializedReceiptRecords} */
export function createReceiptRecords() {
  return {
    declarationReceipts: [],
    ruleFactOperations: [],
    settlementFactOperations: [],
    notificationConfirmations: [],
    executionConfirmations: [],
    obligations: {},
  };
}
