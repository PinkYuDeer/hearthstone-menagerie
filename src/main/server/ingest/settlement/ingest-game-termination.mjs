import { combatScope, sameCombatScope, combatRoster, combatAccepted as accepted,
  combatInteger as integer, combatHash, combatPrimary } from "#server/ingest/combat/ingest-combat-common.mjs";
import { randomUUID } from 'node:crypto';
import { validateIngestPangolinSnapshotScope } from '#server/ingest/rules/ingest-pangolin-rule.mjs';
import { isEffectiveCombatRecord, effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';

const hash = value => combatHash(JSON.parse(JSON.stringify(value)));

/** A future God binding is unnecessary only after all eight physical terminal
 * outcomes have been independently verified against current sealed facts.
 * Website phase, an incomplete ranking or one winner claim is insufficient. */
export function acceptedEarlyGameEnd(room, beforeRound) {
  if (room.workflowVersion !== 2 || room.roundNumber !== 1 || !integer(beforeRound)) return false;
  const data = room.current?.ingestSettlementLedger, proof = data?.proof, scope = combatScope(room);
  const ids = combatRoster(room).map(player => player.id), facts = data?.acceptedFacts;
  if (ids.length !== 8 || !scope.gameUuid || !sameCombatScope(data?.scope, scope) || !sameCombatScope(proof?.scope, scope)
    || !/^[a-f0-9]{64}$/.test(proof?.snapshotRef?.digest ?? '') || !facts || proof.conflicts?.length) return false;
  const ranks = new Map(), deaths = new Map();
  for (const playerId of ids) {
    const placement = facts.placements?.[playerId], elimination = facts.eliminations?.[playerId];
    if (!accepted(placement, scope, value => integer(value, 1, 8))) return false;
    if (room.current.rankings?.[placement.value - 1] !== playerId) return false;
    ranks.set(playerId, placement.value);
    if (placement.value > 1) {
      if (!accepted(elimination, scope, value => integer(value, 1, beforeRound - 1))) return false;
      deaths.set(playerId, elimination.value);
    }
    const outcomes = (proof.verifiedOutcomes ?? []).filter(item => item.playerId === playerId);
    if (!outcomes.length || outcomes.some(item => item.rank !== placement.value
      || placement.value > 1 && item.eliminationRound !== elimination.value || !item.evidenceRefs?.length)) return false;
  }
  if (new Set(ranks.values()).size !== 8) return false;
  const second = ids.find(id => ranks.get(id) === 2), terminalRound = deaths.get(second);
  if (!integer(terminalRound, 1, beforeRound - 1) || [...deaths.values()].some(round => round > terminalRound)) return false;
  // A known later recruit boundary contradicts this supposed early ending.
  if (Object.entries(facts.roundStartBoards ?? {}).some(([round, record]) => Number(round) > terminalRound
    && ['accepted', 'conflict'].includes(record.status))) return false;
  return true;
}

/** Remember only authenticated source-local physical observations, never a
 * cached/expired game clock or the highest round of a skill declaration. */
export function observeEarlyGameEndBoundaries(room, snapshot) {
  if (!snapshot || validateIngestPangolinSnapshotScope(room, snapshot).length) return;
  const refs = [];
  for (const source of snapshot.sources) for (const round of source.rounds) {
    for (const section of ['boundaries', 'pairings', 'combatOpenings', 'combatResults'])
      for (const record of round.sections?.[section] ?? [])
        if (integer(round.round) && combatPrimary(room, snapshot, source, round, record)
          && !record.missing?.some(issue => ['phase:unknown', 'observedRound:mismatch'].includes(issue)))
          refs.push({ gameRound: round.round, eventId: record.proof.eventId, sourceId: source.sourceId });
  }
  const knownRound = Math.max(0, ...refs.map(row => row.gameRound));
  room.current.earlyGameEndObservations = { scope: combatScope(room), knownRound,
    evidenceRefs: refs.filter(row => row.gameRound === knownRound).sort((a, b) => a.eventId.localeCompare(b.eventId)) };
  invalidateManualEarlyGameEnd(room);
}

/** Complete current human-owned canonical outcomes are a candidate, never an
 * automatic terminal proof. A separate, explicit judge action is required. */
export function manualEarlyGameEndCandidate(room, beforeRound = 9) {
  if (room.workflowVersion !== 2 || room.roundNumber !== 1 || !integer(beforeRound)
    || !['playing', 'postgame', 'settlement'].includes(room.phase)
    || !room.current?.god?.borrowedRoleId || room.current.god.boundPlayerId) return null;
  const scope = combatScope(room), data = room.current.ingestSettlementLedger;
  const ids = combatRoster(room).map(row => row.id), rankings = room.current.rankings;
  if (!scope.gameUuid || !sameCombatScope(data?.scope, scope) || ids.length !== 8
    || rankings?.length !== 8 || new Set(rankings).size !== 8 || rankings.some(id => !ids.includes(id))) return null;
  const ownership = data.ownership ?? {}, deaths = room.current.eliminationRounds ?? {};
  for (const [index, id] of rankings.entries()) {
    const placement = ownership.placements?.[id], slot = ownership.slots?.[index + 1];
    if (placement?.authority !== 'human' || placement.value !== index + 1
      || slot?.authority !== 'human' || slot.value !== id) return null;
    if (index > 0 && (!integer(deaths[id], 1, beforeRound - 1)
      || ownership.eliminations?.[id]?.authority !== 'human' || ownership.eliminations[id].value !== deaths[id])) return null;
  }
  const gameRound = deaths[rankings[1]];
  if (deaths[rankings[0]] != null || rankings.slice(1).some(id => deaths[id] > gameRound)) return null;
  const observed = room.current.earlyGameEndObservations;
  if (observed && (!sameCombatScope(observed.scope, scope) || observed.knownRound > gameRound)) return null;
  const facts = data.acceptedFacts ?? {};
  if (data.proof?.conflicts?.length || Object.entries(facts.roundStartBoards ?? {}).some(([round, row]) => Number(round) > gameRound
    && ['accepted', 'conflict'].includes(row.status))) return null;
  for (const id of ids) for (const [kind, expected] of [['placements', rankings.indexOf(id) + 1], ['eliminations', deaths[id]]]) {
    const fact = facts[kind]?.[id];
    if (fact && (fact.dispute || fact.status === 'conflict' || fact.status === 'accepted' && fact.value !== expected)) return null;
  }
  // Resolve deaths over the complete game before checking the human terminal.
  // Retained later ghost rows remain audit records, not terminal contradictions.
  const records = [...effectiveCombatEvents(room),
    ...['battleReports', 'damageReports', 'formalExecutionEvidence'].flatMap(field => room.current[field] ?? [])]
    .filter(row => isEffectiveCombatRecord(row) && !['withdrawn', 'rejected'].includes(row.status ?? row.verdict));
  if (records.some(row => Number(row.gameRound) > gameRound
    || row.lethal !== false && row.victimId === rankings[0]
    || row.lethal !== false && row.victimId && integer(deaths[row.victimId]) && row.gameRound !== deaths[row.victimId])) return null;
  const evidenceDigest = hash({ scope, rulesVersion: room.current.rulesVersion, roster: ids, rankings, deaths, ownership,
    generation: room.current.manualEarlyGameEndGeneration ?? 0,
    knownRound: observed?.knownRound ?? 0, borrowedRoleId: room.current.god.borrowedRoleId,
    godDeclarations: room.current.skills.filter(row => row.actorType === 'god').map(row =>
      Object.fromEntries(['id', 'status', 'playerId', 'roleId', 'ownerId', 'kind', 'payload'].map(key => [key, row[key]]))), records });
  return { gameRound, evidenceDigest };
}

export function manualEarlyGameEndAccepted(room) {
  const saved = room.current?.manualEarlyGameEnd, current = manualEarlyGameEndCandidate(room);
  return !!saved && saved.decision === 'confirm' && !saved.invalidatedAt && !!current
    && sameCombatScope(saved.scope, combatScope(room)) && saved.evidenceDigest === current.evidenceDigest;
}

export function godBindingNotRequired(room) {
  return acceptedEarlyGameEnd(room, 9) || manualEarlyGameEndAccepted(room);
}

export function invalidateManualEarlyGameEnd(room) {
  const saved = room.current?.manualEarlyGameEnd;
  if (saved?.decision !== 'confirm' || saved.invalidatedAt || manualEarlyGameEndAccepted(room)) return;
  saved.invalidatedAt = new Date().toISOString(); saved.invalidatedReason = 'early_game_end_dependencies_changed';
  room.current.manualEarlyGameEndGeneration = (room.current.manualEarlyGameEndGeneration ?? 0) + 1;
  (room.current.manualEarlyGameEndHistory ??= []).push({ ...structuredClone(saved), decision: 'invalidated' });
}

export function reviewManualEarlyGameEnd(room, payload, actor, fail) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'decision', 'gameRound', 'evidenceDigest', 'confirmedComplete', 'note'].includes(key)))
    fail('提前终局确认不接受额外字段', 400);
  if (!['confirm', 'withdraw'].includes(payload.decision) || (payload.note !== undefined && typeof payload.note !== 'string')
    || payload.note?.length > 500) fail('请选择确认或撤回，说明最多500字', 400);
  const current = manualEarlyGameEndCandidate(room);
  if (!current || payload.evidenceDigest !== current.evidenceDigest || payload.gameRound !== current.gameRound)
    fail('本局终点或事实已更新，请刷新后重新核对', 409);
  if (payload.decision === 'confirm' && payload.confirmedComplete !== true)
    fail('请明确确认八人真实终局和全部淘汰回合已完整核对', 400);
  const previous = room.current.manualEarlyGameEnd;
  if (previous && !previous.invalidatedAt && previous.evidenceDigest === current.evidenceDigest
    && previous.decision === payload.decision && previous.note === (payload.note ?? '').trim()) return;
  const saved = { id: randomUUID(), authority: 'human', scope: combatScope(room), ...current, decision: payload.decision,
    note: (payload.note ?? '').trim(), reviewedAt: new Date().toISOString(), reviewedBy: { name: actor.name, role: actor.role } };
  room.current.manualEarlyGameEnd = saved;
  (room.current.manualEarlyGameEndHistory ??= []).push(structuredClone(saved));
  if (payload.decision === 'withdraw') room.current.manualEarlyGameEndGeneration = (room.current.manualEarlyGameEndGeneration ?? 0) + 1;
}
