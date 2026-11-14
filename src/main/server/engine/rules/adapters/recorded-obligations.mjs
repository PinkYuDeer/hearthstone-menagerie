/** Replay immutable obligation definitions and authenticated receipts, never a
 * cached derived resolution. Shared by live commands and archive inspection. */
import { isDeepStrictEqual } from 'node:util';
import { reconcileObligations, verifiedStoredObligation } from '#server/engine/rules/kernel/obligations.mjs';

export function recordedObligations(recordMap = {}, scope = null) {
  const entries = Object.entries(recordMap), wanted = [], recorded = {}, withdrawn = new Set();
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
