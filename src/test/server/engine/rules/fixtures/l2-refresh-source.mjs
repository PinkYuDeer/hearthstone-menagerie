/** L2 example: a new source and its fact need no kernel or built-in catalog edits. */
import { createSourceCatalog, BETA_SOURCE_CATALOG } from '#server/engine/rules/index.mjs';

const claimKind = 'player.refresh';
export function validateRefreshCount(value) {
  if (typeof value?.playerId !== 'string' || !Number.isSafeInteger(value.count) || value.count < 0)
    throw new TypeError('Refresh count requires a player and nonnegative integer');
  return { playerId: value.playerId, count: value.count };
}
export function readRefreshFact(room, key) {
  const value = (room.refreshes ?? []).find(row => row.playerId === key.playerId);
  return value ? { state: 'known', value: validateRefreshCount(value), source: 'refresh-source' }
    : { state: 'unknown', value: null, source: null };
}
export function produceRefresh(events) {
  const refreshes = events.map(event => {
    if (event.kind !== 'refresh_count') throw new TypeError('Unsupported refresh event');
    return validateRefreshCount(event.payload);
  });
  return { refreshes, claims: refreshes.map(value => ({ kind: claimKind, value })) };
}
export function createRefreshReader(summary) {
  return {
    claims(kind) {
      if (kind !== claimKind) throw new RangeError('Unknown refresh claim');
      return structuredClone((summary.claims ?? []).filter(claim => claim.kind === kind));
    },
    section(name) {
      if (name !== 'refreshes') throw new RangeError('Unknown refresh section');
      return structuredClone(summary.refreshes ?? []);
    },
  };
}
export const L2_SOURCE_CATALOG = createSourceCatalog({
  manual: [...BETA_SOURCE_CATALOG.manual, { formKey: 'refresh-count', validate: validateRefreshCount,
    readers: [readRefreshFact], sites: ['beta', 'l2-site'] }],
  ingest: [...BETA_SOURCE_CATALOG.ingest, { producer: { produce: produceRefresh, claimKinds: [claimKind] },
    read: createRefreshReader, readers: [readRefreshFact], claimKinds: [claimKind], sections: ['refreshes'], sites: ['beta', 'l2-site'] }],
});
