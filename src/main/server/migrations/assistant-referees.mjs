/** Explicitly confirmed historical participation, lost when the old presence
 * timeout removed auxiliary referees from an already finished room. */
export const CONFIRMED_ASSISTANT_REFEREES = Object.freeze([
  Object.freeze({ roomId: '075e8ee3-5c5e-4149-8711-2a5f50ee88df', roomCode: 'L5QYYK', name: 'MMM#5212' }),
  Object.freeze({ roomId: '1310dbf6-363c-403e-b6ac-3ecb50604b40', roomCode: 'BAYC6V', name: '唛唛唛朴#5320' }),
]);

export function restoreKnownAssistantReferees(room) {
  const confirmed = CONFIRMED_ASSISTANT_REFEREES.find(item => item.roomId === room?.id && item.roomCode === room.joinCode);
  if (!confirmed) return false;
  const before = JSON.stringify([room.rounds, room.current?.referees]);
  for (const round of room.rounds ?? []) {
    if (!round.confirmedAt || !round.godResult) continue;
    const name = round.godResult.judgeName ?? room.god?.name ?? room.judgeName;
    const primary = room.judges?.find(judge => judge.name === name);
    const helper = room.judges?.find(judge => judge.name === confirmed.name);
    round.referees ??= [];
    if (!round.referees.some(referee => referee.name === name)) round.referees.unshift({
      id: primary?.id ?? `historical-god-${room.id}`, name, role: 'god',
      joinedAt: primary?.joinedAt ?? room.createdAt,
    });
    if (!round.referees.some(referee => referee.name === confirmed.name)) round.referees.push({
      id: helper?.id ?? `historical-assistant-${room.id}`, name: confirmed.name, role: 'auxiliary',
      joinedAt: helper?.joinedAt ?? room.createdAt,
    });
  }
  if (room.phase === 'finished' && room.current) {
    const last = room.rounds?.find(round => round.number === room.roundNumber && round.confirmedAt);
    if (last?.referees) room.current.referees = structuredClone(last.referees);
  }
  return before !== JSON.stringify([room.rounds, room.current?.referees]);
}
