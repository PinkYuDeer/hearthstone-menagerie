import { factRecords } from '#server/engine/rules/shared/fact-records.mjs';
import { readIngestFact } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import { known, unknown, conflict, roomScope, canonicalFactKey, requestedBounds } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const stable = value => value === undefined ? undefined : JSON.stringify(canonicalFactKey(value));
const matches = (coordinates, query, fact) => Object.entries(query).every(([name, value]) => value == null
  || ['requestId', 'subjectId'].includes(name) || fact.manual.queryFields.includes(name)
  || stable(coordinates[name]) === stable(value));
const rowsFor = (room, fact) => (factRecords(room)?.entries ?? [])
  .filter(row => row.kind === fact.kind && row.status === 'accepted' && sameRuleFactScope(row.scope, roomScope(room)));
const replacedKeys = row => [row.key, ...(row.history ?? []).filter(item => item.status === 'accepted').map(item => item.key)];
const sameCoordinates = (fact, left, right) => Object.keys(fact.manual.fields.key)
  .every(name => stable(left[name]) === stable(right[name]));

// The stable attempt identifies the game. The companion may attach its gameUuid
// after a judge has already observed facts; that first link is not another game.
export const sameRuleFactScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId'].every(name => left[name] === right[name]);

/** Physical facts have room/game/player/turn coordinates, never a use's identity. */
export function manualFactKeys(room, fact) {
  return rowsFor(room, fact).map(row => ({ ...row.key, factId: row.id }));
}

/** A new judge observation replaces the old source at the same physical coordinates.
 * The old row and its provenance remain available through its own audit identity. */
export function hasManualCoordinates(room, fact, key) {
  if (!fact.manual) return false;
  const coordinates = key;
  return rowsFor(room, fact).some(row => replacedKeys(row).some(previous => sameCoordinates(fact, previous, coordinates)));
}

export function readManualFact(room, fact, key = {}) {
  if (!fact.manual) return null;
  const { factId, ...query } = key;
  const candidates = rowsFor(room, fact).filter(row => factId == null || row.id === factId);
  const rows = [];
  for (const row of candidates) {
    try {
      fact.manual.validate(room, { key: row.key, value: row.value });
      if (matches({ ...row.value, ...row.key, ...fact.manual.project(row.value, row.key, {}) }, query, fact)) rows.push(row);
    } catch {
      if (matches(row.key ?? {}, query, fact)) return conflict('manual_fact_invalid', 'human');
    }
  }
  if (!rows.length) {
    const accepted = rowsFor(room, fact);
    const withdrawnBoard = fact.kind === 'board.recruitStart'
      && !accepted.some(row => replacedKeys(row).some(previous => sameCoordinates(fact, previous, query)))
      && (factRecords(room)?.entries ?? []).some(row => row.kind === fact.kind && row.status === 'withdrawn'
        && sameRuleFactScope(row.scope, roomScope(room))
        && replacedKeys(row).some(previous => sameCoordinates(fact, previous, query)));
    if (withdrawnBoard) {
      const automatic = readIngestFact(room, fact, query);
      if (automatic && (automatic.state === 'known' || automatic.state === 'conflict'
        || 'reason' in automatic && automatic.reason === 'automatic_observation_withdrawn')) return automatic;
      return unknown('human_board_withdrawn', 'human');
    }
    return hasManualCoordinates(room, fact, query) ? unknown('manual_coordinates_corrected', 'human') : null;
  }
  const refs = rows.map(row => ({ kind: fact.kind, source: 'human', key: { ...row.key, factId: row.id },
    identity: { factId: row.id, version: row.version }, authority: 'human' }));
  const values = rows.map(row => fact.manual.project(row.value, row.key, key));
  return { ...(new Set(values.map(stable)).size === 1 ? known(values[0], 'human')
    : conflict('independent_manual_values', 'human')), refs };
}

/** Coverage is an interval proof. Disjoint ranges do not contradict one another,
 * and adjacent complete intervals can jointly close the requested range. */
export function readManualCoverage(room, fact, window, key) {
  if (key.playerId == null) return null;
  const { from, until } = requestedBounds(window);
  // Event coordinates carried by a caller are not interval dimensions. They
  // must not hide a judge's explicit incomplete range at these same dimensions.
  const dimensions = Object.keys(fact.manual.fields.key).filter(name => !['fromRound', 'throughRound'].includes(name));
  const candidates = rowsFor(room, fact).filter(row => row.kind === 'kill.coverage').filter(row => dimensions.every(name => key[name] == null
    || stable(row.key[name]) === stable(key[name])))
    .filter(row => row.key.fromRound <= until && row.key.throughRound >= from);
  if (!candidates.length) return null;
  const refs = candidates.map(row => ({ kind: fact.kind, source: 'human', key: { ...row.key, factId: row.id },
    identity: { factId: row.id, version: row.version }, authority: 'human' }));
  const ranges = candidates.filter(row => row.value.closed && row.value.complete)
    .sort((a, b) => a.key.fromRound - b.key.fromRound || a.key.throughRound - b.key.throughRound);
  let through = from - 1;
  for (const row of ranges) {
    if (row.key.fromRound > through + 1) break;
    through = Math.max(through, row.key.throughRound);
  }
  const complete = window.rounds ? window.rounds.filter(gameRound => gameRound >= from && gameRound <= until)
    .every(gameRound => ranges.some(row => row.key.fromRound <= gameRound && row.key.throughRound >= gameRound)) : through >= until;
  return { ...(complete ? known({ fromRound: from, throughRound: until, closed: true, complete: true,
    noTrigger: ranges.every(row => row.value.noTrigger) }, 'human') : unknown('coverage_incomplete', 'human')), refs };
}
