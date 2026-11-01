/** Private source state never changes the authority of an unmarked manual or
 * historical record. A marked record is effective only while explicitly active. */
export function isEffectiveCombatRecord(record) {
  return !!record && (record.ingestCombat == null || record.ingestCombat.state === 'active');
}

export const isEffectiveCombatEvent = isEffectiveCombatRecord;

export function effectiveCombatEvents(room) {
  return (room?.current?.combatEvents ?? []).filter(isEffectiveCombatRecord);
}

export const combatScope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null });
export const sameCombatScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);

/** Server-owned scope status; callers still apply their viewer permissions. */
export function currentCombatVerdict(room, request, metric = null) {
  const data = room?.current?.ingestCombatLedger, id = typeof request === 'string' ? request : request?.id;
  if (!data || !sameCombatScope(data.scope, combatScope(room))) return null;
  const rows = (data.evaluations ?? []).filter(item => item.requestId === id && (metric === null || item.metric === metric));
  return rows.length === 1 ? rows[0].verdict : null;
}

