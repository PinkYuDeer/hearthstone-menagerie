/** Durable inputs only. Live projection fields belong to the executor's RAM view. */
export const ROOT_RECORD_FIELDS = Object.freeze([
  'id', 'meta', 'roster',
  'revision', 'roundNumber', 'phase', 'players', 'god',
]);

/** Select the confirmed game shown by a finished room, never a live score preview. */
export const confirmedRound = room => (room?.rounds ?? [])
  .find(round => round.number === room?.roundNumber && round.confirmedAt) ?? null;

export function persistentRoom(room) {
  const fields = [...ROOT_RECORD_FIELDS, 'rounds'];
  return structuredClone({
    ...Object.fromEntries(fields.filter(key => Object.hasOwn(room, key)).map(key => [key, room[key]])),
    current: { records: room.current.records },
  });
}
