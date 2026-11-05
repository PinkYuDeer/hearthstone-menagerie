import { createHash } from 'node:crypto';

// Shared by ingest and the website's private cache. The wire snapshot and its
// digest stay unchanged; SQLite stores immutable round/issue chunks plus a
// small manifest. Never use this manifest as a public room projection.
const canonicalCache = new WeakMap(), chunkCache = new WeakMap();
const hashText = text => createHash('sha256').update(text).digest('hex');
const indexKey = key => /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295;
const corrupt = () => { throw new Error('rule_snapshot_storage_corrupt'); };

/** Byte-identical to store.canonicalJson, memoizing frozen immutable subtrees. */
export function canonicalRuleSnapshot(value) {
  if (value === null) return 'null';
  if (typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)
        || !['string', 'boolean', 'number'].includes(typeof value)) corrupt();
    return JSON.stringify(value);
  }
  let json = Object.isFrozen(value) ? canonicalCache.get(value) : null;
  if (json) return json;
  if (Array.isArray(value)) json = `[${value.map(canonicalRuleSnapshot).join(',')}]`;
  else {
    const keys = Object.keys(value), indices = keys.filter(indexKey), names = keys.filter(key => !indexKey(key)).sort();
    json = `{${[...indices, ...names].map(key => `${JSON.stringify(key)}:${canonicalRuleSnapshot(value[key])}`).join(',')}}`;
  }
  if (Object.isFrozen(value)) canonicalCache.set(value, json);
  return json;
}

export const ruleSnapshotContentHash = value => hashText(canonicalRuleSnapshot(value));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
};

/** Returns {json,chunks}; chunks contain {digest,json}. Reused frozen rounds
 * reuse both serialization and hashes, so only dirty rounds create new chunks. */
export function encodeRuleSnapshotManifest(snapshot) {
  const chunks = new Map();
  const chunk = value => {
    let result = Object.isFrozen(value) ? chunkCache.get(value) : null;
    if (!result) {
      const json = canonicalRuleSnapshot(value); result = { digest: hashText(json), json };
      if (Object.isFrozen(value)) chunkCache.set(value, result);
    }
    chunks.set(result.digest, result); return result.digest;
  };
  const issues = values => {
    const groups = new Map();
    for (const value of values) {
      const key = JSON.stringify([value.sourceId ?? null, value.round ?? null]), group = groups.get(key) ?? [];
      group.push(value); groups.set(key, group);
    }
    return [...groups.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, group]) => chunk(freeze(group)));
  };
  const { sources, missing, conflicts, ...header } = snapshot;
  const manifest = { storageVersion: 1, header,
    sources: sources.map(({ rounds, ...source }) => ({ ...source, roundChunks: rounds.map(chunk) })),
    missingChunks: issues(missing), conflictChunks: issues(conflicts) };
  return { json: canonicalRuleSnapshot(manifest), chunks: [...chunks.values()] };
}

/** Reads only the chunks named by this immutable manifest. It never looks up
 * a room's latest head or asks SourceReducer to reproduce an old snapshot. */
export function decodeRuleSnapshotManifest(json, readChunk) {
  const manifest = typeof json === 'string' ? JSON.parse(json) : json;
  // The initial full-payload format remains readable during schema rollout.
  if (manifest?.storageVersion === undefined) return freeze(manifest);
  if (manifest.storageVersion !== 1 || !manifest.header || !Array.isArray(manifest.sources)
      || !Array.isArray(manifest.missingChunks) || !Array.isArray(manifest.conflictChunks)) corrupt();
  const loaded = new Map();
  const chunk = digest => {
    if (!/^[a-f0-9]{64}$/.test(digest ?? '')) corrupt();
    if (!loaded.has(digest)) {
      const value = readChunk(digest);
      if (typeof value !== 'string' || hashText(value) !== digest) corrupt();
      loaded.set(digest, JSON.parse(value));
    }
    return loaded.get(digest);
  };
  const issues = refs => refs.flatMap(ref => {
    const value = chunk(ref); if (!Array.isArray(value)) corrupt(); return value;
  }).sort((a, b) => { const x = canonicalRuleSnapshot(a), y = canonicalRuleSnapshot(b); return x < y ? -1 : x > y ? 1 : 0; });
  return freeze({ ...manifest.header, sources: manifest.sources.map(({ roundChunks, ...source }) => {
    if (!Array.isArray(roundChunks)) corrupt(); return { ...source, rounds: roundChunks.map(chunk) };
  }), missing: issues(manifest.missingChunks), conflicts: issues(manifest.conflictChunks) });
}

/** A transaction-local SQLite adapter. The caller owns BEGIN/COMMIT/ROLLBACK. */
export function createRuleSnapshotChunkStore({ db, prefix = 'rule_snapshot' } = {}) {
  if (!db || !/^[a-z][a-z0-9_]*$/.test(prefix)) throw new TypeError('invalid_rule_snapshot_chunk_store');
  const table = `${prefix}_chunks`;
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}(digest TEXT PRIMARY KEY,payload_json TEXT NOT NULL)`);
  const insert = db.prepare(`INSERT OR IGNORE INTO ${table}(digest,payload_json) VALUES(?,?)`);
  const read = db.prepare(`SELECT payload_json FROM ${table} WHERE digest=?`);
  return {
    encode(snapshot) {
      const result = encodeRuleSnapshotManifest(snapshot); let inserted = 0;
      for (const chunk of result.chunks) inserted += Number(insert.run(chunk.digest, chunk.json).changes);
      return { json: result.json, insertedChunks: inserted, referencedChunks: result.chunks.length };
    },
    decode(json) { return decodeRuleSnapshotManifest(json, digest => read.get(digest)?.payload_json); },
  };
}
