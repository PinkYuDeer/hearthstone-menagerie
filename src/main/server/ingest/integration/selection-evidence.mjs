import { battleTagValue } from "#server/accounts/battletag.mjs";

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min = 1, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const scalar = value => integer(value, -1000000, 1000000);
const unique = values => [...new Set(values.filter(value => value !== undefined && value !== null))].sort();
const tag = value => battleTagValue(value)?.normalize('NFC') ?? null;
const stage = event => event.gameRound * 4 + ({ hero_selection: 0, recruit: 1, combat: 2, complete: 3 }[event.phase] ?? 0);
const attackEvidence = new Set(['matched_hero_attack', 'matched_persistent_hero_attack_settlement']);

/** Inputs must be the authority's formal projections, whose bindings were rebuilt
 * from full BattleTags. The optional participant check also prevents accidentally
 * passing a live-test projection with arbitrary placeholder seats into this path.
 */
export function formalPlayerEvidenceStreams(room, projections, { allowObservationGaps = false, expectedGameUuid = room.current?.records?.observations?.scope?.gameUuid } = {}) {
  const players = new Map(room.roster.players.map(player => [player.id, player]));
  const expectedUuid = expectedGameUuid;
  const streams = [];
  for (const projection of projections) {
    if (!object(projection) || !['verified', 'observed_full_battletag'].includes(projection.identity?.status)
        || projection.reviewRequired || !players.has(projection.ownerPlayerId)
        || !integer(projection.localGamePlayerId, 1, 100) || typeof projection.boundSessionId !== 'string' || !projection.boundSessionId
        || !object(projection.bindings) || !Array.isArray(projection._journal)
        || projection.aliasSessionIds !== undefined && (!Array.isArray(projection.aliasSessionIds)
          || projection.aliasSessionIds.some(value => typeof value !== 'string' || !value))
        || projection.issues !== undefined && !Array.isArray(projection.issues)
        || projection.bindings[projection.localGamePlayerId] !== projection.ownerPlayerId
        || projection.roomId !== undefined && projection.roomId !== room.id
        || projection.roundNumber !== undefined && projection.roundNumber !== room.meta?.gameNumber
        || expectedUuid && projection.gameUuid !== expectedUuid) continue;
    const bindings = projection.bindings, entries = Object.entries(bindings);
    if (entries.some(([gameId, playerId]) => !integer(Number(gameId), 1, 100) || !players.has(playerId))
        || new Set(entries.map(([, playerId]) => playerId)).size !== entries.length) continue;
    if (object(projection.participants) && entries.some(([gameId, playerId]) => {
      const participant = projection.participants[gameId];
      return !participant || participant.gamePlayerId !== Number(gameId) || participant.roomPlayerId !== playerId
        || !tag(participant.fullBattleTag) || tag(participant.fullBattleTag) !== tag(players.get(playerId).name);
    })) continue;
    const accepted = new Set([projection.boundSessionId, ...(projection.aliasSessionIds ?? [])]);
    const journal = projection._journal.filter(fact => object(fact) && typeof fact.factId === 'string' && fact.factId
      && object(fact.payload) && object(fact.payload.data) && fact.payload.kind === fact.kind
      && integer(fact.payload.sequence) && accepted.has(fact.payload.sessionId) && fact.payload.historical !== true)
      .sort((a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId));
    const sequences = new Map(), factIds = new Map();
    let conflict = false;
    for (const fact of journal) {
      const id = `${fact.payload.sessionId}:${fact.payload.sequence}`;
      const prior = factIds.get(fact.factId);
      if (sequences.has(id) && sequences.get(id) !== fact.factId
          || prior && prior !== fact && JSON.stringify(prior) !== JSON.stringify(fact)) conflict = true;
      sequences.set(id, fact.factId); factIds.set(fact.factId, fact);
    }
    const uuids = unique([projection.gameUuid, ...journal.map(fact => fact.payload.data.gameUuid)].filter(Boolean));
    if (conflict || uuids.length > 1 || journal.some(fact => (allowObservationGaps ? ['spectator_ended'] : ['coverage_gap', 'session_interrupted', 'spectator_ended']).includes(fact.kind)
        || fact.payload.data.isSpectating === true || fact.payload.data.perspective?.isSpectating === true)
        || (projection.issues ?? []).some(issue => (allowObservationGaps ? /conflict|mismatch|spectat/ : /conflict|mismatch|spectat|coverage_gap/).test(issue))) continue;
    streams.push({ projection, journal: [...new Map(journal.map(fact => [fact.factId, fact])).values()], bindings, accepted, gameUuid: uuids[0] ?? null });
  }
  // The companion pins a UUID before combining independent captures. Defensively
  // reject a mixed-game call instead of joining coincidentally equal player IDs.
  const gameUuids = unique(streams.map(stream => stream.gameUuid).filter(Boolean));
  if (gameUuids.length > 1) return [];
  return gameUuids.length ? streams.filter(stream => stream.gameUuid === gameUuids[0]) : streams;
}

function snapshots(fact) {
  const data = fact.payload.data;
  if (['player_snapshot', 'board_snapshot', 'game_started'].includes(fact.kind) && Array.isArray(data.players)) return data.players;
  if (fact.kind === 'player_changed' && object(data.after)) return [data.before, data.after].filter(object)
    .map(player => ({ ...player, playerId: data.playerId }));
  return [];
}

function entityBindings(stream) {
  const entities = new Map();
  const put = (entityId, playerId) => {
    if (!integer(entityId) || !playerId) return;
    const values = entities.get(entityId) ?? new Set(); values.add(playerId); entities.set(entityId, values);
  };
  for (const fact of stream.journal) {
    for (const player of snapshots(fact)) put(player.heroEntityId, stream.bindings[player.playerId]);
    const data = fact.payload.data;
    if (fact.kind === 'combat_result' && data.localPlayerId === stream.projection.localGamePlayerId
        && data.round === fact.payload.gameRound && fact.payload.phase === 'combat'
        && ['win', 'loss'].includes(data.outcome) && data.source?.kind === 'hero_attack'
        && ['observed_hero_attack_result', 'observed_hero_attack_prevented'].includes(data.source.evidence)
        && Array.isArray(data.issues) && data.issues.every(issue => ['log_local_binding', 'manual_identity_binding'].includes(issue))) {
      const local = stream.bindings[data.localPlayerId], remote = stream.bindings[data.opponentPlayerId];
      if (!local || !remote || local === remote) continue;
      put(data.attackerEntityId, data.outcome === 'win' ? local : remote);
      put(data.defenderEntityId, data.outcome === 'win' ? remote : local);
    }
  }
  return entityId => entities.get(entityId)?.size === 1 ? [...entities.get(entityId)][0] : null;
}

function publicHistoryPlayers(stream, fact) {
  const event = fact.payload, data = event.data;
  if (fact.kind !== 'public_combat_history' || !integer(event.gameRound, 1, 100)
      || data.round !== event.gameRound || data.evidence !== 'game_round_history' || data.mode !== 'solo'
      || !stream.gameUuid || data.gameUuid !== stream.gameUuid || !Array.isArray(data.players)
      || data.players.length < 2 || data.players.length > 8
      || data.players.some(player => !object(player) || !integer(player.playerId, 1, 100))
      || new Set(data.players.map(player => player.playerId)).size !== data.players.length) return [];
  return data.players.filter(player => integer(player.damageTaken, 0, 1000000)
    && typeof player.dead === 'boolean' && typeof player.diedThisRound === 'boolean'
    && (!player.diedThisRound || player.dead));
}

function observedDeaths(stream, includePreviousDeaths = true, throughRound = 100) {
  const deaths = [];
  const put = (playerId, gameRound, fact) => {
    const bound = stream.bindings[playerId];
    if (bound) deaths.push({ playerId: bound, gameRound, evidenceFactIds: [fact.factId],
      ownerPlayerIds: [stream.projection.ownerPlayerId] });
  };
  for (const fact of stream.journal) {
    const event = fact.payload, data = event.data;
    if (!integer(event.gameRound, 1, throughRound)) continue;
    if (fact.kind === 'player_outcome' && data.eliminated === true
        && (['LOST', 'CONCEDED', 'QUIT'].includes(data.playState) || integer(data.finalPlacement, 2, 8)))
      put(data.playerId, event.gameRound, fact);
    for (const player of publicHistoryPlayers(stream, fact)) if (player.dead && (includePreviousDeaths || player.diedThisRound))
      put(player.playerId, event.gameRound - (player.diedThisRound ? 0 : 1), fact);
  }
  return deaths;
}

export function lastObservableRoundForStream(stream) {
  return Math.min(100, ...observedDeaths(stream, false)
    .filter(item => item.playerId === stream.projection.ownerPlayerId).map(item => item.gameRound));
}

/** Death facts constrain every combat source after bindings are resolved. Never
 * let post-elimination observations from one witness invalidate a living witness.
 */
export function sharedPlayerDeathEvidence(streams) {
  const deaths = new Map();
  for (const stream of streams) for (const item of observedDeaths(stream, true, lastObservableRoundForStream(stream))) {
    const prior = deaths.get(item.playerId);
    if (!prior || item.gameRound < prior.gameRound) deaths.set(item.playerId, item);
    else if (item.gameRound === prior.gameRound) {
      prior.evidenceFactIds = unique([...prior.evidenceFactIds, ...item.evidenceFactIds]);
      prior.ownerPlayerIds = unique([...prior.ownerPlayerIds, ...item.ownerPlayerIds]);
    }
  }
  return deaths;
}

/** The leaderboard history reports actual opponents and damage taken for both
 * sides. Zero damage does not establish a tie (Ice Block may have prevented it).
 * Dead ghosts are never treated as living combatants, even if another capture
 * reports them alive later. Session/UUID/identity checks remain with the stream.
 */
export function sharedPublicCombatHistoryObservations(stream) {
  const observations = [];
  const lastRound = lastObservableRoundForStream(stream);
  for (const fact of stream.journal) {
    const gameRound = fact.payload.gameRound;
    if (!integer(gameRound, 1, lastRound)) continue;
    const players = publicHistoryPlayers(stream, fact), byId = new Map(players.map(player => [player.playerId, player]));
    for (const loser of players) {
      const winner = byId.get(loser.opponentPlayerId);
      if (loser.damageTaken <= 0 || !integer(loser.opponentPlayerId, 1, 100) || !winner || winner.playerId === loser.playerId
          || winner.opponentPlayerId !== loser.playerId || winner.damageTaken !== 0
          || winner.dead || winner.diedThisRound || loser.dead && !loser.diedThisRound) continue;
      const killerId = stream.bindings[winner.playerId], victimId = stream.bindings[loser.playerId];
      if (!killerId || !victimId || killerId === victimId) continue;
      const pair = [killerId, victimId].sort();
      observations.push({ pair, gameRound, outcome: pair[0] === killerId ? 'win' : 'loss', killerId, victimId,
        damage: loser.damageTaken, damageComplete: true, lethal: loser.dead && loser.diedThisRound,
        evidenceFactIds: [fact.factId], ownerPlayerIds: [stream.projection.ownerPlayerId],
        sources: [{ stream, fact, localId: killerId, opponentId: victimId, publicCombatHistory: true }] });
    }
  }
  return observations;
}

/** Positive hero attacks for ANY fully bound participant, including players who
 * have no companion. A life decrease alone and a block association never identify
 * a killer. Persistent combat-copy settlements require the exact source entity
 * mapping, normally corroborated by that capture's combat_result.
 */
export function sharedHeroAttackObservations(stream) {
  const resolve = entityBindings(stream), grouped = new Map();
  // Death ends this witness's later-round coverage, but all independently
  // resolved combats from the elimination round may still arrive afterwards.
  const lastObservableRound = lastObservableRoundForStream(stream);
  for (const fact of stream.journal) {
    const event = fact.payload, data = event.data, before = data.before, after = data.after, source = data.source;
    if (fact.kind !== 'player_changed' || !integer(event.gameRound, 1, lastObservableRound) || event.phase !== 'combat'
        || !object(before) || !object(after) || source?.kind !== 'hero_attack' || !attackEvidence.has(source.evidence)
        || !integer(source.actorEntityId) || !integer(source.targetEntityId)
        || !integer(before.heroEntityId) || before.heroEntityId !== after.heroEntityId
        || before.playerId !== undefined && before.playerId !== data.playerId
        || after.playerId !== undefined && after.playerId !== data.playerId
        || ![before.health, after.health, before.armor, after.armor].every(scalar)
        || before.health <= 0 || before.armor < 0 || after.armor < 0
        || after.health > before.health || after.armor > before.armor) continue;
    const victimId = stream.bindings[data.playerId], killerId = resolve(source.actorEntityId), targetId = resolve(source.targetEntityId);
    if (!victimId || !killerId || killerId === victimId || targetId !== victimId) continue;
    const healthLost = before.health - after.health, armorLost = before.armor - after.armor;
    if (healthLost + armorLost <= 0) continue;
    const id = JSON.stringify([event.gameRound, killerId, victimId]), prior = grouped.get(id);
    const transition = JSON.stringify([before.health, before.armor, after.health, after.armor]);
    if (prior) {
      if (!prior.transitions.has(transition)) { prior.healthLost += healthLost; prior.armorLost += armorLost; prior.transitions.add(transition); }
      prior.damage = prior.healthLost + prior.armorLost;
      if (after.health <= 0) prior.lethal = true;
      prior.evidenceFactIds.push(fact.factId);
      prior.sources.push({ stream, fact, localId: killerId, opponentId: victimId, sharedPlayerChange: true });
    } else {
      const pair = [killerId, victimId].sort();
      grouped.set(id, { pair, gameRound: event.gameRound, outcome: pair[0] === killerId ? 'win' : 'loss',
        killerId, victimId, damage: healthLost + armorLost, healthLost, armorLost,
        // Tag updates may be split over several facts. Their sum is a lower bound
        // until an explicit combat_result confirms the complete attack damage.
        damageComplete: false, lethal: after.health <= 0 ? true : null,
        evidenceFactIds: [fact.factId], ownerPlayerIds: [stream.projection.ownerPlayerId],
        sources: [{ stream, fact, localId: killerId, opponentId: victimId, sharedPlayerChange: true }], transitions: new Set([transition]) });
    }
  }
  return [...grouped.values()].map(({ transitions, ...item }) => ({ ...item, evidenceFactIds: unique(item.evidenceFactIds) }));
}

function gainTotals(stream, playerId, field) {
  const byRound = new Map(), facts = [];
  const changes = new Map(), activities = new Map();
  const previousChanges = new Map(), seenActivities = new Set();
  for (const fact of stream.journal) {
    const event = fact.payload, data = event.data;
    if (!integer(event.gameRound, 1, 100) || stream.bindings[data.playerId] !== playerId) continue;
    let amount = 0;
    if (fact.kind === 'player_changed' && object(data.before) && object(data.after)
        && integer(data.before.heroEntityId) && data.before.heroEntityId === data.after.heroEntityId) {
      const from = data.before[field], to = data.after[field];
      if (scalar(from) && scalar(to)) amount = field === 'health' ? Math.max(0, from - to) : Math.max(0, to - from);
      const previous = previousChanges.get(event.gameRound);
      if (previous?.heroEntityId === data.after.heroEntityId && previous.to === to && from !== to) amount = 0;
      if (scalar(to)) previousChanges.set(event.gameRound, { to, heroEntityId: data.after.heroEntityId });
      if (amount) {
        changes.set(event.gameRound, (changes.get(event.gameRound) ?? 0) + amount); facts.push(fact.factId);
      }
    }
    if (field === 'armor' && fact.kind === 'player_activity' && data.action === 'gain_armor'
        && data.evidence === 'persistent_armor_increase' && scalar(data.fromValue) && scalar(data.toValue)
        && data.fromValue >= 0 && data.toValue > data.fromValue) {
      const id = JSON.stringify([event.gameRound, data.fromValue, data.toValue]);
      if (!seenActivities.has(id)) activities.set(event.gameRound, (activities.get(event.gameRound) ?? 0) + data.toValue - data.fromValue);
      seenActivities.add(id); facts.push(fact.factId);
    }
  }
  for (const gameRound of unique([...changes.keys(), ...activities.keys()]))
    byRound.set(gameRound, Math.max(changes.get(gameRound) ?? 0, activities.get(gameRound) ?? 0));
  return { byRound, facts };
}

function currentMetric(candidates, transitions) {
  if (!candidates.length) return { value: null, conflict: false };
  const latest = Math.max(...candidates.map(item => item.stage)), recent = candidates.filter(item => item.stage === latest);
  const values = unique(recent.map(item => item.value));
  if (values.length === 1) return { value: values[0], conflict: false };
  const edges = transitions.filter(item => item.stage === latest), adjacency = new Map();
  for (const edge of edges) {
    const next = adjacency.get(edge.from) ?? new Set(); next.add(edge.to); adjacency.set(edge.from, next);
  }
  const reachable = (from, to) => {
    const pending = [from], visited = new Set();
    while (pending.length) {
      const value = pending.pop();
      if (value === to) return true;
      if (visited.has(value)) continue;
      visited.add(value); pending.push(...(adjacency.get(value) ?? []));
    }
    return false;
  };
  const sinks = values.filter(value => values.every(from => reachable(from, value))
    && !edges.some(edge => edge.from === value && edge.to !== value && reachable(edge.to, value)));
  return sinks.length === 1 ? { value: sinks[0], conflict: false } : { value: null, conflict: true };
}

/** Opening life/armor is a lobby boundary, never the first value seen while
 * heroes are still being selected. One accepted capture must contain all eight
 * bound players at the first recruit round_start, with both values explicit.
 * Partial captures cannot be stitched together into a fictional full opening.
 */
export function sharedInitialPlayerEvidenceForStreams(room, streams) {
  const roster = room.roster.players.filter(player => !player.managed), ids = new Set(roster.map(player => player.id));
  const frames = [];
  if (roster.length === 8 && ids.size === 8) for (const stream of streams) for (const fact of stream.journal) {
    const event = fact.payload, data = event.data, players = data.players;
    if (!stream.gameUuid || fact.kind !== 'player_snapshot' || event.gameRound !== 1 || event.phase !== 'recruit'
        || data.boundary !== 'round_start' || data.quality === 'coverage_gap'
        || !Array.isArray(players) || players.length !== 8
        || players.some(player => !object(player) || !integer(player.playerId, 1, 100)
          || !ids.has(stream.bindings[player.playerId]) || !integer(player.health, 1, 1000000)
          || !integer(player.armor, 0, 100))
        || new Set(players.map(player => stream.bindings[player.playerId])).size !== 8) continue;
    frames.push({ stream, fact, players: new Map(players.map(player => [stream.bindings[player.playerId], player])) });
  }
  const conflicts = [], players = roster.map(player => {
    const health = unique(frames.map(frame => frame.players.get(player.id).health));
    const armor = unique(frames.map(frame => frame.players.get(player.id).armor));
    const fields = [...(health.length > 1 ? ['initialHealth'] : []), ...(armor.length > 1 ? ['initialArmor'] : [])];
    const evidenceFactIds = unique(frames.map(frame => frame.fact.factId));
    const ownerPlayerIds = unique(frames.map(frame => frame.stream.projection.ownerPlayerId));
    if (fields.length) conflicts.push({ kind: 'opening_player_state', playerIds: [player.id], fields, evidenceFactIds, ownerPlayerIds });
    return { playerId: player.id, initialHealth: health.length === 1 ? health[0] : null,
      initialArmor: armor.length === 1 ? armor[0] : null, conflicts: fields, evidenceFactIds, ownerPlayerIds };
  });
  return { version: 1, gameRound: 1, phase: 'recruit', boundary: 'round_start',
    complete: roster.length === 8 && frames.length > 0 && !conflicts.length,
    players, conflicts, evidenceFactIds: unique(frames.map(frame => frame.fact.factId)),
    ownerPlayerIds: unique(frames.map(frame => frame.stream.projection.ownerPlayerId)) };
}

/** Shared life/armor totals are observed lower bounds, never whole-game coverage.
 * Sources can overlap at different sampling granularities; use the largest known
 * per-source total per round, rather than adding the same action twice. Current
 * values reconcile only with explicit before/after transitions, not arrival time.
 */
export function sharedPlayerEvidenceForStreams(room, streams) {
  const players = [], conflicts = [];
  const opening = sharedInitialPlayerEvidenceForStreams(room, streams);
  for (const player of room.roster.players) {
    const candidates = { health: [], armor: [] }, transitions = { health: [], armor: [] };
    const initial = opening.players.find(item => item.playerId === player.id);
    const factIds = [], owners = [], rounds = { health: new Map(), armor: new Map() };
    for (const stream of streams) {
      const latest = {};
      for (const fact of stream.journal) {
        const event = fact.payload, data = event.data;
        if (!integer(event.gameRound, 0, 100) || data.quality === 'coverage_gap') continue;
        const states = fact.kind === 'player_changed' ? object(data.after) ? [{ ...data.after, playerId: data.playerId }] : []
          : ['player_snapshot', 'board_snapshot'].includes(fact.kind) && Array.isArray(data.players) ? data.players : [];
        for (const state of states.filter(state => stream.bindings[state.playerId] === player.id)) {
          for (const field of ['health', 'armor']) if (scalar(state[field]) && (field !== 'armor' || state[field] >= 0)) {
            const item = { value: state[field], stage: stage(event), sequence: event.sequence };
            if (!latest[field] || item.stage > latest[field].stage || item.stage === latest[field].stage && item.sequence > latest[field].sequence) latest[field] = item;
            factIds.push(fact.factId); owners.push(stream.projection.ownerPlayerId);
          }
        }
        if (fact.kind === 'player_changed' && stream.bindings[data.playerId] === player.id
            && integer(data.before?.heroEntityId) && data.before.heroEntityId === data.after?.heroEntityId)
          for (const field of ['health', 'armor']) if (scalar(data.before[field]) && scalar(data.after[field]))
            transitions[field].push({ from: data.before[field], to: data.after[field], stage: stage(event) });
      }
      for (const field of ['health', 'armor']) {
        if (latest[field]) candidates[field].push(latest[field]);
        const totals = gainTotals(stream, player.id, field);
        for (const [gameRound, amount] of totals.byRound) rounds[field].set(gameRound, Math.max(rounds[field].get(gameRound) ?? 0, amount));
        if (totals.facts.length) { factIds.push(...totals.facts); owners.push(stream.projection.ownerPlayerId); }
      }
    }
    const health = currentMetric(candidates.health, transitions.health), armor = currentMetric(candidates.armor, transitions.armor);
    const missing = ['whole_game_coverage'];
    if (health.value === null) missing.push('currentHealth');
    if (armor.value === null) missing.push('currentArmor');
    if (!opening.complete || initial?.initialArmor == null) missing.push('initialArmor');
    const fields = [...(health.conflict ? ['currentHealth'] : []), ...(armor.conflict ? ['currentArmor'] : []),
      ...(initial?.conflicts.includes('initialArmor') || initial?.conflicts.includes('initialHealth') ? ['initialArmor'] : [])];
    if (fields.length) conflicts.push({ kind: 'player_state', playerIds: [player.id], fields,
      evidenceFactIds: unique(factIds), ownerPlayerIds: unique(owners) });
    players.push({ playerId: player.id, currentHealth: health.value, currentArmor: armor.value,
      initialArmor: opening.complete ? initial?.initialArmor ?? null : null,
      armorGained: rounds.armor.size ? [...rounds.armor.values()].reduce((sum, value) => sum + value, 0) : null,
      healthLost: rounds.health.size ? [...rounds.health.values()].reduce((sum, value) => sum + value, 0) : null,
      scope: 'observed_at_least', complete: false, missing, conflicts: fields,
      evidenceFactIds: unique(factIds), ownerPlayerIds: unique(owners) });
  }
  return { version: 1, acceptedProjectionCount: streams.length, players, conflicts, opening, complete: false };
}

export function projectFormalSharedPlayerEvidence({ room, projections = [], projection } = {}) {
  if (!object(room) || !Array.isArray(room.roster.players) || !object(room.current) || !Array.isArray(projections))
    throw new TypeError('Invalid formal shared player evidence options');
  return sharedPlayerEvidenceForStreams(room, formalPlayerEvidenceStreams(room, [...projections, ...(projection ? [projection] : [])]));
}
