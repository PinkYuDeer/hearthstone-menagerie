import { isDeepStrictEqual } from 'node:util';
import { factDefinitions } from '#server/engine/rules/fact-definitions.mjs';
import { known, unknown, conflict, roomScope, sameScope, canonicalFactKey, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { observationInputs, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { sourceValue, sourceEvidence } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const stable = value => JSON.stringify(canonicalFactKey(value));
const partialsDisagree = (left, right) => Object.entries(left).some(([name, value]) =>
  Object.hasOwn(right, name) && stable(value) !== stable(right[name]));
const cache = new WeakMap();

/** Live physical extraction, owned by the fact definitions rather than a saved
 * pool. This also serves admission's validation pass; it never reads F or J. */
export function extractAutomaticFactPool(room, snapshot, options = {}) {
  const facts = [];
  for (const fact of factDefinitions().filter(row => row.automatic)) {
    const groups = new Map();
    for (const observation of fact.automatic.extract(room, snapshot, options)) {
      const key = fact.manual.validateKey(room, observation.key);
      const value = observation.state === 'known' ? fact.manual.validate(room, { key, value: observation.value }).value : null;
      const id = stable(key), group = groups.get(id) ?? [];
      group.push({ ...observation, key, value }); groups.set(id, group);
    }
    for (const observations of groups.values()) {
      // Forecasts may change within recruit; an actual combat opening cannot
      // be erased by a later incomplete result from the same source.
      const latest = fact.automatic.latestPerSource ? observations.filter(row => !observations
        .some(other => other.sourceId === row.sourceId && other.seq > row.seq)) : observations;
      const reliable = latest.filter(row => row.state === 'known');
      // Proof labels and bodies are the original signature domain, independent
      // of the operational Outcome.source. Do not rewrite them here.
      const refs = uniqueRefs(latest.flatMap(row => row.refs.map(ref => ({ ...ref, kind: fact.kind, key: row.key }))));
      const partials = latest.filter(row => row.partial);
      const incompatiblePartial = partials.some((row, index) => reliable.some(complete => partialsDisagree(row.partial, complete.value))
        || partials.slice(index + 1).some(other => partialsDisagree(row.partial, other.partial)));
      const outcome = incompatiblePartial || latest.some(row => row.state === 'conflict') || new Set(reliable.map(row => stable(row.value))).size > 1
        ? conflict('independent_automatic_values', 'automatic') : reliable.length ? known(reliable[0].value, 'automatic')
          : unknown(latest[0].reason ?? 'automatic_observation_incomplete', 'automatic');
      facts.push({ kind: fact.kind, key: observations[0].key, ...outcome, refs });
    }
  }
  return { scope: roomScope(room), snapshotDigest: snapshot.digest, contextRevision: snapshot.contextRevision,
    sourceWatermarks: structuredClone(snapshot.sourceWatermarks), facts };
}

/** Merge independently admitted physical measurements, not source-row bags.
 * The exact original reference list/order remains in the review digest domain. */
function mergeMeasurements(facts, observations) {
  const result = structuredClone(facts);
  for (const observation of observations) {
    const index = result.findIndex(row => row.kind === observation.kind && stable(row.key) === stable(observation.key));
    if (index < 0) { result.push(observation); continue; }
    const previous = result[index], refs = [...(previous.refs ?? []), ...(observation.refs ?? [])];
    const left = previous.value ?? previous.partial ?? {}, right = observation.value ?? observation.partial ?? {};
    if (previous.state !== 'conflict' && observation.state !== 'conflict' && !partialsDisagree(left, right)) {
      const complete = [previous, observation].find(row => row.state === 'known');
      result[index] = complete ? { ...complete, refs } : { ...previous, partial: { ...left, ...right }, refs };
    } else result[index] = { kind: observation.kind, key: observation.key, state: 'conflict', value: null,
      source: 'automatic', reason: 'independent_companion_observations', refs };
  }
  return result;
}

function measurement(room, input) {
  const { factKind: kind, key, value } = input.data;
  const incomplete = input.missing.length > 0 || value == null;
  const refs = sourceEvidence(room, input);
  return { kind, key: structuredClone(key), source: 'automatic', refs,
    ...(incomplete ? { state: 'unknown', value: null, partial: value == null ? null : structuredClone(value),
      reason: kind === 'battle.result' && input.missing.includes('ghost') ? 'battle_ghost_unobserved' : 'automatic_observation_incomplete' }
      : { state: 'known', value: structuredClone(value) }) };
}

function queryBoundary(room, boundary) {
  if (boundary.sourceInputs === null || !Array.isArray(boundary.sourceInputs))
    return { pool: null, diagnostics: ['canonical_source_inputs_unavailable'] };
  const snapshots = boundary.sourceInputs.filter(input => input.kind === 'snapshot');
  const admission = boundary.selectedSnapshotAdmission;
  let pool = null;
  if (admission) {
    const selected = snapshots.filter(input => input.origin.source.kind === 'sealed_snapshot'
      && input.origin.source.documentHash === admission.document.documentHash);
    if (selected.length !== 1 || selected[0].authority !== 'automatic')
      return { pool: null, diagnostics: ['canonical_snapshot_selection_invalid'] };
    // Dereference only the authenticated physical protocol body. This is not
    // legacy source parsing, and never falls back to a stored/computed pool.
    const snapshot = selected[0].data;
    if (!isDeepStrictEqual(snapshot, sourceValue(room, selected[0].origin)))
      return { pool: null, diagnostics: ['canonical_snapshot_original_mismatch'] };
    if (!sameScope(snapshot, boundary.scope) || snapshot.digest !== admission.digest
      || snapshot.contextRevision !== admission.contextRevision
      || stable(snapshot.sourceWatermarks) !== stable(admission.sourceWatermarks))
      return { pool: null, diagnostics: ['canonical_snapshot_admission_mismatch'] };
    const observedRoom = { ...room, roster: { ...room.roster, players: admission.players } };
    pool = extractAutomaticFactPool(observedRoom, snapshot, { getVerifiedCardCatalog: boundary.getVerifiedCardCatalog });
  } else if (snapshots.length) return { pool: null, diagnostics: ['canonical_snapshot_admission_missing'] };
  const measurements = boundary.sourceInputs.filter(input => input.kind === 'physical-measurement');
  if (measurements.some(input => input.authority !== 'automatic' || input.origin.source.kind !== 'direct_companion'))
    return { pool: null, diagnostics: ['canonical_direct_measurement_origin_invalid'] };
  const direct = measurements.map(input => measurement(room, input));
  if (!pool && !direct.length) return { pool: null, diagnostics: ['canonical_automatic_measurements_missing'] };
  pool ??= { scope: boundary.scope, snapshotDigest: '', sourceWatermarks: {}, facts: [] };
  return { pool: { ...pool, facts: mergeMeasurements(pool.facts, direct) }, diagnostics: [] };
}

function resolved(room) {
  const selected = observationInputs(room, observationScope(room));
  const boundary = selected.value;
  if (!boundary) return { pool: null, diagnostics: selected.diagnostics.map(row => row.code) };
  const cacheable = Object.isFrozen(boundary) && Object.isFrozen(boundary.sourceInputs)
    && (boundary.selectedSnapshotAdmission === null || Object.isFrozen(boundary.selectedSnapshotAdmission));
  const previous = cacheable ? cache.get(boundary) : null;
  if (previous) return previous;
  let result;
  try { result = queryBoundary(room, boundary); }
  catch { result = { pool: null, diagnostics: ['canonical_automatic_measurement_invalid'] }; }
  const value = immutable(result);
  if (cacheable) cache.set(boundary, value);
  return value;
}

/** Automatic-only, before any current human claim priority or review withdrawal.
 * Only immutable selected RAM inputs are cached; no pool is saved in O/JSON. */
export const automaticFactPool = room => resolved(room).pool;
export const automaticFactDiagnostics = room => resolved(room).diagnostics;

/** Hash-only original protocol material. Historical automatic builders wrote
 * this literal Outcome.source into the signed facts domain. Operational reads
 * use automaticFactPool instead; no original typed body or proof is changed. */
export function automaticFactSignatureMaterial(room) {
  const pool = automaticFactPool(room);
  if (pool === null) return null;
  const original = structuredClone(pool);
  for (const fact of original.facts) {
    fact.source = 'ingest_auto';
    // Only these two generated reference labels belonged to the historical hash domain.
    for (const ref of fact.refs) {
      if (ref.source === 'automatic') ref.source = fact.source;
      if (ref.authority === 'automatic') ref.authority = fact.source;
    }
  }
  return original;
}
