import { observationScope as roomScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { sourcesOf, assessmentScopeMatches } from '#server/engine/rules/shared/source-inputs.mjs';
import { executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import {
  factRecords, factRecordRows, factCollectionFor, factInput, factSource, factClaim, factId, factPlayerId, factGameRound, factRequestId, factReportedDispute, factReviewState, factWithdrawn,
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
export const roundNumber = value => value;
export const requestedBounds = window => {
  const selected = window.rounds?.filter(value => value >= window.from && value <= window.until);
  return { from: selected ? Math.min(...selected) : window.from, until: selected ? Math.max(...selected) : window.until };
};
export const keyObject = key => key && typeof key === 'object' ? key : { playerId: key };
export const active = row => !!row && (factClaim(row) != null || factSource(row) == null
  || factSource(row).sourceState.activity === 'active');
export const approved = row => active(row) && factReviewState(row) === 'approved';
export const human = row => factClaim(row) != null || (row?.record ?? row)?.decision != null
  || factSource(row)?.authority === 'human';
export { roomScope };
export const sameScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);
export { roomScope as lionScope };
export function rosterKeys(room) { return (room.roster.players ?? []).map(({ id }) => ({ playerId: id })); }
export function recordKeys(field, predicate = () => true) { return room => {
  const collection = factCollectionFor(field);
  const records = collection ? factRecordRows(room, collection)
    : field === 'formalExecutionEvidence' ? executionEvidenceRows(room)
      : field === 'ingestOpeningRegistrations' ? sourcesOf(room, 'opening-observation').map(source => ({ claim: null, review: null, source })) : [];
  return records.filter(predicate).map(record => {
    const row = factInput(record);
    return { id: factId(record), requestId: factRequestId(record), playerId: factPlayerId(record),
      gameRound: factGameRound(record), opponentId: row.opponentId, killerId: row.killerId, victimId: row.victimId, metric: row.metric };
  });
}; }
export const selected = (record, key) => Object.entries(keyObject(key)).every(([name, value]) => {
  if (value == null) return true;
  const selectedValue = name === 'requestId' ? factRequestId(record) : name === 'id' ? factId(record)
    : name === 'playerId' ? factPlayerId(record) : name === 'gameRound' ? factGameRound(record) : factInput(record)[name];
  return stable(selectedValue) === stable(value);
});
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
const disputed = row => ['conflict', 'suspended'].includes(factReviewState(row)) || factReportedDispute(row);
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
export function acceptedFact(room, input, validate, scope = roomScope(room)) {
  if (!input || !sameScope(input.data.scope, scope)) return unknown('accepted_fact_missing_or_scope');
  const source = input.authority === 'automatic' ? 'automatic' : 'human';
  const state = input.sourceState, commitment = input.reference.commitment;
  if (state.status === 'conflict' || state.reportedDispute === 'always'
    || state.reportedDispute === 'without-status' && state.status == null) return conflict('accepted_fact_disputed', source);
  if (state.status !== 'accepted' || !commitment
    || typeof commitment.eventId !== 'string' || !commitment.eventId || typeof commitment.sealId !== 'string' || !commitment.sealId
    || !integer(commitment.cursor, 1, Number.MAX_SAFE_INTEGER) || !integer(commitment.roomRev, 0, Number.MAX_SAFE_INTEGER)
    || !integer(commitment.contextRevision, 0, Number.MAX_SAFE_INTEGER) || !validate(input.data.value)) return unknown('accepted_fact_incomplete', source);
  return known(input.data.value, source, { evidenceRefs: [{ eventId: commitment.eventId, sealId: commitment.sealId, cursor: commitment.cursor }] });
}
export function canonicalOwner(room, group, id) {
  const manual = factRecords(room)?.settlementOwnership;
  if (manual && sameScope(manual.scope, roomScope(room)) && manual[group]?.[id] != null) return manual[group][id];
  const owner = sourcesOf(room, 'source-ownership').find(input => input.data.category === group
    && input.reference.key.key === String(id) && sameScope(input.data.scope, roomScope(room)));
  return owner ? { authority: owner.data.sourceAuthority, value: owner.data.value } : null;
}
export function physicalEliminationTiming(room, playerId) {
  const value = eliminationValues(room)[playerId], gameRound = roundNumber(value);
  if (!integer(gameRound)) return null;
  const owner = canonicalOwner(room, 'eliminations', playerId);
  if (owner?.authority === 'human' && owner.value === null) return null;
  return { round: gameRound, authority: owner?.authority === 'automatic' ? 'automatic' : 'human' };
}
function eventTiming(room, playerId, context = {}) {
  const projected = context.projection?.eliminations?.find(row => row.playerId === playerId)?.outcome;
  if (projected) return projected.state === 'known' ? { round: projected.value, authority: 'projection' } : null;
  return physicalEliminationTiming(room, playerId);
}
function consistentDeath(room, event, context = {}) {
  const input = factInput(event), timing = eventTiming(room, input.victimId, context), gameRound = factGameRound(event);
  return input.lethal === false || !integer(gameRound) || timing?.authority !== 'human' || gameRound === timing.round;
}
function recordEvents(room, events, context = {}) {
  const rounds = new Map();
  for (const row of events) {
    const gameRound = factGameRound(row);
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
  const input = factInput(row), gameRound = factGameRound(row), projection = context.projection;
  if (!projection || !integer(gameRound)) return true;
  if (projection.terminal?.state === 'known' && gameRound > projection.terminal.value) return false;
  return [factPlayerId(row), input.killerId, input.victimId, input.opponentId].filter(id => id != null).every(id => {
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

/** Judge decisions and saved source scope claims are independently qualified. */
export const executionScopeMatches = (room, record) => factSource(record)
  ? assessmentScopeMatches(factSource(record).data.scopeClaim, roomScope(room))
  : factInput(record).scope == null || sameScope(factInput(record).scope, roomScope(room));
