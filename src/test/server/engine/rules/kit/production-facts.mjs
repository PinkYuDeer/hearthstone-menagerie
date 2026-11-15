import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { reject } from '#server/engine/room/authority.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';

/** The real fact-command handler, not a room lifecycle/authentication substitute.
 * Callers supply the command's actor context, operation identity, version and note.
 * No fixture fields, aliases or three-state outcomes are translated here. */
export function applyProductionFact(room, payload, context, options = {}) {
  return applyRuleFactAction(room, payload, context, reject, options);
}

/** Always use the shipped definitions and their actual read/keys/coverage functions.
 * Each call snapshots the current room; an existing facade intentionally stays stale. */
export function createProductionFacts(room, { uses = null, ...unsupported } = {}) {
  if (Object.keys(unsupported).length) throw new TypeError('Production fact readers cannot be overridden');
  return createRoomFacts(room, { catalog: FACT_DEFINITIONS, uses });
}

/** An audit lookup only: changing its result cannot edit the command's ledger.
 * The returned ID is a ledger ID, not a projected event ID or a fixture alias. */
export function productionFactRecord(room, factId) {
  const record = room.current?.records.facts.entries?.find(row => row.id === factId);
  return record ? structuredClone(record) : null;
}
