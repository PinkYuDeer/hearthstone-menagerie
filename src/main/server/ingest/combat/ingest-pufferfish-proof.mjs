import { roleForSkill, godSkillEffectState } from "#server/engine/skills.mjs";
import { combatAccepted as accepted, combatScope, combatRoster, combatPrimary as primary,
  combatInterrupted as interrupted, combatRef as ref, combatFactRef as factRef,
  combatSame as same, combatHash as hash, combatOrdered as ordered } from "./ingest-combat-common.mjs";

const identity = { '1013': { 26: 'pufferfish' } };
const puffer = (room, request) => {
  try { return identity[room.current.rulesVersion]?.[roleForSkill(room, request)] === 'pufferfish'; } catch { return false; }
};
const usable = (room, request, round) => {
  if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy' || !puffer(room, request)) return false;
  const effect = godSkillEffectState(room, request);
  return !effect.awaitingBinding && effect.effectStatus !== 'ineffective' && round >= (effect.effectStartRound ?? 1);
};
const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const complete = (value, ids, round) => value?.gameRound === round && Array.isArray(value.players)
  && value.players.length === 8 && new Set(value.players.map(row => row.playerId)).size === 8
  && new Set(value.players.map(row => row.place)).size === 8
  && value.players.every(row => ids.includes(row.playerId) && integer(row.place, 1, 8) && integer(row.health, -1_000_000, 1_000_000));

/** Bind a sealed atomic public board to its original authorized private event.
 * A source-local sequence after the actual attack proves causality. Neither
 * cross-device clocks nor website delivery/cursor order prove that boundary. */
function witnesses(room, snapshot, record, kill, next = false) {
  const found = [], rows = record.value.players;
  for (const source of snapshot.sources) for (const round of source.rounds) {
    if (round.round !== record.value.gameRound) continue;
    const groups = new Map();
    for (const row of round.players ?? []) {
      if (!primary(room, snapshot, source, round, row, false) || row.missing?.length
        || row.value.kind !== 'player_snapshot' || row.value.boundary !== (next ? 'round_start' : 'lethal_combat')
        || row.phase !== (next ? 'recruit' : 'combat')
        || !record.evidenceRefs?.some(item => item.eventId === row.proof.eventId)) continue;
      const key = JSON.stringify([row.seq, row.proof.eventId]);
      const group = groups.get(key) ?? []; group.push(row); groups.set(key, group);
    }
    for (const group of groups.values()) {
      if (group.length !== 8 || new Set(group.map(row => row.playerId)).size !== 8
        || !rows.every(row => group.some(item => item.playerId === row.playerId && item.value.health === row.health))) continue;
      const first = group[0];
      // The public combat list names every completed fight, including fights
      // outside the capturing player's view. Its lethal proof already binds
      // the positive start and nonpositive next-recruit health. Reading that
      // list may happen after the next board, so its sequence is a read time,
      // never the time of the physical attack.
      if (next && kill.kind === 'public_combat_lethal_boundary') {
        for (const resultRound of source.rounds) for (const attack of resultRound.sections?.publicCombats ?? []) {
          const value = attack.value;
          if (value.gameRound !== kill.gameRound || value.playerId !== kill.victimId
            || value.opponentPlayerId !== kill.killerId || value.ghost === true || !(value.damageTaken > 0)
            || !primary(room, snapshot, source, resultRound, attack, false) || attack.missing?.length
            || !kill.evidenceRefs.some(item => item.sourceId === source.sourceId
              && item.seq === attack.seq && item.eventId === attack.proof.eventId)
            || attack.sourceContext.intervalId !== first.sourceContext.intervalId
            || interrupted(snapshot, source, record.value.gameRound, Math.min(attack.seq, first.seq),
              Math.max(attack.seq, first.seq), ['players', 'publicCombats', 'boundaries'])) continue;
          found.push({ players: rows.toSorted((a, b) => a.place - b.place).map(row => ({ ...row })),
            armors: [], causalRef: ref(source, first), attackRef: ref(source, attack) });
        }
      }
      for (const resultRound of source.rounds) for (const attack of resultRound.sections?.combatResults ?? []) {
        if (resultRound.round !== kill.gameRound || attack.seq >= first.seq
          || !primary(room, snapshot, source, resultRound, attack) || attack.missing?.length
          || !kill.evidenceRefs.some(item => item.sourceId === source.sourceId && item.seq === attack.seq && item.eventId === attack.proof.eventId)
          || attack.sourceContext.intervalId !== first.sourceContext.intervalId
          || attack.value.lethal !== true || attack.value.ghost !== false
          || interrupted(snapshot, source, kill.gameRound, attack.seq, first.seq, ['players', 'combatResults', 'boundaries'])) continue;
        // The same local combat cannot be crossed to borrow a later board.
        if (source.rounds.some(value => (value.sections?.combatResults ?? []).some(other => other.seq > attack.seq && other.seq < first.seq))) continue;
        found.push({ players: rows.toSorted((a, b) => a.place - b.place).map(row => ({ ...row })),
          armors: group.filter(row => integer(row.value.armor, 0, 1_000_000)).map(row => ({ playerId: row.playerId, armor: row.value.armor })),
          causalRef: ref(source, first), attackRef: ref(source, attack) });
      }
    }
  }
  return found;
}

function terminalWitnesses(room, snapshot, kill, facts, scope, ids) {
  if (kill.kind !== 'public_combat_lethal_boundary') return [];
  const placements = ids.map(id => facts.placements?.[id]);
  const finalPlacements = placements.every(row => accepted(row, scope, value => integer(value, 1, 8)))
    && new Set(placements.map(row => row.value)).size === 8;
  const place = row => integer(row.value.placement, 1, 8) ? row.value.placement
    : finalPlacements ? facts.placements[row.playerId].value : null;
  const found = [];
  for (const source of snapshot.sources) for (const round of source.rounds) {
    if (round.round !== kill.gameRound) continue;
    const groups = new Map();
    for (const row of round.players ?? []) {
      if (row.phase !== 'complete' || row.value.kind !== 'player_snapshot' || row.value.boundary !== 'game_end'
        || row.missing?.length || !primary(room, snapshot, source, round, row, false)) continue;
      const key = `${row.seq}:${row.proof.eventId}`, group = groups.get(key) ?? [];
      group.push(row); groups.set(key, group);
    }
    for (const group of groups.values()) {
      if (group.length !== 8 || new Set(group.map(row => row.playerId)).size !== 8
        || new Set(group.map(place)).size !== 8
        || group.some(row => !ids.includes(row.playerId) || !integer(row.value.health, -1_000_000, 1_000_000)
          || !integer(place(row), 1, 8)
          || row.playerId !== kill.victimId && row.value.health <= 0
            && !accepted(facts.eliminations?.[row.playerId], scope, value => integer(value, 1, kill.gameRound - 1)))) continue;
      const first = group[0];
      const attack = (round.sections?.publicCombats ?? []).find(row => row.value.gameRound === kill.gameRound
        && row.value.playerId === kill.victimId && row.value.opponentPlayerId === kill.killerId
        && row.value.ghost === false && row.value.damageTaken > 0 && !row.missing?.length
        && primary(room, snapshot, source, round, row, false)
        && row.sourceContext.intervalId === first.sourceContext.intervalId
        && kill.evidenceRefs.some(item => item.sourceId === source.sourceId
          && item.seq === row.seq && item.eventId === row.proof.eventId));
      if (!attack || interrupted(snapshot, source, round.round, Math.min(attack.seq, first.seq),
        Math.max(attack.seq, first.seq), ['players', 'publicCombats', 'boundaries'])) continue;
      found.push({ players: group.map(row => ({ playerId: row.playerId,
        place: place(row), health: row.value.health })).toSorted((a, b) => a.place - b.place),
        armors: group.filter(row => integer(row.value.armor, 0, 1_000_000))
          .map(row => ({ playerId: row.playerId, armor: row.value.armor })),
        causalRef: ref(source, first), attackRef: ref(source, attack),
        fact: finalPlacements ? placements.map(factRef) : [], boundary: 'game_end' });
    }
  }
  return found;
}

export function evaluateIngestPufferfishProof({ room, snapshot, combatProof }) {
  const scope = combatScope(room), ids = combatRoster(room).map(player => player.id);
  const facts = room.current.ingestSettlementLedger?.acceptedFacts ?? {}, triggers = [];
  for (const kill of combatProof.kills ?? []) {
    const requests = room.current.skills.filter(request => request.playerId === kill.victimId && usable(room, request, kill.gameRound));
    if (!requests.length) continue;
    const missing = [], conflicts = [], values = [];
    const record = facts.lethalBoards?.[`${kill.gameRound}:${kill.victimId}`];
    if (record?.status === 'conflict' || record?.dispute) conflicts.push('pufferfish_trigger_board_conflict');
    if (kill.state === 'satisfied' && accepted(record, scope, value => complete(value, ids, kill.gameRound)
      && value.boundary === 'lethal_combat' && value.phase === 'combat' && value.victimPlayerId === kill.victimId))
      values.push(...witnesses(room, snapshot, record, kill).map(value => ({ ...value, fact: factRef(record), boundary: 'lethal_combat' })));
    // A following recruit board is sufficient only when no other living seat
    // died that round. Otherwise it cannot recover the trigger-time population.
    if (!values.length && !conflicts.length && kill.state === 'satisfied') {
      const next = facts.roundStartBoards?.[kill.gameRound + 1];
      const otherDeath = Object.entries(facts.eliminations ?? {}).some(([id, death]) => id !== kill.victimId
        && (death.value === kill.gameRound || death.status === 'conflict' || death.dispute));
      if (!otherDeath && accepted(next, scope, value => complete(value, ids, kill.gameRound + 1)
        && value.boundary === 'round_start' && value.phase === 'recruit'))
        values.push(...witnesses(room, snapshot, next, kill, true).map(value => ({ ...value, fact: factRef(next), boundary: 'round_start' })));
      if (!otherDeath && !values.length) values.push(...terminalWitnesses(room, snapshot, kill, facts, scope, ids));
    }
    const valid = values.filter(value => value.players.find(row => row.playerId === kill.victimId)?.health <= 0);
    const boards = ordered(valid.map(value => value.players));
    if (boards.length > 1) conflicts.push('pufferfish_trigger_boards_disagree');
    if (!boards.length) missing.push('pufferfish_causal_atomic_trigger_board');
    if (kill.state !== 'satisfied') missing.push('pufferfish_actual_death');
    const players = boards.length === 1 ? boards[0] : null;
    const trigger = { key: `puffer:${kill.victimId}`, killKey: kill.key, playerId: kill.victimId,
      requestIds: requests.map(request => request.id).sort(), gameRound: kill.gameRound,
      state: conflicts.length ? 'conflict' : missing.length ? 'pending_evidence' : 'satisfied',
      players, alivePlayerIds: players?.filter(row => row.health > 0).map(row => row.playerId).sort() ?? null,
      // A following recruit cannot prove armor at the earlier lethal boundary.
      armors: ordered(valid.filter(value => ['lethal_combat', 'game_end'].includes(value.boundary)).flatMap(value => value.armors)),
      missing, conflicts, evidenceRefs: ordered([...kill.evidenceRefs,
        ...valid.flatMap(value => [value.causalRef, value.attackRef, ...[value.fact].flat()])]) };
    triggers.push(trigger);
  }
  // Independent lethal combats in one game round have no shared wall clock.
  // Only the two complete trigger populations can establish their relation.
  for (const trigger of triggers) for (const other of triggers) {
    if (trigger === other || !trigger.players) continue;
    if (other.gameRound <= trigger.gameRound && !other.players) {
      trigger.state = 'pending_evidence'; trigger.missing.push('pufferfish_prior_trigger_boundary_unproven'); continue;
    }
    if (trigger.gameRound !== other.gameRound || !other.players) continue;
    if (trigger.alivePlayerIds.includes(other.playerId) === other.alivePlayerIds.includes(trigger.playerId)) {
      trigger.state = 'conflict'; trigger.conflicts.push('pufferfish_same_round_trigger_order_unproven');
    }
  }
  return { version: 1, triggers: ordered(triggers.map(value => {
    const { evidenceRefs: _refs, ...semantic } = value;
    return { ...value, evidenceDigest: hash(semantic) };
  })) };
}
