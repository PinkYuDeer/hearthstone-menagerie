/** @typedef {import('./room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./receipt-record-types.js').ObligationDefinition} ObligationDefinition */
import { isDeepStrictEqual } from 'node:util';
import { reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { recordedObligations } from '#server/engine/rules/adapters/recorded-obligations.mjs';

const copy = structuredClone;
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

/** @param {DraftRoom} room @param {string} id */
export function findCommandOperation(room, id) {
  for (const section of [room.current, ...(room.rounds ?? []), ...(room.meta?.discardedAttempts ?? []).map(attempt => attempt.current)]) {
    const found = section?.records?.receipts?.commandOperations?.find(row => row.id === id);
    if (found) return found;
  }
  return undefined;
}

/** @param {import('./receipt-record-types.js').DurableObligationRecord | undefined} record */
function lastDefinition(record) {
  const last = record?.history?.at(-1);
  return last?.kind === 'defined' ? last : null;
}
/** Only the final definition of a transaction receives a generation. */
/** @param {DraftRoom} work
 * @param {ObligationDefinition[]} wanted
 * @param {import('./receipt-record-types.js').ReceiptScope} scope
 * @param {string} at
 * @param {() => string} id */
export function allocateObligationGenerations(work, wanted, scope, at, id) {
  const old = work.current.records.receipts.obligations ?? {}, next = copy(old);
  const projected = reconcileObligations(wanted, recordedObligations(old, scope));
  for (const [key, row] of Object.entries(projected)) {
    const previous = old[key], live = lastDefinition(previous), active = ['open', 'completed'].includes(row.state);
    const retained = active && live?.definition.digest === row.digest && isDeepStrictEqual(live?.scope, scope);
    if (!previous && !active) continue;
    const record = next[key] ?? { generation: 0, receipts: [], history: [] };
    if (live && !retained) record.history.push({ id: id(), kind: 'retired', at, generation: record.generation,
      digest: live.definition.digest });
    if (active && !retained) {
      record.generation += 1;
      const { generation: _generation, history: _history, receipts: _receipts, state: _state, ...definition } = row;
      record.history.push({ id: id(), kind: 'defined', at, scope, generation: record.generation, definition: copy(definition) });
    }
    next[key] = record;
    if (record.generation !== row.generation) throw new TypeError('Obligation generation diverged');
  }
  work.current.records.receipts.obligations = next;
  // Project the committed ledger, not the reconciliation's transient retirement snapshots.
  return reconcileObligations(wanted, recordedObligations(next, scope));
}
