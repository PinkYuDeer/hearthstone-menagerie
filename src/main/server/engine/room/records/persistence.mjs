/** Durable inputs only. Live projection fields belong to the executor's RAM view. */
export const ROOT_RECORD_FIELDS = Object.freeze([
  'id', 'title', 'joinCode', 'judgeName', 'judgeSessionToken', 'plannedRounds', 'baseScores',
  'orderBasis', 'revision', 'roundNumber', 'phase', 'createdAt', 'players', 'formerPlayers', 'judges', 'god',
  'seatHistory', 'offlineDepartures', 'lastMembershipChange', 'lastJudgeChange', 'hostPlayerName', 'settings',
  'betaTest', 'liveTest', 'demo', 'tutorial',
]);

export function persistentRoom(room) {
  // Finished-room restoration moves to frozen results in the next task-4 segment.
  if (room.phase === 'finished') return structuredClone(room);
  const fields = [...ROOT_RECORD_FIELDS, 'rounds', 'betaGameAttempts'];
  return structuredClone({
    ...Object.fromEntries(fields.filter(key => Object.hasOwn(room, key)).map(key => [key, room[key]])),
    current: { records: room.current.records },
  });
}
