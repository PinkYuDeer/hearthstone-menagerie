import { terminalLeaderboardProof } from './live-test-rankings.mjs';
import { lastObservableRoundForStream } from './formal-shared-player-evidence.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const int = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const health = value => int(value, -1000000, 1000000);
const uniq = values => [...new Set(values.filter(value => value !== undefined && value !== null))].sort();
const allowedIssues = new Set(['log_local_binding', 'manual_identity_binding']);

function fullHistoryRows(stream, fact, roster, lastRound) {
  const event = fact.payload, data = event.data;
  return fact.kind === 'public_combat_history' && int(event.gameRound, 1, lastRound)
    && data.quality !== 'coverage_gap' && data.round === event.gameRound && data.mode === 'solo' && data.evidence === 'game_round_history'
    && stream.gameUuid && data.gameUuid === stream.gameUuid && Array.isArray(data.players) && data.players.length === 8
    && data.players.every(player => object(player) && int(player.playerId) && roster.has(stream.bindings[player.playerId])
      && int(player.damageTaken, 0, 1000000) && typeof player.dead === 'boolean'
      && typeof player.diedThisRound === 'boolean' && (!player.diedThisRound || player.dead))
    && new Set(data.players.map(player => stream.bindings[player.playerId])).size === 8 ? data.players : [];
}

// The terminal value must be reachable from every observed value by explicit
// persistent transitions. Choosing the smallest value or last delivered fact
// would silently resolve contradictory captures in their favour.
function settledHealth(values, edges) {
  const candidates = uniq(values);
  if (!candidates.length) return { value: null, conflict: false };
  const reachable = (from, to) => {
    const pending = [from], visited = new Set();
    while (pending.length) {
      const value = pending.pop();
      if (value === to) return true;
      if (visited.has(value)) continue;
      visited.add(value);
      pending.push(...edges.filter(edge => edge.from === value).map(edge => edge.to));
    }
    return false;
  };
  const sinks = candidates.filter(value => candidates.every(from => reachable(from, value))
    && !edges.some(edge => edge.from === value && edge.to !== value && reachable(edge.to, value)));
  return { value: sinks.length === 1 ? sinks[0] : null, conflict: sinks.length !== 1 };
}

/** Rank evidence for ordinary same-round eliminations. Higher settled health
 * finishes ahead of more negative health; event delivery never breaks a tie.
 * A full public round history closes the elimination cohort. A complete terminal
 * leaderboard can resolve equal/missing health, but never a contrary health order.
 * `complete` means standings are proven, not whole-game combat/skill coverage.
 * Special forced eliminations and animation-time ordering still need their own
 * rule evidence; callers must not treat this as a clock for a blast animation.
 * Inputs are accepted formalPlayerEvidenceStreams, not raw client projections.
 */
export function formalEliminationOrder(room, streams, { deaths = [], battles = [] } = {}) {
  streams = streams.filter(stream => !!stream.gameUuid);
  const cutoffs = new Map(streams.map(stream => [stream, lastObservableRoundForStream(stream)]));
  const ids = room.players.filter(player => !player.managed).map(player => player.id), roster = new Set(ids);
  const deathMap = new Map(), deadBefore = new Map(), frames = new Map(), observations = new Map(), conflicts = [], terminals = [];
  const putDeath = (playerId, gameRound, evidenceFactIds = [], ownerPlayerIds = []) => {
    if (!roster.has(playerId) || !int(gameRound)) return;
    const previous = deathMap.get(playerId);
    if (previous && previous.gameRound !== gameRound) {
      previous.conflict = true;
      previous.evidenceFactIds = uniq([...previous.evidenceFactIds, ...evidenceFactIds]);
      previous.ownerPlayerIds = uniq([...previous.ownerPlayerIds, ...ownerPlayerIds]);
    } else if (previous) {
      previous.evidenceFactIds = uniq([...previous.evidenceFactIds, ...evidenceFactIds]);
      previous.ownerPlayerIds = uniq([...previous.ownerPlayerIds, ...ownerPlayerIds]);
    } else deathMap.set(playerId, { playerId, gameRound, evidenceFactIds: uniq(evidenceFactIds), ownerPlayerIds: uniq(ownerPlayerIds) });
  };
  const observe = (playerId, gameRound, value, fact, stream, before) => {
    if (!roster.has(playerId) || !int(gameRound) || !health(value) || value > 0) return;
    const key = JSON.stringify([playerId, gameRound]);
    const row = observations.get(key) ?? { values: [], edges: [], evidenceFactIds: [], ownerPlayerIds: [] };
    row.values.push(value);
    if (health(before) && before !== value) row.edges.push({ from: before, to: value });
    row.evidenceFactIds.push(fact.factId); row.ownerPlayerIds.push(stream.projection.ownerPlayerId);
    observations.set(key, row);
  };
  const close = (gameRound, current, previous, alive, fact, stream) => {
    const rows = frames.get(gameRound) ?? [];
    rows.push({ current: uniq(current), previous: uniq(previous), alive: uniq(alive),
      evidenceFactIds: [fact.factId], ownerPlayerIds: [stream.projection.ownerPlayerId] });
    frames.set(gameRound, rows);
  };
  for (const death of deaths) putDeath(death.playerId, death.gameRound, death.evidenceFactIds, death.ownerPlayerIds);
  // Previous-round corpse flags are only an upper bound on death time. Never
  // turn them into exact rounds or allow stream iteration order to identify a
  // ghost as a fresh victim.
  for (const stream of streams) for (const fact of stream.journal) {
    for (const player of fullHistoryRows(stream, fact, roster, cutoffs.get(stream))) {
      const playerId = stream.bindings[player.playerId];
      if (player.diedThisRound) putDeath(playerId, fact.payload.gameRound, [fact.factId], [stream.projection.ownerPlayerId]);
      else if (player.dead) deadBefore.set(playerId, Math.min(deadBefore.get(playerId) ?? 100, fact.payload.gameRound - 1));
    }
  }
  for (const battle of battles) if (battle.lethal === true && battle.victimId
      && !(deathMap.get(battle.victimId)?.gameRound < battle.gameRound)
      && !(deadBefore.get(battle.victimId) < battle.gameRound))
    putDeath(battle.victimId, battle.gameRound, battle.evidenceFactIds, battle.ownerPlayerIds);
  for (const stream of streams) {
    const lastRound = cutoffs.get(stream);
    for (const fact of stream.journal) {
      const event = fact.payload, data = event.data, gameRound = event.gameRound;
      if (!int(gameRound, 1, lastRound) || data.quality === 'coverage_gap') continue;
      if (fact.kind === 'player_changed' && event.phase === 'combat'
          && int(data.before?.heroEntityId, 1, Number.MAX_SAFE_INTEGER)
          && data.before.heroEntityId === data.after?.heroEntityId
          && (data.before.playerId === undefined || data.before.playerId === data.playerId)
          && (data.after.playerId === undefined || data.after.playerId === data.playerId)
          && health(data.before.health) && health(data.after.health)
          && data.after.health <= 0 && data.after.health <= data.before.health) {
        const playerId = stream.bindings[data.playerId];
        if (data.before.health > 0) putDeath(playerId, gameRound, [fact.factId], [stream.projection.ownerPlayerId]);
        observe(playerId, gameRound, data.after.health, fact, stream, data.before.health);
      }
      if (fullHistoryRows(stream, fact, roster, lastRound).length) {
        const bound = list => list.map(player => stream.bindings[player.playerId]);
        close(gameRound, bound(data.players.filter(player => player.diedThisRound)),
          bound(data.players.filter(player => player.dead && !player.diedThisRound)),
          bound(data.players.filter(player => !player.dead)), fact, stream);
        for (const player of data.players.filter(player => player.diedThisRound))
          putDeath(stream.bindings[player.playerId], gameRound, [fact.factId], [stream.projection.ownerPlayerId]);
      }
      // A result can expose the exact final health even if the combat copy's
      // persistent settlement arrives in another player's capture.
      if (fact.kind === 'combat_result' && event.phase === 'combat' && data.round === gameRound
          && data.localPlayerId === stream.projection.localGamePlayerId && data.localPlayerId !== data.opponentPlayerId
          && ['win', 'loss'].includes(data.outcome) && data.lethal === true
          && ['observed', 'observed_partial', 'partial', 'complete'].includes(data.quality)
          && Array.isArray(data.issues) && data.issues.every(issue => allowedIssues.has(issue))
          && data.perspective?.isSpectating !== true && data.source?.kind === 'hero_attack'
          && data.source.evidence === 'observed_hero_attack_result'
          && int(data.healthLost, 1, 1000000) && int(data.armorLost, 0, 1000000)
          && data.damageApplied === data.healthLost + data.armorLost) {
        const victim = data.outcome === 'loss' ? data.localPlayerId : data.opponentPlayerId;
        const playerId = stream.bindings[victim], priorDeath = deathMap.get(playerId);
        if (!roster.has(playerId) || priorDeath && priorDeath.gameRound < gameRound || deadBefore.get(playerId) < gameRound) continue; // corpse/ghost
        for (const board of stream.journal.filter(item => item.kind === 'board_snapshot'
          && item.payload.gameRound === gameRound && item.payload.phase === 'combat' && item.payload.sequence < event.sequence
          && item.payload.data.trigger === 'combat_setup_complete' && item.payload.data.quality !== 'coverage_gap'
          && item.payload.data.localPlayerId === data.localPlayerId && item.payload.data.opponentPlayerId === data.opponentPlayerId)) {
          const before = board.payload.data.players?.find(player => player.playerId === victim);
          if (!int(before?.health, 1, 1000000) || !int(before.armor, 0, 1000000)
              || data.armorLost !== before.armor || before.health - data.healthLost > 0) continue;
          putDeath(playerId, gameRound, [board.factId, fact.factId], [stream.projection.ownerPlayerId]);
          observe(playerId, gameRound, before.health - data.healthLost, fact, stream, before.health);
        }
      }
    }
    const proof = terminalLeaderboardProof(stream.journal, { sessionIds: [...stream.accepted] });
    if (proof && proof.players.length === 8 && proof.players.every(player => roster.has(stream.bindings[player.gamePlayerId])))
      terminals.push({ gameRound: proof.gameRound, rankings: proof.players.toSorted((a, b) => a.rank - b.rank).map(player => stream.bindings[player.gamePlayerId]),
        evidenceFactIds: [proof.snapshotFactId, proof.endedFactId, ...proof.players.map(player => player.outcomeFactId)],
        ownerPlayerIds: [stream.projection.ownerPlayerId] });
  }
  // Read persistent settled snapshots only after death rounds have been proved.
  // A later corpse snapshot supplies no new elimination round.
  for (const stream of streams) for (const fact of stream.journal) {
    const event = fact.payload, data = event.data;
    if (fact.kind !== 'player_snapshot' || data.quality === 'coverage_gap' || !Array.isArray(data.players)
        || !int(event.gameRound, 1, cutoffs.get(stream))) continue;
    const closedRound = event.phase === 'recruit' && data.boundary === 'round_start' ? event.gameRound - 1
      : ['combat', 'recruit'].includes(event.phase) && data.boundary === 'game_end'
        && terminals.some(terminal => terminal.evidenceFactIds.includes(fact.factId)) ? event.gameRound : null;
    if (int(closedRound) && data.players.length === 8
        && data.players.every(player => object(player) && int(player.playerId) && roster.has(stream.bindings[player.playerId])
          && health(player.health) && (player.health > 0 || deathMap.has(stream.bindings[player.playerId])
            && deathMap.get(stream.bindings[player.playerId]).gameRound <= closedRound))
        && new Set(data.players.map(player => stream.bindings[player.playerId])).size === 8) {
      const dead = data.players.filter(player => player.health <= 0);
      close(closedRound, dead.filter(player => deathMap.get(stream.bindings[player.playerId]).gameRound === closedRound).map(player => stream.bindings[player.playerId]),
        dead.filter(player => deathMap.get(stream.bindings[player.playerId]).gameRound < closedRound).map(player => stream.bindings[player.playerId]),
        data.players.filter(player => player.health > 0).map(player => stream.bindings[player.playerId]), fact, stream);
    }
    for (const player of data.players) {
      const playerId = stream.bindings[player.playerId], death = deathMap.get(playerId);
      if (!death || death.conflict || !int(player.heroEntityId, 1, Number.MAX_SAFE_INTEGER)) continue;
      if (event.phase === 'combat' && event.gameRound === death.gameRound && data.boundary !== 'round_start'
          || event.phase === 'recruit' && event.gameRound === death.gameRound + 1 && data.boundary === 'round_start')
        observe(playerId, death.gameRound, player.health, fact, stream);
    }
  }
  const terminalSignatures = uniq(terminals.map(terminal => JSON.stringify(terminal.rankings)));
  const terminal = terminalSignatures.length === 1 ? terminals[0] : null;
  if (terminalSignatures.length > 1) conflicts.push({ kind: 'terminal_rankings', fields: ['rankings'] });
  if (terminal && [...deathMap.values()].some(a => terminal.rankings[0] === a.playerId
      || [...deathMap.values()].some(b => a.gameRound < b.gameRound
        && terminal.rankings.indexOf(a.playerId) < terminal.rankings.indexOf(b.playerId))))
    conflicts.push({ kind: 'terminal_elimination_order', fields: ['rankings', 'elimination_round'], evidenceFactIds: terminal.evidenceFactIds });
  for (const death of deathMap.values()) if (death.conflict)
    conflicts.push({ kind: 'elimination_round', playerIds: [death.playerId], evidenceFactIds: death.evidenceFactIds, ownerPlayerIds: death.ownerPlayerIds });
  const rounds = [], placements = [], rankings = Array(8).fill(null);
  for (const gameRound of uniq([...deathMap.values()].map(death => death.gameRound)).sort((a, b) => a - b)) {
    const rows = [...deathMap.values()].filter(death => death.gameRound === gameRound);
    const closures = frames.get(gameRound) ?? [], signatures = uniq(closures.map(frame => JSON.stringify([frame.current, frame.previous, frame.alive])));
    const closure = signatures.length === 1 ? closures[0] : null;
    const cohortComplete = !!closure && JSON.stringify(closure.current) === JSON.stringify(rows.map(row => row.playerId).sort())
      && rows.every(row => !row.conflict) && closure.previous.every(playerId => !deathMap.has(playerId) || deathMap.get(playerId).gameRound < gameRound)
      && [...deathMap.values()].filter(death => death.gameRound < gameRound).every(death => closure.previous.includes(death.playerId))
      && closure.alive.every(playerId => !deathMap.has(playerId) || deathMap.get(playerId).gameRound > gameRound);
    const players = rows.map(row => {
      const observation = observations.get(JSON.stringify([row.playerId, gameRound]));
      const settled = settledHealth(observation?.values ?? [], observation?.edges ?? []);
      if (settled.conflict) conflicts.push({ kind: 'post_combat_health', gameRound, playerIds: [row.playerId],
        evidenceFactIds: uniq(observation.evidenceFactIds), ownerPlayerIds: uniq(observation.ownerPlayerIds) });
      return { playerId: row.playerId, postCombatHealth: settled.value, conflict: row.conflict === true || settled.conflict,
        evidenceFactIds: uniq([...row.evidenceFactIds, ...(observation?.evidenceFactIds ?? [])]),
        ownerPlayerIds: uniq([...row.ownerPlayerIds, ...(observation?.ownerPlayerIds ?? [])]) };
    });
    const terminalHealthConflict = !!terminal && players.some(a => players.some(b => a.postCombatHealth !== null && b.postCombatHealth !== null
      && a.postCombatHealth > b.postCombatHealth && terminal.rankings.indexOf(a.playerId) > terminal.rankings.indexOf(b.playerId)));
    const healthOrderKnown = players.every(player => !player.conflict && player.postCombatHealth !== null)
      && new Set(players.map(player => player.postCombatHealth)).size === players.length;
    const orderComplete = !players.some(player => player.conflict) && !terminalHealthConflict
      && (players.length === 1 || healthOrderKnown || !!terminal);
    const ordered = orderComplete ? players.toSorted((a, b) => terminal ? terminal.rankings.indexOf(a.playerId) - terminal.rankings.indexOf(b.playerId)
      : b.postCombatHealth - a.postCombatHealth) : [];
    if (signatures.length > 1 || closure && !cohortComplete || terminalHealthConflict) conflicts.push({ kind: terminalHealthConflict ? 'terminal_health_order' : 'elimination_cohort',
      gameRound, playerIds: players.map(player => player.playerId), evidenceFactIds: uniq([...closures.flatMap(frame => frame.evidenceFactIds), ...players.flatMap(player => player.evidenceFactIds)]) });
    const evidenceFactIds = uniq([...closures.flatMap(frame => frame.evidenceFactIds), ...players.flatMap(player => player.evidenceFactIds), ...(terminal?.evidenceFactIds ?? [])]);
    const ownerPlayerIds = uniq([...closures.flatMap(frame => frame.ownerPlayerIds), ...players.flatMap(player => player.ownerPlayerIds), ...(terminal?.ownerPlayerIds ?? [])]);
    if (cohortComplete && orderComplete) ordered.forEach((player, index) => {
      const rank = 8 - closure.previous.length - players.length + 1 + index;
      rankings[rank - 1] = player.playerId;
      placements.push({ playerId: player.playerId, rank, gameRound, postCombatHealth: player.postCombatHealth, evidenceFactIds, ownerPlayerIds });
    });
    rounds.push({ gameRound, players, cohortComplete, orderComplete, complete: cohortComplete && orderComplete,
      orderedPlayerIds: orderComplete ? ordered.map(player => player.playerId) : null, evidenceFactIds, ownerPlayerIds });
  }
  if (terminal && !conflicts.length) {
    terminal.rankings.forEach((playerId, index) => {
      rankings[index] = playerId;
      if (!placements.some(player => player.playerId === playerId)) placements.push({ playerId, rank: index + 1,
        ...(deathMap.get(playerId) ? { gameRound: deathMap.get(playerId).gameRound } : {}),
        evidenceFactIds: terminal.evidenceFactIds, ownerPlayerIds: terminal.ownerPlayerIds });
    });
  } else if (!conflicts.length && placements.length === 7) {
    const remaining = ids.filter(playerId => !placements.some(player => player.playerId === playerId));
    const last = [...frames.entries()].sort(([a], [b]) => b - a)[0];
    const proof = last?.[1].find(frame => frame.alive.length === 1 && frame.alive[0] === remaining[0]);
    if (remaining.length === 1 && proof) {
      rankings[0] = remaining[0]; placements.push({ playerId: remaining[0], rank: 1, evidenceFactIds: proof.evidenceFactIds, ownerPlayerIds: proof.ownerPlayerIds });
    }
  }
  return { version: 1, complete: ids.length === 8 && !conflicts.length && new Set(rankings.filter(Boolean)).size === 8,
    rankings, placements: placements.sort((a, b) => a.rank - b.rank), rounds, conflicts, terminal,
    evidenceFactIds: uniq([...rounds.flatMap(round => round.evidenceFactIds), ...placements.flatMap(player => player.evidenceFactIds)]),
    ownerPlayerIds: uniq([...rounds.flatMap(round => round.ownerPlayerIds), ...placements.flatMap(player => player.ownerPlayerIds)]) };
}
