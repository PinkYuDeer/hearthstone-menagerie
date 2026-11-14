const conflicts = room => room?.current?.ruleProjection?.lifecycle?.physicalConflicts ?? [];
const scope = room => [room.id, room.roundNumber, room.current?.companionAttemptId ?? null,
  room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null];
const identity = (room, { registrations, ...conflict }) => JSON.stringify([scope(room), conflict]);

/** Called only after the room transaction has committed. Sources are diagnostic data, not deduplication keys. */
export function logNewPhysicalConflicts(beforeRooms, afterRooms) {
  for (const room of Object.values(afterRooms)) {
    const previous = beforeRooms[room.id];
    const seen = new Set(previous ? conflicts(previous).map(conflict => identity(previous, conflict)) : []);
    for (const conflict of conflicts(room)) {
      const key = identity(room, conflict);
      if (seen.has(key)) continue;
      seen.add(key);
      console.error('[room.physical_conflict]', JSON.stringify({ roomId: room.id, roomRound: room.roundNumber,
        attemptId: room.current?.companionAttemptId ?? null, gameUuid: scope(room)[3], ...conflict }));
    }
  }
}
