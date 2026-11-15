import { executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import {
  factRecords, factRecordRows, factCollectionFor, factInput, factObservation, factReviewState, factWithdrawn,
  eliminationValues,
} from '#server/engine/rules/shared/fact-records.mjs';
/** Read-only room facts. A missing observation is never a zero. */
import { isImmutable } from '#server/engine/rules/shared/immutable.mjs';

export const known = (value, source, extra = {}) => ({ state: 'known', value, source, ...extra });
/** @param {string} reason @param {string|null} [source] */
export const unknown = (reason, source = null) => ({ state: 'unknown', value: null, source, reason });
/** @param {string} reason @param {string|null} [source] */
export const conflict = (reason, source = null) => ({ state: 'conflict', value: null, source, reason });
export const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
export const roundNumber = value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
export const requestedBounds = window => {
  const selected = window.rounds?.filter(value => value >= window.from && value <= window.until);
  return { from: selected ? Math.min(...selected) : window.from, until: selected ? Math.max(...selected) : window.until };
};
export const keyObject = key => key && typeof key === 'object' ? key : { playerId: key };
export const active = row => !!row && ((row.record ?? row).claim != null
  || !factObservation(row)?.ingestCombat || factObservation(row).ingestCombat.state === 'active');
export const approved = row => active(row) && factReviewState(row) === 'approved';
export const human = row => {
  const record = row?.record ?? row;
  if (record?.claim != null) return true;
  const input = factInput(row);
  return input?.authority === 'human' || input?.source === 'judge' || !!input?.reviewedAt
    || input?.submittedBy != null && input.submittedBy.role !== 'system' && input.authority !== 'ingest_auto'
    || input?.ingestCombat?.authority === 'human' || !input?.ingestCombat && !input?.authority && !input?.source
      && (input?.killerId != null || input?.skillRequestId != null);
};
export const roomScope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion && room.formalCompanion.roomRound === room.roundNumber
    ? room.formalCompanion.gameUuid ?? null : null });
export const sameScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);
export const lionScope = room => ({ ...roomScope(room), gameUuid: room.formalCompanion?.gameUuid ?? null });
export const rosterKeys = room => (room.players ?? []).map(({ id }) => ({ playerId: id }));
export const recordKeys = (field, predicate = () => true) => room => {
  const collection = factCollectionFor(field);
  const records = collection ? factRecordRows(room, collection)
    : field === 'formalExecutionEvidence' ? executionEvidenceRows(room) : room.current?.[field] ?? [];
  return records.filter(predicate).map(record => {
    const row = collection ? factInput(record) : record;
    return { id: row.id, requestId: row.skillRequestId ?? row.requestId, playerId: row.playerId,
      gameRound: row.gameRound, opponentId: row.opponentId, killerId: row.killerId, victimId: row.victimId, metric: row.metric };
  });
};
export const selected = (row, key) => Object.entries(keyObject(key)).every(([name, value]) => value == null
  || stable(name === 'requestId' ? factInput(row).requestId ?? factInput(row).skillRequestId : name === 'id' ? factInput(row).id : factInput(row)[name]) === stable(value));
/** Canonical JSON text with sorted keys. Hand-written so fact keys/refs do not
 * allocate a sorted copy at every nesting level; deeply frozen values are cached. */
const stableTextCache = new WeakMap();
function stable(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string' || type === 'boolean' || type === 'number') return JSON.stringify(value);
  if (type === 'undefined' || type === 'function' || type === 'symbol') return undefined;
  if (type === 'bigint') throw new TypeError('Do not know how to serialize a BigInt');
  if (isImmutable(value)) {
    const cached = stableTextCache.get(value);
    if (cached !== undefined) return cached;
  }
  let text;
  if (Array.isArray(value)) {
    let output = '[';
    for (let index = 0; index < value.length; index++) {
      const child = stable(value[index]);
      output += (index ? ',' : '') + (child === undefined ? 'null' : child);
    }
    text = output + ']';
  } else if (typeof value.toJSON === 'function') {
    return stable(value.toJSON());
  } else {
    let output = '{', first = true;
    for (const key of Object.keys(value).sort()) {
      const child = stable(value[key]);
      if (child === undefined) continue;
      output += (first ? '' : ',') + JSON.stringify(key) + ':' + child;
      first = false;
    }
    text = output + '}';
  }
  if (isImmutable(value)) stableTextCache.set(value, text);
  return text;
}
export const canonicalFactKey = value => JSON.parse(stable(value));
/** One serialization per reference; dedupe keeps the first occurrence and the
 * result order stays canonical text order (same contract as before). */
export const uniqueRefs = refs => {
  const byText = new Map();
  for (const ref of refs) {
    const text = stable(ref);
    if (!byText.has(text)) byText.set(text, JSON.parse(text));
  }
  return [...byText.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, value]) => value);
};
const disputed = row => ['conflict', 'suspended'].includes(factReviewState(row) ?? factInput(row).verdict) || factInput(row).verdict === 'conflict';
const unavailable = row => ['withdrawn', 'pending', 'rejected'].includes(factReviewState(row)) || factWithdrawn(row);
export function mergeRows(rows, value, source, { allowEmpty = false, refs = null } = {}) {
  const manual = rows.filter(human), candidates = manual.length ? manual : rows;
  const finish = result => refs ? { ...result, refs: uniqueRefs(candidates.flatMap(refs)) } : result;
  if (!candidates.length) return finish(allowEmpty ? known([], source) : unknown('fact_missing', source));
  if (candidates.some(disputed)) return finish(conflict('fact_conflict', source));
  if (candidates.some(unavailable)) return finish(unknown('fact_unavailable', source));
  const values = candidates.map(value);
  if (values.some(item => item == null)) return finish(unknown('fact_incomplete', source));
  if (new Set(values.map(stable)).size > 1) return finish(conflict('independent_values', source));
  return finish(known(values[0], manual.length ? 'human' : source));
}
export function acceptedFact(room, row, validate, scope = roomScope(room)) {
  if (!row || !sameScope(row.scope, scope)) return unknown('accepted_fact_missing_or_scope');
  if (row.status === 'conflict' || row.dispute) return conflict('accepted_fact_disputed', row.authority);
  if (row.status !== 'accepted' || !['human', 'ingest_auto'].includes(row.authority)
    || typeof row.eventId !== 'string' || !row.eventId || typeof row.sealId !== 'string' || !row.sealId
    || !integer(row.cursor, 1, Number.MAX_SAFE_INTEGER) || !integer(row.roomRev, 0, Number.MAX_SAFE_INTEGER)
    || !integer(row.contextRevision, 0, Number.MAX_SAFE_INTEGER) || !validate(row.value)) return unknown('accepted_fact_incomplete', row.authority);
  return known(row.value, row.authority, { evidenceRefs: [{ eventId: row.eventId, sealId: row.sealId, cursor: row.cursor }] });
}
export function canonicalOwner(room, group, id) {
  const ledger = room.current?.ingestSettlementLedger;
  const manual = factRecords(room)?.settlementOwnership;
  return manual && sameScope(manual.scope, roomScope(room)) && manual[group]?.[id] != null ? manual[group][id]
    : sameScope(ledger?.scope, roomScope(room)) ? ledger.ownership?.[group]?.[id] : null;
}
export function physicalEliminationTiming(room, playerId) {
  const value = eliminationValues(room)[playerId], gameRound = roundNumber(value);
  if (!integer(gameRound)) return null;
  const owner = canonicalOwner(room, 'eliminations', playerId);
  if (owner?.authority === 'human' && owner.value === null) return null;
  return { round: gameRound, authority: owner?.authority === 'ingest_auto' ? 'ingest_auto' : 'human' };
}
function eventTiming(room, playerId, context = {}) {
  const projected = context.projection?.eliminations?.find(row => row.playerId === playerId)?.outcome;
  if (projected) return projected.state === 'known' ? { round: projected.value, authority: 'projection' } : null;
  return physicalEliminationTiming(room, playerId);
}
function consistentDeath(room, event, context = {}) {
  const input = factInput(event), timing = eventTiming(room, input.victimId, context), gameRound = roundNumber(input.gameRound);
  return input.lethal === false || !integer(gameRound) || timing?.authority !== 'human' || gameRound === timing.round;
}
function recordEvents(room, events, context = {}) {
  const rounds = new Map();
  for (const row of events) {
    const gameRound = roundNumber(factInput(row).gameRound);
    if (!integer(gameRound)) continue;
    if (!rounds.has(gameRound)) rounds.set(gameRound, []);
    rounds.get(gameRound).push(row);
  }
  const dead = new Set(), suppressed = new Set();
  const eliminatedBefore = (id, gameRound) => {
    const timing = eventTiming(room, id, context);
    return dead.has(id) || timing && timing.round < gameRound;
  };
  for (const [gameRound, batch] of [...rounds].sort(([left], [right]) => left - right)) {
    const victims = [];
    for (const row of batch) {
      const input = factInput(row);
      if (!consistentDeath(room, row, context) || eliminatedBefore(input.killerId, gameRound) || eliminatedBefore(input.victimId, gameRound)) suppressed.add(row);
      else if (input.lethal !== false && input.victimId != null) victims.push(input.victimId);
    }
    victims.forEach(id => dead.add(id));
  }
  return events.filter(row => !suppressed.has(row));
}
export function effectiveEvents(room) {
  return recordEvents(room, factRecordRows(room, 'combatEvents').filter(active));
}
/** Strict facts retain human-over-auto priority and unresolved evidence instead
 * of turning an old automatic conclusion into a physical observation. */
export function withinProjection(row, context = {}) {
  const input = factInput(row), gameRound = roundNumber(input.gameRound), projection = context.projection;
  if (!projection || !integer(gameRound)) return true;
  if (projection.terminal?.state === 'known' && gameRound > projection.terminal.value) return false;
  return [input.playerId, input.killerId, input.victimId, input.opponentId].filter(id => id != null).every(id => {
    const death = projection.eliminations?.find(item => item.playerId === id)?.outcome;
    return death?.state !== 'known' || gameRound <= death.value;
  });
}
export function effectiveFactEvents(room, context = {}) {
  const raw = factRecordRows(room, 'combatEvents').filter(active).filter(row => consistentDeath(room, row, context) && withinProjection(row, context));
  const manualDeaths = new Set(raw.filter(row => factInput(row).lethal !== false && human(row)).map(row => factInput(row).victimId));
  const priority = raw.filter(row => factInput(row).lethal === false || !manualDeaths.has(factInput(row).victimId) || human(row));
  const resolved = priority.filter(row => !disputed(row) && !unavailable(row));
  const projected = new Set(recordEvents(room, resolved, context));
  return priority.filter(row => disputed(row) || unavailable(row) || projected.has(row));
}
export function verdictFact(verdict, source) {
  if (!verdict) return unknown('verdict_missing', source);
  if (verdict.state === 'conflict') return conflict('evidence_conflict', source);
  if (['pending_evidence', 'unknown'].includes(verdict.state)) return unknown('evidence_incomplete', source);
  return known(verdict, source);
}
