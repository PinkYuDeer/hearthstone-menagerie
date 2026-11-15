import { factRecordRows, factInput, eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
/** Private source state never changes the authority of an unmarked manual or
 * historical record. A marked record is effective only while explicitly active. */
export function isEffectiveCombatRecord(record) {
  return !!record && (record.ingestCombat == null || record.ingestCombat.state === 'active');
}

export const isEffectiveCombatEvent = isEffectiveCombatRecord;

/** Write-side identity and ownership use every source-active raw registration,
 * including a later death that is currently suppressed by an earlier record. */
export function sourceActiveCombatEvents(room) {
  return factRecordRows(room, 'combatEvents')
    .filter(row => isEffectiveCombatRecord(row.review ?? row.observation ?? row.claim)).map(factInput);
}

const combatRound = value => {
  const round = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(round) && round >= 1 && round <= 100 ? round : null;
};

/** A confirmed scalar predates ownership metadata in saved manual rooms.
 * Preserve that authority; a coincidentally equal accepted ingest fact does not
 * establish who wrote it. Blast-derived timings must not feed back into combat. */
export function combatEliminationTiming(room, playerId) {
  const value = eliminationValues(room)[playerId], round = combatRound(value);
  if (round == null) return null;
  // Frozen pre-cutover archive field (table B delete class). Only a confirmed
  // archive round may use blast-derived authority; live rooms read records only.
  if (room.current?.confirmedAt && room.current.pufferfishAutomaticEliminations?.[playerId] === value)
    return { round, authority: 'derived' };
  const facts = room.current.records.facts;
  if (facts.eliminationRounds[playerId] != null) return { round, authority: 'human' };
  const ledger = room.observationInputs?.automatic.ingestSettlementLedger;
  const owner = sameCombatScope(ledger?.scope, combatScope(room)) ? ledger.ownership?.eliminations?.[playerId] : null;
  return { round, authority: owner?.authority === 'ingest_auto' ? 'ingest_auto' : 'human' };
}

/** D5: an explicit human death time rules out lethal registrations at another
 * time. Invalid persisted rounds still reach their original validators. */
export function consistentCombatDeath(room, event) {
  const round = combatRound(event.gameRound), timing = combatEliminationTiming(room, event.victimId);
  return event.lethal === false || round == null || timing?.authority !== 'human' || round === timing.round;
}

/** A player can die once. Later registrations remain raw audit records, while
 * ghost fights grant neither a real kill nor damage/survival rule facts.
 * Recompute from current source state so withdrawal restores the next record.
 * Same-round attribution conflicts stay available for their existing review. */
export function effectiveCombatEvents(room) {
  const events = sourceActiveCombatEvents(room), rounds = new Map();
  for (const event of events) {
    const round = combatRound(event.gameRound);
    // Malformed saved rounds must reach their original validators, not vanish.
    if (round == null) continue;
    if (!rounds.has(round)) rounds.set(round, []);
    rounds.get(round).push(event);
  }
  const dead = new Set(), suppressed = new Set();
  const eliminatedBefore = (playerId, round) => {
    const timing = combatEliminationTiming(room, playerId);
    return dead.has(playerId) || timing && timing.authority !== 'derived' && timing.round < round;
  };
  for (const [round, batch] of [...rounds].sort(([left], [right]) => left - right)) {
    const deaths = [];
    for (const event of batch) {
      if (!consistentCombatDeath(room, event) || eliminatedBefore(event.killerId, round)
        || eliminatedBefore(event.victimId, round)) suppressed.add(event);
      else if (event.lethal !== false && event.victimId != null) deaths.push(event.victimId);
    }
    // Only an earlier round can make a combatant a ghost. A ghost kill cannot
    // establish another death; same-round mutual kills retain their sources.
    for (const victimId of deaths) dead.add(victimId);
  }
  return events.filter(event => !suppressed.has(event));
}

export const combatScope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.records.observations.attempt?.id ?? room.current?.records.observations.scope?.attemptId ?? null,
  gameUuid: room.current?.records.observations.scope?.roomRound === room.roundNumber
    ? room.current.records.observations.scope.gameUuid ?? null : null });
export const sameCombatScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);

/** Server-owned scope status; callers still apply their viewer permissions. */
export function currentCombatVerdict(room, request, metric = null) {
  const data = room?.observationInputs?.automatic.ingestCombatLedger, id = typeof request === 'string' ? request : request?.id;
  if (!data || !sameCombatScope(data.scope, combatScope(room))) return null;
  const rows = (data.evaluations ?? []).filter(item => item.requestId === id && (metric === null || item.metric === metric));
  return rows.length === 1 ? rows[0].verdict : null;
}

