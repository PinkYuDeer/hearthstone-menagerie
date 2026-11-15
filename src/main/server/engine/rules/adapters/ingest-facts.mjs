import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { known, unknown, conflict, roomScope, canonicalFactKey, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const stable = value => JSON.stringify(canonicalFactKey(value));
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
