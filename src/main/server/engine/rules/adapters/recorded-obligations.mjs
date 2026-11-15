/** Replay immutable obligation definitions and authenticated receipts, never a
 * cached derived resolution. Shared by live commands and archive inspection. */
import { isDeepStrictEqual } from 'node:util';
import { receiptRecords } from '#server/engine/rules/shared/receipt-records.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { executionConfirmation } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';
import { reconcileObligations, verifiedStoredObligation } from '#server/engine/rules/kernel/obligations.mjs';

/** @param {import('../../room/records/receipt-record-types.js').DurableObligationRecords} [recordMap]
 * @param {import('../../room/records/receipt-record-types.js').ReceiptScope|null} [scope]
 * @returns {import('../../room/records/receipt-record-types.js').RAMProjectedObligations} */
export function recordedObligations(recordMap = {}, scope = null) {
  const entries = Object.entries(recordMap), withdrawn = new Set();
  /** @type {import('../../room/records/receipt-record-types.js').ReplayedObligationDefinition[]} */
  const wanted = [];
  /** @type {import('../../room/records/receipt-record-types.js').RAMProjectedObligations} */
  const recorded = {};
  for (const [key, record] of entries) {
    const last = record.history?.at(-1), defined = [...(record.history ?? [])].reverse().find(row => row.kind === 'defined');
    if (!defined) throw new TypeError('Obligation generation has no definition history');
    const matchingScope = scope == null || isDeepStrictEqual(defined.scope, scope);
    const definition = verifiedStoredObligation(defined.definition);
    if (definition.key !== key || !Number.isSafeInteger(record.generation) || record.generation < 1
      || defined.generation !== record.generation || !Array.isArray(record.receipts))
      throw new TypeError('Stored obligation generation does not match its definition');
    wanted.push(definition);
    recorded[key] = { ...definition, generation: record.generation,
      receipts: matchingScope ? record.receipts.filter(row => row.generation === record.generation) : [],
      history: [], state: 'open' };
    if (last?.kind === 'retired' || !matchingScope) withdrawn.add(key);
  }
  // Reconcile the ledger once, rather than once for every obligation.
  const reconciled = wanted.length ? reconcileObligations(wanted, recorded) : {};
  return Object.fromEntries(entries.map(([key]) => [key, withdrawn.has(key)
    ? { ...reconciled[key], state: 'withdrawn' } : reconciled[key]]));
}

/** A saved completion is authenticated Q, never a J audit or aggregate flag. */
export function archivedExecutionConfirmed(room, request) {
  if (!room?.current?.confirmedAt) throw new TypeError('archivedExecutionConfirmed reads confirmed archive rounds only');
  try {
    const ledger = recordedObligations(receiptRecords(room)?.obligations ?? {}, roomScope(room));
    return Object.values(ledger).some(row => row.useId === request.id && row.kind === 'confirmExecution'
      && row.audience.length && row.audience.every(playerId => executionConfirmation(room, {
        requestId: request.id, playerId, obligationKey: row.key, obligationDigest: row.digest,
        obligationGeneration: row.generation, instanceId: row.instanceId }, ledger).state === 'known'));
  } catch { return false; }
}
