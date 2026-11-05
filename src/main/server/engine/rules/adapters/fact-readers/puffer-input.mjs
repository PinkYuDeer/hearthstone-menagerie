/** Qualify real lethal boundaries without consulting pufferfish's derived state. */
import { known, unknown, conflict, integer, roundNumber, keyObject, human,
  roomScope, canonicalOwner, acceptedFact, rosterKeys, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { combatEliminationTiming, sourceActiveCombatEvents, consistentCombatDeath } from '#server/ingest/combat/ingest-combat-state.mjs';

const retired = row => row.withdrawn || ['withdrawn', 'revoked', 'rejected', 'superseded'].includes(row.status);
const disputed = row => ['conflict', 'suspended'].includes(row.status) || row.currentIngestEvidence?.state === 'conflict';
const pending = row => row.status === 'pending' || row.currentIngestEvidence?.state === 'pending_evidence';
const ref = (row, collection = 'combatEvents') => ({ kind: 'puffer.input', source: human(row) ? 'human' : collection,
  identity: { [collection === 'combatEvents' ? 'eventId' : 'reportId']: row.id },
  key: { id: row.id, victimId: row.victimId, gameRound: roundNumber(row.gameRound) },
  ...(row.ingestPufferfishTrigger?.evidenceRefs ? { evidenceRefs: row.ingestPufferfishTrigger.evidenceRefs } : {}) });
const finish = (outcome, refs) => ({ ...outcome, refs: uniqueRefs(refs) });
const validOrder = (value, ids) => Array.isArray(value) && value.length === ids.length
  && new Set(value).size === ids.length && value.every(id => ids.includes(id));
const sparseOrder = (value, ids) => Array.isArray(value) && value.length <= ids.length
  && value.every(id => id == null || ids.includes(id)) && new Set(value.filter(id => id != null)).size === value.filter(id => id != null).length;
function sourceRows(room) {
  const rows = [...sourceActiveCombatEvents(room), ...(room.current?.combatReports ?? [])
    .filter(row => ['pending', 'conflict'].includes(row.status)).map(row => ({ ...row, collection: 'combatReports' }))]
    .filter(row => !retired(row) && row.lethal !== false && consistentCombatDeath(room, row));
  const manual = new Set(rows.filter(human).map(row => row.victimId));
  return rows.filter(row => !manual.has(row.victimId) || human(row))
    .toSorted((a, b) => roundNumber(a.gameRound) - roundNumber(b.gameRound) || String(a.id).localeCompare(String(b.id)));
}
const qualification = (row, ids) => disputed(row) ? conflict('puffer_death_conflict', 'physical_combat')
  : pending(row) ? unknown('puffer_death_pending', 'physical_combat')
    : !integer(roundNumber(row.gameRound)) || typeof row.id !== 'string' || !row.id
      || !ids.includes(row.killerId) || !ids.includes(row.victimId) ? conflict('puffer_death_invalid', 'physical_combat')
      : known(null, 'physical_combat');

function physicalEliminations(room, ids, deaths) {
  return ids.map(playerId => {
    const scalar = combatEliminationTiming(room, playerId);
    const refs = [{ kind: 'eliminationRound', identity: { playerId }, key: { playerId }, source: 'physical' }];
    if (scalar?.authority === 'human') return { playerId, outcome: finish(known(scalar.round, 'human'), refs) };
    const rows = deaths.filter(row => row.victimId === playerId), manual = rows.filter(human);
    const candidates = manual.length ? manual : rows;
    if (candidates.some(disputed)) return { playerId, outcome: finish(conflict('physical_death_conflict', 'physical_combat'), candidates.map(row => ref(row, row.collection))) };
    if (candidates.some(pending)) return { playerId, outcome: finish(unknown('physical_death_pending', 'physical_combat'), candidates.map(row => ref(row, row.collection))) };
    if (candidates.length) {
      const rounds = candidates.map(row => roundNumber(row.gameRound));
      return { playerId, outcome: finish(rounds.every(value => integer(value)) ? known(Math.min(...rounds), 'physical_combat')
        : conflict('physical_death_round_invalid'), candidates.map(row => ref(row, row.collection))) };
    }
    if (scalar?.authority === 'ingest_auto') return { playerId, outcome: finish(known(scalar.round, 'ingest_auto'), refs) };
    const owner = canonicalOwner(room, 'eliminations', playerId);
    const outcome = owner?.authority === 'human' && owner.value === null ? unknown('human_cleared', 'human')
      : acceptedFact(room, room.current?.ingestSettlementLedger?.acceptedFacts?.eliminations?.[playerId], value => integer(value));
    return { playerId, outcome: finish(outcome, refs) };
  });
}

function atomicBoundary(room, event, ids) {
  const trigger = event.ingestPufferfishTrigger, saved = event.ingestPufferfish;
  if (!trigger || !saved || saved.state !== 'active'
    || saved.authority !== 'human' && saved.scopeKey !== JSON.stringify(roomScope(room)))
    return unknown('puffer_atomic_boundary_unproven');
  const players = trigger.players;
  if (trigger.gameRound !== roundNumber(event.gameRound) || typeof trigger.evidenceDigest !== 'string' || !trigger.evidenceDigest
    || !Array.isArray(players) || !validOrder(players.map(row => row.playerId), ids)
    || !validOrder(players.map(row => row.place), ids.map((_id, index) => index + 1))
    || players.some(row => !Number.isSafeInteger(row.health))
    || players.find(row => row.playerId === event.victimId)?.health > 0)
    return conflict('puffer_atomic_boundary_invalid');
  const alivePlayerIds = players.filter(row => row.health > 0).map(row => row.playerId);
  if (!Array.isArray(trigger.alivePlayerIds) || new Set(trigger.alivePlayerIds).size !== trigger.alivePlayerIds.length
    || alivePlayerIds.length !== trigger.alivePlayerIds.length || alivePlayerIds.some(id => !trigger.alivePlayerIds.includes(id)))
    return conflict('puffer_atomic_population_invalid');
  return known({ alivePlayerIds, rankings: players.toSorted((a, b) => a.place - b.place).map(row => row.playerId) }, saved.authority);
}

function manualBoundary(room, event, ids, state) {
  const current = room.current ?? {};
  const bound = current.pufferfishEventId === event.id && current.pufferfishPlayerId === event.victimId
    && roundNumber(current.pufferfishEndedRound) === roundNumber(event.gameRound);
  const hasOrder = bound && current.pufferfishPreRankings != null;
  if (hasOrder && !validOrder(current.pufferfishPreRankings, ids)) return conflict('puffer_pre_explosion_order_invalid');
  const atomic = atomicBoundary(room, event, ids);
  if (atomic.state === 'conflict') return atomic;
  const original = state.initialRankings, complete = original.length === ids.length && original.every(id => id != null);
  const priorOut = new Set(complete ? [] : original.filter((id, index) => id != null && index > 0
    && (state.eliminations.find(row => row.playerId === id)?.outcome.state !== 'known'
      || state.eliminations.find(row => row.playerId === id).outcome.value <= event.gameRound)));
  const timing = new Map(state.eliminations.map(row => [row.playerId, row.outcome]));
  const explicit = event.alivePlayerIds;
  if (explicit != null && (!Array.isArray(explicit) || new Set(explicit).size !== explicit.length
    || explicit.some(id => !ids.includes(id) || id === event.victimId))) return conflict('puffer_manual_population_invalid');
  const alivePlayerIds = atomic.state === 'known' ? atomic.value.alivePlayerIds : explicit ?? ids.filter(id => id !== event.victimId
    && !priorOut.has(id) && !(timing.get(id)?.state === 'known' && timing.get(id).value <= event.gameRound));
  // Resolve physical population against the effective causal timeline in the reducer.
  // Raw earlier ghost deaths cannot prove who was absent at this boundary.
  return known({ alivePlayerIds, rankings: hasOrder ? [...current.pufferfishPreRankings] : null,
    population: { kind: atomic.state === 'known' ? 'atomic' : explicit != null ? 'explicit' : 'physical',
      priorRankedOut: [...priorOut], requireTimings: complete } }, 'human');
}

export const pufferInputKeys = rosterKeys;
export function pufferInput(room, key = {}) {
  const { playerId } = keyObject(key), ids = (room.players ?? []).map(row => row.id), current = room.current ?? {};
  if (!ids.includes(playerId)) return unknown('puffer_subject_missing');
  const deaths = sourceRows(room), initialRankings = current.pufferfishPreviousRankings ?? current.rankings ?? [];
  if (!sparseOrder(initialRankings, ids) || !sparseOrder(current.rankings ?? [], ids)) return conflict('puffer_physical_rankings_invalid');
  const state = { initialRankings: [...initialRankings], finalRankings: (current.rankings ?? []).map(id =>
    id != null && combatEliminationTiming(room, id)?.authority === 'derived' ? null : id),
  eliminations: physicalEliminations(room, ids, deaths), physicalEvents: deaths.map(row => ({ id: row.id,
    killerId: row.killerId, victimId: row.victimId, gameRound: roundNumber(row.gameRound),
    qualification: finish(qualification(row, ids), [ref(row, row.collection)]) })) };
  state.terminal = state.eliminations.find(row => row.playerId === initialRankings[1])?.outcome
    ?? unknown('physical_terminal_missing');
  const selected = deaths.filter(row => row.victimId === playerId && row.killerId !== playerId);
  const events = selected.map(row => ({ id: row.id, killerId: row.killerId, victimId: playerId,
    gameRound: roundNumber(row.gameRound), qualification: qualification(row, ids),
    boundary: human(row) || row.ingestPufferfishManualTrigger ? manualBoundary(room, row, ids, state) : atomicBoundary(room, row, ids),
    refs: [ref(row, row.collection)] })).toSorted((a, b) => a.gameRound - b.gameRound || String(a.id).localeCompare(String(b.id)));
  return finish(known({ ...state, events }, 'physical_combat'), selected.map(row => ref(row, row.collection)));
}
