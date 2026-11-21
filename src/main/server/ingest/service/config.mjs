import { resolve } from 'node:path';
import { dataPath } from '#server/paths.mjs';
import { DEFAULT_INGEST_BODY_BYTES, MAX_INGEST_BODY_BYTES } from "#server/ingest/integration/ingest-body-limits.mjs";

function integer(value, fallback, min, max) {
  if (value == null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error('Invalid ingest numeric configuration');
  return parsed;
}
export function loadIngestConfig(env = process.env, { cwd = process.cwd() } = {}) {
  return {
    databasePath: resolve(cwd, env.ZOO_INGEST_DATABASE || dataPath('ingest/ingest.sqlite')),
    maxBodyBytes: integer(env.ZOO_INGEST_MAX_BODY_BYTES, DEFAULT_INGEST_BODY_BYTES, 1024, MAX_INGEST_BODY_BYTES),
    maxEvents: integer(env.ZOO_INGEST_MAX_EVENTS, 1024, 1, 1024),
    // Room membership is re-resolved at most this often per capture; an
    // archive toggle invalidates every cached resolution immediately.
    resolveCacheMs: integer(env.ZOO_INGEST_RESOLVE_CACHE_MS, 2000, 0, 60_000),
    pairingTtlMs: 5 * 60_000, sessionTtlMs: 60 * 60_000, heartbeatMs: 15_000,
    archiveMaxRawBytes: integer(env.ZOO_INGEST_ARCHIVE_RAW_LIMIT, 1024 ** 3, 1024, 4 * 1024 ** 3),
    archiveMaxCompressedBytes: integer(env.ZOO_INGEST_ARCHIVE_COMPRESSED_LIMIT, 128 * 1024 ** 2, 1024, 1024 ** 3),
    archiveRoomMaxBytes: integer(env.ZOO_INGEST_ARCHIVE_ROOM_LIMIT, 1024 ** 3, 1024, 8 * 1024 ** 3),
  };
}
