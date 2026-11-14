import { canonical } from '#server/engine/rules/shared/immutable.mjs';

export const SCORE_FIELDS = Object.freeze(['rank', 'baseScore', 'skillScore', 'adjustment', 'penaltyScore', 'finalScore']);
const TRACE_FIELDS = ['playerId', 'requestId', 'animalKey', 'delta', 'actorType', 'sourceId', 'ownerId',
  'originalDelta', 'attemptedDelta', 'battleReportId', 'combatEventId', 'reflectedRequestId',
  'effectRound', 'reflectedByRequestIds', 'duckBindings', 'reflectedPlayerId'];
const TRACE_FLAGS = ['immune', 'turtleAdjusted', 'reflected', 'reflectionReward', 'nonScoreReflection', 'finalAveragingReward'];

const numberEqual = (left, right) => typeof left === 'number' && typeof right === 'number'
  && Number.isFinite(left) && Number.isFinite(right) && (Object.is(left, right) || left - right === 0);

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Check only container shapes before reading comparison fields. Do not coerce
 * malformed rows/entries to empty traces or relax numeric/trace semantics. */
export function archivedResultShapeIssues(results) {
  if (!Array.isArray(results)) return [{ field: 'results', reason: 'array-required' }];
  const issues = [];
  for (const [index, row] of results.entries()) {
    const field = `results[${index}]`;
    if (!record(row)) { issues.push({ field, reason: 'result-object-required' }); continue; }
    if (!Array.isArray(row.trace)) { issues.push({ field: `${field}.trace`, reason: 'trace-array-required' }); continue; }
    for (const [entryIndex, entry] of row.trace.entries()) if (!record(entry))
      issues.push({ field: `${field}.trace[${entryIndex}]`, reason: 'trace-entry-object-required' });
  }
  return issues;
}

// Source selection labels explain a resolved binding; its identities, endpoint
// and effect remain part of the comparison. Do not discard other nested fields.
function bindingSemantics(bindings) {
  if (!Array.isArray(bindings)) return bindings;
  return bindings.map(binding => !record(binding) || !Array.isArray(binding.sources) ? binding : { ...binding,
    sources: binding.sources.map(source => !record(source) ? source : Object.fromEntries(Object.entries(source)
      .filter(([field]) => field !== 'selectedAnimalKey'))) });
}

/** Compare migration contract fields; explanation text and trace order are not rules. */
export function compareArchivedResults(saved, computed) {
  const differences = [];
  if (!Array.isArray(saved) || !Array.isArray(computed)) return [{ category: 'results-shape' }];
  const issues = [...archivedResultShapeIssues(saved).map(issue => ({ category: 'invalid-result-shape', side: 'saved', ...issue })),
    ...archivedResultShapeIssues(computed).map(issue => ({ category: 'invalid-result-shape', side: 'computed', ...issue }))];
  if (issues.length) return issues;
  const expected = new Map(saved.map(result => [result.playerId, result]));
  const actual = new Map(computed.map(result => [result.playerId, result]));
  if (expected.size !== saved.length || actual.size !== computed.length) differences.push({ category: 'duplicate-player' });
  for (const playerId of new Set([...expected.keys(), ...actual.keys()])) {
    const before = expected.get(playerId), after = actual.get(playerId);
    if (!before || !after) { differences.push({ category: 'player-set', playerId }); continue; }
    for (const field of SCORE_FIELDS) {
      if (!Object.hasOwn(before, field) || !Object.hasOwn(after, field)) {
        differences.push({ category: 'missing-score-field', playerId, field,
          savedPresent: Object.hasOwn(before, field), computedPresent: Object.hasOwn(after, field) });
      } else if (!numberEqual(before[field], after[field])) differences.push({
        category: 'score', playerId, field, saved: before[field], computed: after[field],
      });
    }
    if (!Array.isArray(before.trace) || !Array.isArray(after.trace)) {
      differences.push({ category: 'missing-trace', playerId }); continue;
    }
    const normalized = entries => entries.map(entry => JSON.stringify(canonical({
      ...Object.fromEntries(TRACE_FIELDS.map(field => [field, field === 'playerId' ? entry[field] ?? playerId
        : field === 'duckBindings' ? bindingSemantics(entry[field]) ?? null : entry[field] ?? null])),
      ...Object.fromEntries(TRACE_FLAGS.map(field => [field, entry[field] === true])),
    }))).sort();
    const savedTrace = normalized(before.trace), computedTrace = normalized(after.trace);
    if (JSON.stringify(savedTrace) !== JSON.stringify(computedTrace)) differences.push({
      category: 'trace', playerId, saved: savedTrace.map(JSON.parse), computed: computedTrace.map(JSON.parse),
    });
  }
  return differences;
}
