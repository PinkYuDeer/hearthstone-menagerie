/** L2 example: a new manual form and its fact need no kernel or built-in catalog edits. */
import { createSourceCatalog, BETA_SOURCE_CATALOG } from '#server/engine/rules/index.mjs';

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
export const L2_SOURCE_CATALOG = createSourceCatalog({
  manual: [...BETA_SOURCE_CATALOG.manual, { formKey: 'refresh-count', validate: validateRefreshCount,
    readers: [readRefreshFact], sites: ['beta', 'l2-site'] }],
});
