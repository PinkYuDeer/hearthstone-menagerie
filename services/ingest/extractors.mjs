const own = (value, key) => Object.hasOwn(value ?? {}, key);
const copy = value => structuredClone(value);
const pick = (value, fields) => Object.fromEntries(fields.filter(k => own(value, k)).map(k => [k, copy(value[k])]));
const playerFields = ['playerId', 'name', 'fullBattleTag', 'battleTag', 'accountHi', 'accountLo', 'heroCardId',
  'heroPowerCardId', 'health', 'armor', 'tavernTier', 'tavernLevel', 'leaderboardPlace', 'placement', 'rank',
  'finalPlacement', 'final', 'terminalEvidence', 'playState', 'placementStatus', 'eliminated', 'evidence',
  'settlement', 'eliminationRound', 'eliminationEvidence', 'opponentPlayerId',
  'nextOpponentPlayerId', 'endHealth', 'endHealthConfirmed', 'handCount', 'trinketCardId', 'trinketDbId',
  'heroPowerDbId', 'quality', 'boundary', 'complete', 'damageCap', 'immune', 'iceBlock'];
const boardFields = ['entityId', 'controller', 'cardType', 'cardId', 'dbId', 'zone', 'position', 'definitionComplete',
  'attack', 'health', 'maxHealth', 'damage', 'armor', 'tier', 'tavernTier', 'races', 'race', 'tribes',
  'golden', 'premium', 'darkGifts', 'effects', 'keywordFlags', 'tags'];
function compact(_event, value) {
  const result = pick(value, ['gameUuid', 'gameType', 'round', 'boundary', 'terminalEvidence', 'reason', 'from', 'to',
    'lastCompleteSeq', 'complete', 'quality', 'phase', 'playerId', 'localPlayerId', 'opponentPlayerId', 'playerIds',
    'outcome', 'result', 'damage', 'damageApplied', 'damageDealt', 'lethal', 'ghost', 'source', 'observedRound',
    'targetRound', 'killerPlayerId', 'victimPlayerId', 'trigger', 'localBoardComplete', 'friendlyBoardComplete',
    'opponentBoardComplete', 'viewPlayerId', 'action', 'fromValue', 'toValue', 'canUpgrade', 'tier', 'gold',
    'cost', 'resources', 'choiceId', 'selectionId', 'category', 'origin', 'offered', 'selected', 'build',
    'catalogHash', 'catalogStatus', 'processRunning', 'scene', 'stage', 'spectating', 'basis', 'health', 'armor',
    'immune', 'iceBlock', 'damageCap', 'protection', 'localProtection', 'opponentProtection', 'pairingScope', 'evidence']);
  for (const field of ['board', 'friendlyBoard', 'opponentBoard']) if (Array.isArray(value[field]))
    result[field] = value[field].map(p => pick(p, boardFields));
  if (Array.isArray(value.players)) result.players = value.players.map(p => pick(p, playerFields));
  // The seq/eventRef can reload additional raw evidence from SQLite for a rule
  // audit; unknown/private shop payload is never copied into a round summary.
  return result;
}
export const STATE_KINDS = new Set(['game_state', 'game_build_observed']);
export const CONTEXT_KINDS = new Set(['session_context', 'role_changed', 'perspective_changed']);
export const IDENTITY_KINDS = new Set(['identity_observed', 'player_registered', 'player_name_observed', 'player_names_restored']);
function exactPlayerIdentity(player) {
  // Current Core preserves the complete observed BattleTag in name. Promote
  // only that exact syntax; a display name alone never establishes a tag.
  if (player && typeof player.name === 'string' && player.fullBattleTag == null
      && /^.+#[0-9]{4,10}$/.test(player.name)) return { ...player, fullBattleTag: player.name };
  return player;
}
export function playerRows(event) {
  const p = event.payload;
  if (Array.isArray(p.players)) return p.players.map(exactPlayerIdentity);
  if (p.after && p.playerId != null) return [exactPlayerIdentity({ ...p.after, playerId: p.playerId })];
  if (p.player && typeof p.player === 'object') return [exactPlayerIdentity(p.player)];
  if (p.playerId != null || event.subjectPlayerId != null)
    return [exactPlayerIdentity({ ...p, playerId: p.playerId ?? event.subjectPlayerId })];
  return [];
}
export function eventSubjects(event) {
  const p = event.payload;
  return [...new Set([event.subjectPlayerId, p.playerId, p.localPlayerId, p.opponentPlayerId,
    p.viewPlayerId, ...playerRows(event).map(x => x.playerId)].filter(x => x != null))];
}
function reference(event) {
  return { ...copy(event.evidence ?? {}), eventId: event.evidence?.eventId ?? `${event.captureId}:${event.seq}` };
}
function record(event, value) {
  return { seq: event.seq, phase: event.phase, observedRound: event.gameRound, value: copy(value),
    evidence: reference(event), visibility: event.visibility, ownerPlayerId: event.evidence?.ownerPlayerId ?? null };
}
const finalStates = new Set(['LOST', 'WON', 'TIED', 'CONCEDED']);

export function extractRound(events, { round, captureId, contextAt, confirmedBy = null }) {
  const scheduledSubjects = new Set(events.filter(e => e.kind === 'combat_pairing'
    && e.payload.boundary === 'scheduled_at_combat_boundary').map(e => e.payload.localPlayerId ?? e.payload.playerId));
  const summary = { round, claims: [], players: {}, boundaries: [], continuity: [], battles: [],
    eliminations: [], placements: [], combatOpenings: [], protections: [], recruitment: [],
    affordability: [], selections: {}, activities: [], buildObservations: [], states: [],
    closed: confirmedBy != null, confirmedBy, firstSeq: events[0]?.seq ?? null, lastSeq: events.at(-1)?.seq ?? null };
  const claim = (event, kind, subjectPlayerId, value, extra = {}) => {
    if (subjectPlayerId == null || value == null) return;
    const context = contextAt(event.seq);
    const gameScoped = kind.startsWith('identity.') || ['player.hero', 'placement.final', 'elimination.round'].includes(kind);
    summary.claims.push({ kind, subjectPlayerId, gameRound: gameScoped ? null : round || null, value: copy(value),
      evidenceRefs: [reference(event)], sourceId: captureId, perspectiveOwner: context.perspectiveOwner ?? null,
      sourceSeq: event.seq,
      sourceContext: { ...pick(context, ['gameUuid', 'gameType', 'gameTypeRaw', 'localRole', 'role', 'localPlayer',
        'localPlayerId', 'perspectiveOwner', 'intervalId', 'generation', 'bindingConflict', 'gameTypeConflict',
        'perspectiveOwnerOutsideRoom', 'watchedPlayerInRoom']), perspectiveOwner: copy(context.perspectiveOwner ?? null) },
      visibility: event.visibility ?? 'public', ownerPlayerId: event.evidence?.ownerPlayerId ?? null,
      quality: event.payload.quality ?? event.evidence?.quality ?? 'observed',
      completeness: event.payload.complete ?? event.evidence?.complete ?? null,
      observedRound: event.gameRound ?? null, ...extra });
  };
  const observePlayer = (event, p) => {
    if (p.playerId == null) return;
    const player = summary.players[p.playerId] ??= { playerId: p.playerId, observations: [], latest: {} };
    const observed = pick(p, playerFields);
    player.observations.push(record(event, observed));
    Object.assign(player.latest, observed);
    for (const [field, kind] of [['name', 'identity.name'], ['fullBattleTag', 'identity.fullBattleTag'],
      ['battleTag', 'identity.fullBattleTag'], ['heroCardId', 'player.hero'], ['health', 'player.health_observed'],
      ['tavernTier', 'player.tavern_tier'], ['tavernLevel', 'player.tavern_tier'],
      ['opponentPlayerId', 'battle.pair']]) {
      if (own(p, field)) claim(event, kind, p.playerId, p[field]);
    }
    // Core's observed leaderboard is provisional even if a legacy terminal
    // flag accompanies it. Other statuses retain independently explicit proof.
    const finalOutcome = p.placementStatus !== 'observed_leaderboard'
      && (p.placementStatus === 'final' || p.final === true || p.terminalEvidence || finalStates.has(p.playState));
    if (finalOutcome) {
      const rank = p.finalPlacement ?? p.placement ?? p.rank ?? p.leaderboardPlace;
      if (rank != null) {
        const outcome = pick(p, ['placementStatus', 'eliminated', 'playState', 'settlement']);
        if (own(p, 'evidence')) outcome.outcomeEvidence = copy(p.evidence);
        claim(event, 'placement.final', p.playerId, rank, outcome);
        summary.placements.push(record(event, { playerId: p.playerId, rank,
          terminalEvidence: p.terminalEvidence ?? p.playState, ...outcome }));
      }
    }
    // An explicit producer round is independent of placement proof. Preserve
    // legacy terminal-loss timing while never deriving it from eliminated alone.
    if (p.eliminationRound != null || finalOutcome && ['LOST', 'CONCEDED'].includes(p.playState)) {
      const eliminationRound = p.eliminationRound ?? round;
      const proof = pick(p, ['eliminationEvidence']);
      claim(event, 'elimination.round', p.playerId, eliminationRound, proof);
      summary.eliminations.push(record(event, { playerId: p.playerId, round: eliminationRound, ...proof }));
    }
    if (own(p, 'endHealth') && p.endHealthConfirmed === true)
      claim(event, 'player.health_end', p.playerId, p.endHealth);
  };
  for (const event of events) {
    const p = compact(event, event.payload);
    if (['game_started', 'game_ended', 'round_changed'].includes(event.kind)) summary.boundaries.push(record(event, p));
    if (['coverage_gap', 'session_interrupted', 'spectator_ended'].includes(event.kind)) summary.continuity.push(record(event, p));
    if (['player_snapshot', 'player_changed', 'player_outcome', 'game_started', 'game_ended', 'board_snapshot',
      ...IDENTITY_KINDS].includes(event.kind)) for (const player of playerRows(event)) observePlayer(event, player);
    if (['combat_pairing', 'combat_result', 'public_combat_history', 'public_combat_memory'].includes(event.kind)) {
      summary.battles.push(record(event, p));
      const subject = p.localPlayerId ?? p.playerId ?? p.playerIds?.[0] ?? event.subjectPlayerId;
      const opponent = p.opponentPlayerId ?? p.playerIds?.[1];
      if (opponent != null && (event.kind === 'combat_pairing' || !scheduledSubjects.has(subject)))
        claim(event, 'battle.pair', subject, opponent, pick(p, ['pairingScope', 'boundary']));
      if (event.kind !== 'combat_pairing') {
        claim(event, 'battle.result', subject, p.outcome ?? p.result);
        claim(event, 'battle.damage', subject, p.damage ?? p.damageApplied ?? p.damageDealt);
        if (p.killerPlayerId != null && p.victimPlayerId != null) claim(event, 'kill.actor', p.victimPlayerId, p.killerPlayerId);
      }
    }
    if (event.kind === 'board_snapshot') summary.combatOpenings.push(record(event, p));
    if (event.kind === 'combat_start_protection') summary.protections.push(record(event, p));
    if (event.kind === 'recruitment_snapshot') summary.recruitment.push(record(event, p));
    if (event.kind === 'tavern_upgrade_affordability') summary.affordability.push(record(event, p));
    if (['tavern_upgraded', 'player_activity'].includes(event.kind)) summary.activities.push(record(event, p));
    if (['selection_snapshot', 'selection_picked'].includes(event.kind)) {
      const key = p.choiceId ?? p.selectionId ?? `${p.category ?? 'unknown'}:${p.origin ?? 'unknown'}`;
      (summary.selections[key] ??= []).push(record(event, { kind: event.kind, ...p }));
    }
    if (event.kind === 'game_build_observed') summary.buildObservations.push(record(event, p));
    if (event.kind === 'game_state') summary.states.push(record(event, p));
  }
  // Only a later recruitment boundary confirms the final visible health of the
  // preceding round; the final game marker does not invent a health observation.
  if (confirmedBy && round > 0) for (const player of Object.values(summary.players)) {
    const health = player.observations.findLast(x => own(x.value, 'health'));
    if (health) {
      const event = events.find(x => x.seq === health.seq);
      claim(event, 'player.health_end', player.playerId, health.value.health,
        { confirmationEvidence: copy(confirmedBy), completeness: 'next_recruitment_boundary' });
    }
  }
  // Keep the full occurrence records above for rule queries; public claims use
  // last observation per key and preserve the chosen original evidence.
  const latest = new Map();
  for (const value of summary.claims) latest.set(`${value.kind}:${value.subjectPlayerId}`, value);
  summary.claims = [...latest.values()].sort((a, b) => a.kind.localeCompare(b.kind)
    || String(a.subjectPlayerId).localeCompare(String(b.subjectPlayerId)));
  return summary;
}
