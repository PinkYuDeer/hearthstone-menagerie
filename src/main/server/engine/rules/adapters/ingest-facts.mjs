import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import { createHash } from 'node:crypto';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { known, unknown, conflict, roomScope, sameScope, canonicalFactKey, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const stable = value => JSON.stringify(canonicalFactKey(value));
const currentPool = room => sameScope(room.current?.ingestFactPool?.scope, roomScope(room))
  ? room.current.ingestFactPool : null;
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
const partialsDisagree = (left, right) => Object.entries(left).some(([name, value]) =>
  Object.hasOwn(right, name) && stable(value) !== stable(right[name]));

/** Every extractor belongs to its single fact definition. No animal dispatch or
 * accepted business conclusions enter this generic, server-private pool. */
export function buildIngestFactPool(room, snapshot, options = {}) {
  const facts = [];
  for (const fact of FACT_DEFINITIONS.filter(row => row.automatic)) {
    const groups = new Map();
    for (const observation of fact.automatic.extract(room, snapshot, options)) {
      const key = fact.manual.validateKey(room, observation.key);
      const value = observation.state === 'known' ? fact.manual.validate(room, { key, value: observation.value }).value : null;
      const id = stable(key), group = groups.get(id) ?? [];
      group.push({ ...observation, key, value }); groups.set(id, group);
    }
    for (const observations of groups.values()) {
      // A forecast can change within recruit. An observed combat-start fact is
      // immutable: a later incomplete result cannot erase that earlier proof.
      const latest = fact.automatic.latestPerSource ? observations.filter(row => !observations
        .some(other => other.sourceId === row.sourceId && other.seq > row.seq)) : observations;
      const reliable = latest.filter(row => row.state === 'known');
      const refs = uniqueRefs(latest.flatMap(row => row.refs.map(ref => ({ ...ref, kind: fact.kind, key: row.key }))));
      const partials = latest.filter(row => row.partial);
      const incompatiblePartial = partials.some((row, index) => reliable.some(complete => partialsDisagree(row.partial, complete.value))
        || partials.slice(index + 1).some(other => partialsDisagree(row.partial, other.partial)));
      const outcome = incompatiblePartial || latest.some(row => row.state === 'conflict') || new Set(reliable.map(row => stable(row.value))).size > 1
        ? conflict('independent_automatic_values', 'ingest_auto') : reliable.length ? known(reliable[0].value, 'ingest_auto')
          : unknown(latest[0].reason ?? 'automatic_observation_incomplete', 'ingest_auto');
      facts.push({ kind: fact.kind, key: observations[0].key, ...outcome, refs });
    }
  }
  return { scope: roomScope(room), snapshotDigest: snapshot.digest, contextRevision: snapshot.contextRevision,
    sourceWatermarks: structuredClone(snapshot.sourceWatermarks), facts };
}

/** The caller pins the latest cache seal. Local checks also prevent lower
 * context revisions or source watermarks from rolling observations backwards. */
export function ingestFactSnapshotIsStale(room, snapshot) {
  const previous = currentPool(room);
  return !!previous && (snapshot.contextRevision < previous.contextRevision
    || Object.entries(snapshot.sourceWatermarks).some(([source, seq]) => seq < (previous.sourceWatermarks[source] ?? 0)));
}

export const hasIngestFactPool = (room, fact) => !!fact.automatic && !!currentPool(room);
export const ingestFactKeys = (room, fact) => hasIngestFactPool(room, fact)
  ? currentPool(room).facts.filter(row => row.kind === fact.kind).map(row => row.key) : [];

export function readIngestFact(room, fact, query) {
  if (!hasIngestFactPool(room, fact)) return null;
  if (!completeKey(fact, query)) return unknown('automatic_coordinates_required', 'ingest_auto');
  const key = coordinates(fact, query);
  if (withdrawnObservation(room, fact, key)) return unknown('automatic_observation_withdrawn', 'human');
  const row = currentPool(room).facts.find(row => row.kind === fact.kind && stable(row.key) === stable(key));
  if (!row) return unknown('automatic_fact_missing', 'ingest_auto');
  const { kind: _kind, key: _key, ...outcome } = row;
  return { ...outcome, value: outcome.state === 'known' ? fact.manual.project(row.value, key, query) : null };
}
