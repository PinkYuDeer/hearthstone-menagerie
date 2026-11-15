import { observationFactPool } from '#server/engine/rules/shared/observation-inputs.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import { createHash } from 'node:crypto';
import { unknown, roomScope, sameScope, canonicalFactKey, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const stable = value => JSON.stringify(canonicalFactKey(value));
const currentPool = room => observationFactPool(room, roomScope(room)).value;
const completeKey = (fact, key) => Object.keys(fact.manual.fields.key).every(name => key[name] != null);
const coordinates = (fact, key) => Object.fromEntries(Object.keys(fact.manual.fields.key).map(name => [name, key[name]]));
const observationData = value => Array.isArray(value) ? value.map(observationData)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['snapshotDigest', 'snapshotId'].includes(key)).map(([key, child]) => [key, observationData(child)])) : value;
/** A source decision follows the physical coordinate and original event, not
 * unrelated changes to the full-upload seal carrying that same observation. */
export function ingestObservationDigest(row) {
  return createHash('sha256').update(stable({ kind: row.kind, key: row.key, state: row.state,
    value: row.value ?? null, partial: row.partial ?? null,
    refs: uniqueRefs((row.refs ?? []).map(observationData)) })).digest('hex');
}
const withdrawnObservation = (room, fact, key) => {
  const observed = currentPool(room)?.facts.find(row => row.kind === fact.kind && stable(row.key) === stable(key));
  if (!observed) return false;
  const digest = ingestObservationDigest(observed);
  const decision = (decisionRecords(room)?.observationReviews?.ingestReviewDecisions ?? []).findLast(row => row.kind === fact.kind
    && sameScope(row.scope, roomScope(room)) && stable(row.key) === stable(key)
    && row.observationDigest === digest);
  return decision?.decision === 'withdraw';
};

/** The caller pins the latest cache seal. Local checks also prevent lower
 * context revisions or source watermarks from rolling observations backwards. */
export function ingestFactSnapshotIsStale(room, snapshot) {
  const previous = currentPool(room);
  return !!previous && (previous.contextRevision !== undefined && snapshot.contextRevision < previous.contextRevision
    || Object.entries(snapshot.sourceWatermarks).some(([source, seq]) => seq < (previous.sourceWatermarks[source] ?? 0)));
}

export const hasIngestFactPool = (room, fact) => !!fact.automatic && !!currentPool(room);
export const ingestFactKeys = (room, fact) => {
  const pool = fact.automatic ? currentPool(room) : null;
  return pool ? pool.facts.filter(row => row.kind === fact.kind).map(row => row.key) : [];
};

export function readIngestFact(room, fact, query) {
  const pool = fact.automatic ? currentPool(room) : null;
  if (!pool) return null;
  if (!completeKey(fact, query)) return unknown('automatic_coordinates_required', 'ingest_auto');
  const key = coordinates(fact, query);
  if (withdrawnObservation(room, fact, key)) return unknown('automatic_observation_withdrawn', 'human');
  const row = pool.facts.find(row => row.kind === fact.kind && stable(row.key) === stable(key));
  if (!row) return unknown('automatic_fact_missing', 'ingest_auto');
  const { kind: _kind, key: _key, ...outcome } = row;
  return { ...outcome, value: outcome.state === 'known' ? fact.manual.project(row.value, key, query) : null };
}
