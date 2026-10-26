const object = value => value && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const rank = value => positive(value) && value <= 8 ? value : null;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const timestamp = value => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : null;

/** A whole terminal leaderboard is the only automatic override of an earlier
 * elimination rank. Individual changed outcomes remain contradictory evidence.
 * The markers are parser evidence, cross-checked against all eight observations
 * and an independently delivered game-end boundary before any override is used.
 */
export function terminalLeaderboardProof(facts = [], { sessionIds } = {}) {
  const journal = facts.filter(fact => object(fact) && object(fact.payload) && object(fact.payload.data)
    && typeof fact.factId === 'string' && fact.factId && fact.kind === fact.payload.kind
    && positive(fact.payload.sequence) && fact.payload.historical !== true)
    .sort((a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId));
  const accepted = new Set((sessionIds ?? [journal.find(fact => fact.kind === 'game_started')?.payload.sessionId]).filter(Boolean));
  const selected = journal.filter(fact => accepted.has(fact.payload.sessionId));
  if (selected.some(fact => ['coverage_gap', 'session_interrupted'].includes(fact.kind))) return null;
  const unique = new Map();
  for (const fact of selected) {
    const prior = unique.get(fact.payload.sequence);
    if (prior && prior.factId !== fact.factId) return null;
    unique.set(fact.payload.sequence, fact);
  }
  const entries = [...unique.values()];
  const snapshot = entries.findLast(fact => fact.kind === 'player_snapshot' && fact.payload.data.boundary === 'game_end');
  const ended = entries.findLast(fact => fact.kind === 'game_ended');
  if (!snapshot || !ended || snapshot.payload.sequence >= ended.payload.sequence
      || snapshot.payload.sessionId !== ended.payload.sessionId || !positive(snapshot.payload.gameRound)
      || snapshot.payload.gameRound > 100 || !['recruit', 'combat'].includes(snapshot.payload.phase)
      || snapshot.payload.data.quality === 'coverage_gap') return null;
  const players = snapshot.payload.data.players;
  const dummy = new Set(entries.filter(fact => fact.kind === 'player_registered'
    && fact.payload.data.account?.hi === '0' && fact.payload.data.account?.lo === '0').map(fact => fact.payload.data.playerId));
  if (!Array.isArray(players) || players.length !== 8 || players.some(player => !object(player)
      || !positive(player.playerId) || dummy.has(player.playerId) || player.account?.hi === '0' && player.account?.lo === '0'
      || !rank(player.placement) || !Number.isFinite(player.health)
      || (player.placement === 1 ? player.health <= 0 : player.health > 0))
      || new Set(players.map(player => player.playerId)).size !== 8
      || new Set(players.map(player => player.placement)).size !== 8) return null;
  const outcomes = new Map();
  for (const fact of entries) if (fact.kind === 'player_outcome') {
    if (fact.payload.sequence >= snapshot.payload.sequence) return null;
    outcomes.set(fact.payload.data.playerId, fact);
  }
  const proven = [];
  for (const player of players) {
    const fact = outcomes.get(player.playerId), data = fact?.payload.data;
    if (!data || fact.payload.sessionId !== snapshot.payload.sessionId
        || fact.payload.gameRound !== snapshot.payload.gameRound || fact.payload.phase !== snapshot.payload.phase
        || data.finalPlacement !== player.placement || data.placement !== player.placement || data.placementStatus !== 'final'
        || data.eliminated !== (player.health <= 0) || !Array.isArray(data.evidence)
        || !data.evidence.includes('stable_outcome_boundary:game_end')
        || !data.evidence.includes('complete_eight_player_terminal_leaderboard')) return null;
    proven.push({ gamePlayerId: player.playerId, rank: player.placement, health: player.health, outcomeFactId: fact.factId });
  }
  return { snapshotFactId: snapshot.factId, endedFactId: ended.factId, gameRound: snapshot.payload.gameRound,
    phase: snapshot.payload.phase, players: proven };
}

/** Per-round observations, independent of the rules engine's final placements.
 * Each phase starts empty: a missing observation never borrows last round's rank.
 * The caller may join only previously verified restoration aliases.
 */
export function projectRoundRankings(facts = [], { sessionIds, allowTerminalCorrection = true } = {}) {
  const journal = facts.filter(fact => object(fact) && object(fact.payload) && object(fact.payload.data)
    && fact.payload.kind === fact.kind && positive(fact.payload.sequence) && fact.payload.historical !== true)
    .sort((a, b) => a.payload.sequence - b.payload.sequence || String(a.factId).localeCompare(String(b.factId)));
  const firstSession = journal.find(fact => fact.kind === 'game_started')?.payload.sessionId;
  const accepted = new Set((sessionIds ?? [firstSession]).filter(value => typeof value === 'string' && value));
  const terminal = terminalLeaderboardProof(journal, { sessionIds: [...accepted] });
  const rounds = {}, dummyPlayers = new Set(), finals = new Map(), finalConflicts = new Set(), seen = new Set();
  let hasGap = false;
  for (const fact of journal) {
    const event = fact.payload, data = event.data;
    if (!accepted.has(event.sessionId) || typeof fact.factId !== 'string' || seen.has(fact.factId)) continue;
    seen.add(fact.factId);
    if (terminal?.endedFactId === fact.factId) {
      const frame = rounds[terminal.gameRound]?.phases[terminal.phase];
      const authorized = allowTerminalCorrection && finalConflicts.size === 0;
      if (frame) for (const player of terminal.players) {
        const row = frame.players.find(item => item.gamePlayerId === player.gamePlayerId);
        if (!row) continue;
        if (authorized) finals.set(player.gamePlayerId, { rank: player.rank, evidenceFactId: player.outcomeFactId });
        row.finalPlacement = authorized ? player.rank : null;
        row.finalPlacementConflict = !authorized;
        row.finalPlacementEvidenceFactId = player.outcomeFactId;
      }
      if (frame) frame.evidenceFactIds = [...new Set(frame.players.flatMap(player => [player.evidenceFactId,
        player.placementEvidenceFactId, player.finalPlacementEvidenceFactId]).filter(Boolean))];
    }
    if (fact.kind === 'player_registered' && positive(data.playerId) && data.account?.hi === '0' && data.account?.lo === '0')
      dummyPlayers.add(data.playerId);
    if (fact.kind === 'coverage_gap' || fact.kind === 'session_interrupted') hasGap = true;
    const gameRound = event.gameRound, phase = event.phase;
    if (!positive(gameRound) || gameRound > 100 || !['recruit', 'combat'].includes(phase)) continue;
    if (!['player_snapshot', 'player_changed', 'player_outcome', 'round_changed'].includes(fact.kind)) continue;
    if (fact.kind === 'round_changed' && (data.round !== gameRound || data.phase !== phase
        || positive(data.turn) && (Math.floor((data.turn + 1) / 2) !== gameRound || (data.turn % 2 ? 'recruit' : 'combat') !== phase))) continue;
    const round = rounds[gameRound] ??= { gameRound, phases: {} };
    const frame = round.phases[phase] ??= { players: [], coverage: 'partial', evidenceFactIds: [], hasGap: false };
    frame.hasGap ||= hasGap;
    const players = fact.kind === 'player_snapshot' && Array.isArray(data.players) ? data.players
      : fact.kind === 'player_changed' && object(data.after) ? [{ ...data.after, playerId: data.playerId }]
      : fact.kind === 'player_outcome' ? [data] : [];
    for (const player of players) {
      const gamePlayerId = player?.playerId;
      if (!positive(gamePlayerId) || dummyPlayers.has(gamePlayerId) || player.account?.hi === '0' && player.account?.lo === '0') continue;
      let row = frame.players.find(item => item.gamePlayerId === gamePlayerId);
      if (!row) {
        if (frame.players.length >= 8) continue;
        frame.players.push(row = { gamePlayerId, placement: null, finalPlacement: finals.get(gamePlayerId)?.rank ?? null,
          ...(finalConflicts.has(gamePlayerId) ? { finalPlacementConflict: true } : {}),
          health: null, eliminated: null, evidenceFactId: null, placementEvidenceFactId: null,
          finalPlacementEvidenceFactId: finals.get(gamePlayerId)?.evidenceFactId ?? null, sequence: null, observedAt: null });
      }
      if (own(player, 'placement')) {
        row.placement = rank(player.placement);
        row.placementEvidenceFactId = fact.factId;
      }
      if (own(player, 'health')) {
        row.health = Number.isFinite(player.health) ? player.health : null;
        row.eliminated = row.health == null ? null : row.health <= 0;
      }
      if (fact.kind === 'player_outcome') {
        if (typeof player.eliminated === 'boolean') row.eliminated = player.eliminated;
        const final = rank(player.finalPlacement) ?? (player.placementStatus === 'final' ? rank(player.placement) : null);
        const terminalOutcome = Array.isArray(player.evidence)
          && player.evidence.includes('stable_outcome_boundary:game_end')
          && player.evidence.includes('complete_eight_player_terminal_leaderboard');
        if (final && !terminalOutcome) {
          if (finals.has(gamePlayerId) && finals.get(gamePlayerId).rank !== final) finalConflicts.add(gamePlayerId);
          if (!finalConflicts.has(gamePlayerId)) {
            finals.set(gamePlayerId, { rank: final, evidenceFactId: fact.factId });
            row.finalPlacement = final; row.finalPlacementEvidenceFactId = fact.factId;
          } else {
            finals.delete(gamePlayerId); row.finalPlacement = null; row.finalPlacementConflict = true;
          }
        }
      }
      row.evidenceFactId = fact.factId; row.sequence = event.sequence; row.observedAt = timestamp(event.observedAt);
    }
    frame.players.sort((a, b) => a.gamePlayerId - b.gamePlayerId);
    frame.evidenceFactIds = [...new Set(frame.players.flatMap(player => [player.evidenceFactId,
      player.placementEvidenceFactId, player.finalPlacementEvidenceFactId]).filter(Boolean))];
    frame.coverage = !frame.hasGap && frame.players.length === 8 && frame.players.every(player => rank(player.placement))
      && new Set(frame.players.map(player => player.placement)).size === 8 ? 'complete' : 'partial';
  }
  return rounds;
}
