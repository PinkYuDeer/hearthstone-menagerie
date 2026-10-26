import { battleTagValue } from './battletag.mjs';
import { createReducerNoopMemo } from './live-test-reducer-noop.mjs';
import { projectRoundRankings, terminalLeaderboardProof } from './live-test-rankings.mjs';
import { settledEliminationOutcome, settledEliminationProofs } from './settled-eliminations.mjs';

export const LIVE_TEST_PROJECTION_VERSION = 8;

const RELEVANT = new Set(['game_started', 'identity_observed', 'perspective_changed', 'player_registered',
  'player_name_observed', 'player_names_restored', 'player_snapshot', 'player_changed', 'round_changed', 'board_snapshot', 'combat_pairing',
  'combat_result', 'player_outcome', 'public_combat_history', 'public_combat_memory', 'game_ended', 'coverage_gap', 'session_interrupted', 'spectator_ended']);
const VALID_PHASES = new Set(['recruit', 'combat']);
const ALLOWED_BATTLE_ISSUES = new Set(['log_local_binding', 'manual_identity_binding']);
const id = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const round = value => id(value) && value <= 100 ? value : null;
const placement = value => id(value) && value <= 8 ? value : null;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const LOADOUT_FIELDS = ['heroCardId', 'heroPowerDbId', 'heroPowerCardId', 'heroPowers', 'lesserTrinketDbId', 'greaterTrinketDbId'];
const loadoutValue = (field, value) => field.endsWith('CardId')
  ? typeof value === 'string' && value.trim() && value.length <= 128 ? value.trim() : null
  : Number.isSafeInteger(value) && value >= 0 ? value : null;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const accountKey = value => object(value) && typeof value.hi === 'string' && typeof value.lo === 'string'
  && /^\d+$/.test(value.hi) && /^\d+$/.test(value.lo) && !(value.hi === '0' && value.lo === '0')
  ? `${value.hi}:${value.lo}` : null;
const fullTag = battleTagValue;
const keyFor = fact => fact.factId;
const evidence = fact => fact.factId;
const stableCompare = (a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId);
const terminalOutcome = fact => fact.kind === 'player_outcome'
  && Array.isArray(fact.payload.data.evidence)
  && fact.payload.data.evidence.includes('complete_eight_player_terminal_leaderboard')
  && fact.payload.data.evidence.includes('stable_outcome_boundary:game_end');

function initial(options) {
  return { version: LIVE_TEST_PROJECTION_VERSION, captureId: options.captureId, runId: options.runId,
    ownerPlayerId: options.ownerPlayerId, otherPlayerIds: [...options.otherPlayerIds],
    ownerAccountName: options.ownerAccountName ?? null, owlBoundaryRound: options.owlBoundaryRound ?? 6,
    boundSessionId: null, localGamePlayerId: null,
    bindings: {}, participants: {}, roundRankings: {}, gameRound: 0, phase: 'awaiting_game', battles: {}, issues: [],
    identity: { status: 'awaiting_local_perspective', scope: null, fullBattleTag: null },
    seenFactIds: [], effects: [], _journal: [], _effectKeys: [], _effectProposals: {},
    _reviewedEffectKeys: [], _accountBindings: {} };
}

const memoizedNoop = createReducerNoopMemo(RELEVANT);

/**
 * Project one explicitly selected capture/run into a single website game.
 * This pure function never authenticates Battle.net accounts or calls the rules engine.
 * Core payloads are the Worker envelope (fact.payload.data), not raw Core JSONL.
 *
 * Pass null for a new website game. The authority prepares an isolated room for
 * each authenticated game session; this reducer never moves evidence across rooms.
 * `effects` contains only newly proven proposals from THIS call; persist the returned
 * state together with their application, so retrying cannot apply them twice.
 * `participants` is keyed by the real game player ID, never by a dummy controller.
 */
export function reduceLiveTestFacts(previous, options) {
  validateProjectionOptions(options);
  return memoizedNoop(previous, options, reduceLiveTestFactsSlow);
}

function validateProjectionOptions(options) {
  if (!object(options) || typeof options.captureId !== 'string' || typeof options.runId !== 'string'
      || typeof options.ownerPlayerId !== 'string' || !Array.isArray(options.otherPlayerIds)
      || options.otherPlayerIds.some(value => typeof value !== 'string')
      || new Set([options.ownerPlayerId, ...options.otherPlayerIds]).size !== options.otherPlayerIds.length + 1
      || options.owlBoundaryRound != null && (!round(options.owlBoundaryRound) || options.owlBoundaryRound < 6)
      || options.gameSessionAliases !== undefined && (!object(options.gameSessionAliases)
        || Object.entries(options.gameSessionAliases).some(([alias, previous]) => !alias || typeof previous !== 'string' || !previous || alias === previous))
      || !Array.isArray(options.facts)) throw new TypeError('Invalid live test projection options');
}

function reduceLiveTestFactsSlow(previous, options) {
  const state = previous ? structuredClone(previous) : initial(options);
  state.version = LIVE_TEST_PROJECTION_VERSION;
  state.effects = [];
  const issues = new Set(state._inputIssues ?? []);
  const issue = value => issues.add(value);
  // Previously issued proposals remain auditable. Contradictory later evidence
  // must explicitly invalidate them at the authority, even across HTTP batches.
  const finish = (proposals = new Map(), reason = 'evidence_conflict', terminalGroup = null, settlements = []) => {
    const issued = state._effectProposals ??= {};
    const keys = new Set(state._effectKeys);
    const reviewed = new Set(state._reviewedEffectKeys ?? []);
    const equivalent = (a, b) => a?.type === b?.type && a?.gameRound === b?.gameRound
      && a?.playerId === b?.playerId && a?.rank === b?.rank
      && a?.opponentId === b?.opponentId && a?.outcome === b?.outcome
      && (a?.type !== 'terminal_rankings' || a.snapshotFactId === b.snapshotFactId && a.endedFactId === b.endedFactId);
    const covered = new Map([...settlements.flatMap(group => group.placements), ...(terminalGroup?.placements ?? [])].map(item => [item.playerId, item]));
    const invalidatedGroup = terminalGroup ? null : Object.entries(issued).findLast(([key, item]) =>
      item.type === 'terminal_rankings' && !reviewed.has(key));
    const invalidatedPlayers = new Set((invalidatedGroup?.[1].placements ?? []).map(item => item.playerId));
    for (const [key, old] of Object.entries(issued)) {
      // A complete terminal proof supersedes earlier rank proposals as one
      // transaction. Intermediate marked outcomes never reach this exception.
      if (terminalGroup && old.type === 'terminal_rankings') continue;
      // Once an applied whole leaderboard loses its proof, revoke it as one
      // group. Its individual baselines must not be re-issued or reviewed alone.
      if (invalidatedGroup && (old.type === 'elimination' && invalidatedPlayers.has(old.playerId)
          || old.type === 'terminal_rankings' && key !== invalidatedGroup[0])) {
        reviewed.add(key); continue;
      }
      const current = proposals.get(key), terminal = covered.get(old.playerId);
      if (!reviewed.has(key) && old.type === 'elimination' && terminal && current?.type === 'elimination'
          && current.rank === terminal.rank && current.gameRound === terminal.gameRound
          && (old.gameRound === current.gameRound || old.rank === 1 && current.rank === 1)) {
        issued[key] = structuredClone(current); continue;
      }
      if (!reviewed.has(key) && !equivalent(old, proposals.get(key))) {
        reviewed.add(key);
        state.effects.push({ type: 'review_required', targetType: old.type, gameRound: old.gameRound,
          ...(old.playerId ? { playerId: old.playerId } : {}),
          ...(old.opponentId ? { opponentId: old.opponentId } : {}), reason,
          ...(old.type === 'terminal_rankings' ? { snapshotFactId: old.snapshotFactId,
            endedFactId: old.endedFactId, placements: structuredClone(old.placements) } : {}),
          evidenceFactId: state._lastInputEvidenceFactId ?? old.evidenceFactId,
          previousEvidenceFactId: old.evidenceFactId });
      }
    }
    for (const [key, proposal] of proposals) {
      if (proposal.type === 'elimination' && covered.has(proposal.playerId) && !reviewed.has(key)) {
        keys.add(key); issued[key] = structuredClone(proposal); continue;
      }
      if (!keys.has(key) && !reviewed.has(key)) {
        keys.add(key); issued[key] = structuredClone(proposal); state.effects.push(proposal);
      }
    }
    for (const key of reviewed) {
      issue(`review_required:${key}`);
      const old = issued[key];
      if (old?.type === 'skill_battle' && state.battles[old.gameRound]) state.battles[old.gameRound].status = 'review_required';
    }
    state.reviewRequired = reviewed.size > 0;
    state._effectKeys = [...keys]; state._reviewedEffectKeys = [...reviewed];
    state.issues = [...issues];
    return state;
  };
  if (state.captureId !== options.captureId || state.runId !== options.runId
      || state.ownerPlayerId !== options.ownerPlayerId
      || JSON.stringify(state.otherPlayerIds) !== JSON.stringify(options.otherPlayerIds)) {
    state.issues = [...new Set([...state.issues, 'stream_changed_reset_required'])];
    return state;
  }
  if (options.ownerAccountName != null) state.ownerAccountName = options.ownerAccountName;
  if (options.owlBoundaryRound != null) state.owlBoundaryRound = options.owlBoundaryRound;
  const seen = new Set(state.seenFactIds);
  const sequenceIds = new Map(state._journal.map(fact => [fact.payload.sequence, fact.factId]));
  for (const fact of options.facts) {
    if (!object(fact) || typeof fact.factId !== 'string' || !fact.factId) { issue('invalid_fact'); continue; }
    if (!RELEVANT.has(fact.kind)) continue;
    if (seen.has(keyFor(fact))) continue;
    seen.add(keyFor(fact));
    const event = fact.payload;
    if (!object(event) || event.kind !== fact.kind || !Number.isSafeInteger(event.sequence)
        || event.sequence < 1 || !object(event.data)) { issue('invalid_event_envelope'); continue; }
    if (event.historical === true) { issue('historical_fact_rejected'); continue; }
    state._lastInputEvidenceFactId = evidence(fact);
    if (sequenceIds.has(event.sequence) && sequenceIds.get(event.sequence) !== fact.factId) {
      issue('event_sequence_conflict'); continue;
    }
    sequenceIds.set(event.sequence, fact.factId);
    state._journal.push(structuredClone(fact));
  }
  state.seenFactIds = [...seen];
  state._inputIssues = [...issues];
  state._journal.sort(stableCompare);

  // Reconstructing the relevant journal allows a delayed name/identity observation
  // to resolve earlier positive battle evidence without replacing its original ID.
  const sessions = new Map();
  let globalSpectating = false;
  for (const fact of state._journal) {
    const event = fact.payload, data = event.data;
    if (fact.kind === 'perspective_changed' && typeof data.isSpectating === 'boolean') globalSpectating = data.isSpectating;
    if (fact.kind === 'game_started') {
      if (typeof event.sessionId !== 'string' || !event.sessionId) { issue('missing_session_id'); continue; }
      if (!sessions.has(event.sessionId)) sessions.set(event.sessionId, { id: event.sessionId,
        startSequence: event.sequence, facts: [], spectating: globalSpectating, localCandidates: new Set(),
        registered: {}, players: {}, localTags: new Set(), gaps: [], battles: {}, eliminations: {}, deaths: {}, deathConflicts: new Set(),
        placementConflicts: new Set(), finalPlacements: {},
        gameRound: 0, phase: 'awaiting_local_perspective', ended: false, identityConflicts: [] });
    }
    const session = sessions.get(event.sessionId);
    if (!session) {
      if (event.sessionId && fact.kind !== 'coverage_gap') issue('missing_create_game');
      continue;
    }
    session.facts.push(fact);
    if (data.perspective?.isSpectating === true || data.isSpectating === true || fact.kind === 'spectator_ended') session.spectating = true;
    if (fact.kind === 'player_registered' && id(data.playerId)) session.registered[data.playerId] = data.account;
    if (fact.kind === 'identity_observed' && data.isSpectating === true) session.spectating = true;
  }
  for (const session of sessions.values()) {
    if (!session.facts.some(fact => fact.kind === 'coverage_gap' && fact.payload.data.reason === 'started_mid_game')) continue;
    // A locally rebuilt current snapshot can omit original registration events.
    // Its session-bound account fields supply an anchor without relying on names.
    for (const fact of session.facts) {
      if (!['identity_observed', 'player_snapshot'].includes(fact.kind) || !Array.isArray(fact.payload.data.players)) continue;
      for (const player of fact.payload.data.players) {
        const gameId = id(player?.playerId), account = accountKey(player?.account);
        if (!gameId || !account) continue;
        const registered = session.registered[gameId];
        if (registered && accountKey(registered) !== account) {
          issue(`player_account_conflict:${gameId}`); session.identityConflicts.push(gameId);
        } else session.registered[gameId] = player.account;
      }
    }
  }

  function observeDeath(session, gameId, player, fact, eliminated) {
    player.eliminated = eliminated;
    if (!eliminated && session.deaths[gameId]) {
      session.deathConflicts.add(gameId); issue(`elimination_conflict:${gameId}`);
    }
    const actualRound = round(fact.payload.gameRound);
    if (eliminated && actualRound) {
      session.deaths[gameId] ??= { gameRound: actualRound, evidenceFactId: evidence(fact), hasGap: session.gaps.length > 0 };
      // A restored snapshot proves the player is out, while its first seen
      // round may be later than the real death. Do not invent that round.
      if (!session.deaths[gameId].hasGap) player.firstObservedDeathRound = session.deaths[gameId].gameRound;
      player.deathEvidenceFactId = session.deaths[gameId].evidenceFactId;
    }
  }

  function putElimination(session, gameId, rank, fact, source) {
    const actualRound = round(fact.payload.gameRound), death = session.deaths[gameId];
    if (!actualRound || session.gaps.length || rank > 1 && (!death || death.hasGap)) return;
    const previous = session.eliminations[gameId];
    // Explicit final outcomes take precedence over a snapshot's leaderboard
    // place, which can change independently after the final rank is known.
    if (previous?.source === 'outcome' && source === 'snapshot') return;
    if (previous && previous.source === source) {
      if (previous.rank !== rank) {
        previous.rankClaims = [...new Set([...previous.rankClaims, rank])];
        session.placementConflicts.add(gameId); issue(`elimination_conflict:${gameId}`);
      }
      return;
    }
    if (previous?.source === 'snapshot' && session.finalPlacements[gameId]?.size === 1) session.placementConflicts.delete(gameId);
    session.eliminations[gameId] = { gamePlayerId: gameId, rank, rankClaims: [rank], source,
      gameRound: death?.gameRound ?? actualRound, evidenceFactId: death?.evidenceFactId ?? evidence(fact),
      placementEvidenceFactId: evidence(fact) };
  }

  function snapshotWinner(session, gameId, fact) {
    const players = fact.payload.data.players;
    return Array.isArray(players) && players.length === 8
      && players.every(player => object(player) && id(player.playerId) && Number.isFinite(player.health)
        && !(player.account?.hi === '0' && player.account?.lo === '0')
        && !(session.registered[player.playerId]?.hi === '0' && session.registered[player.playerId]?.lo === '0'))
      && new Set(players.map(player => player.playerId)).size === 8
      && players.filter(player => player.health > 0).length === 1
      && players.some(player => player.playerId === gameId && player.health > 0 && player.placement === 1);
  }

  function putPlayer(session, player, fact, stable = false) {
    const gameId = id(player?.playerId);
    const registered = session.registered[gameId];
    if (!gameId || player.account?.hi === '0' && player.account?.lo === '0'
        || registered?.hi === '0' && registered?.lo === '0') return;
    const old = session.players[gameId] ?? { gamePlayerId: gameId, name: null, fullBattleTag: null,
      account: null, accountKey: null, health: null, armor: null, placement: null,
      finalPlacement: null, placementStatus: null, playState: null, eliminated: false };
    const next = { ...old };
    const observedRound = fact.payload.gameRound === 0 && fact.payload.phase === 'hero_selection'
      ? 0 : round(fact.payload.gameRound);
    if (observedRound !== null && observedRound >= Math.max(session.gameRound, old.loadoutObservedRound ?? 0)) {
      next.loadoutObservedRound = observedRound;
      const powerObserved = own(player, 'heroPowerDbId') || own(player, 'heroPowerCardId');
      next.loadoutObservations = { ...old.loadoutObservations };
      for (const field of LOADOUT_FIELDS) {
        if (!(own(player, field) || powerObserved && field.startsWith('heroPower'))) continue;
        if (field === 'heroPowers') {
          if (Array.isArray(player.heroPowers) && player.heroPowers.length <= 9)
            next.heroPowers = structuredClone(player.heroPowers);
          continue;
        }
        if ((old.loadoutObservations?.[field]?.gameRound ?? -1) > observedRound) continue;
        next[field] = field === 'heroPowerCardId' && player.heroPowerDbId === 0 ? null : loadoutValue(field, player[field]);
        next.loadoutObservations[field] = { gameRound: observedRound, sequence: fact.payload.sequence,
          evidenceFactId: evidence(fact) };
      }
    }
    if (typeof player.name === 'string' && player.name.trim() || fullTag(player.fullBattleTag)) {
      const tag = fullTag(player.fullBattleTag) ?? fullTag(player.name);
      if (tag && next.fullBattleTag && next.fullBattleTag !== tag) {
        issue(`player_identity_conflict:${gameId}`); session.identityConflicts.push(gameId);
      }
      next.name = tag ?? next.fullBattleTag ?? player.name.trim();
      next.fullBattleTag = tag ?? next.fullBattleTag;
    }
    if (accountKey(player.account)) {
      if (next.accountKey && next.accountKey !== accountKey(player.account)) {
        issue(`player_account_conflict:${gameId}`); session.identityConflicts.push(gameId);
      }
      next.account = structuredClone(player.account); next.accountKey = accountKey(player.account);
    }
    if (stable) {
      for (const field of ['health', 'armor', 'placement']) if (own(player, field)) next[field] = Number.isFinite(player[field]) ? player[field] : null;
      if (Number.isFinite(player.health)) observeDeath(session, gameId, next, fact, player.health <= 0);
      next.stateEvidenceFactId = evidence(fact);
      const rank = Number.isSafeInteger(player.placement) ? player.placement : null;
      const actualRound = round(fact.payload.gameRound);
      const endBoundary = fact.kind === 'player_snapshot' && fact.payload.data.boundary === 'game_end';
      const rankBoundary = fact.kind === 'player_snapshot'
        && ['round_start', 'game_end'].includes(fact.payload.data.boundary);
      const pendingTerminal = endBoundary && session.facts.some(item => terminalOutcome(item)
        && item.payload.sequence < fact.payload.sequence);
      // Health and leaderboard tags arrive on separate log lines. A change or
      // intra-round snapshot can still carry the player's previous living rank.
      // Without an explicit final outcome, retain the complete round/end
      // boundary fallback and the earliest observed death evidence.
      if (actualRound && !session.gaps.length && Number.isFinite(player.health)
          && rankBoundary && !pendingTerminal
          && (player.health <= 0 && rank >= 2 && rank <= 8
            || player.health > 0 && rank === 1 && endBoundary && snapshotWinner(session, gameId, fact))) {
        putElimination(session, gameId, rank, fact, 'snapshot');
      }
    }
    session.players[gameId] = next;
  }

  function populate(session) {
    for (const fact of session.facts) {
      const event = fact.payload, data = event.data;
      // Round zero is a metadata/binding stage; it never enters battle or skill
      // arithmetic, whose validators still require a positive actual round.
      if (event.phase === 'hero_selection' && event.gameRound === 0 && session.gameRound === 0 && !session.ended)
        session.phase = 'hero_selection';
      if (fact.kind === 'game_started' && Array.isArray(data.players))
        for (const player of data.players) putPlayer(session, player, fact);
      if (fact.kind === 'coverage_gap' || fact.kind === 'session_interrupted') {
        const reason = data.reason ?? fact.kind;
        session.gaps.push({ reason, evidenceFactId: evidence(fact), sequence: event.sequence });
        issue(`coverage_gap:${reason}`);
      }
      if (fact.kind === 'identity_observed') {
        const observedAccount = accountKey(data.account);
        if (observedAccount) for (const [gameId, registered] of Object.entries(session.registered)) {
          if (accountKey(registered) === observedAccount) {
            session.localCandidates.add(Number(gameId));
            putPlayer(session, { playerId: Number(gameId), name: data.battleTag, account: data.account }, fact);
          }
        }
        // Lobby metadata in the Core is already session-associated. Candidate
        // observations bypass this path and cannot relabel the active game.
        if (Array.isArray(data.players)) for (const player of data.players) putPlayer(session, player, fact);
      }
      if (fact.kind === 'player_name_observed') putPlayer(session, { playerId: data.playerId, name: data.name }, fact);
      if (fact.kind === 'player_names_restored' && data.expectedSessionId === session.id && Array.isArray(data.players)) {
        for (const player of data.players) putPlayer(session, player, fact);
      }
      if (fact.kind === 'player_snapshot' && Array.isArray(data.players)) {
        for (const player of data.players) putPlayer(session, player, fact, true);
      }
      if (fact.kind === 'player_changed' && object(data.after)) putPlayer(session, { ...data.after, playerId: data.playerId }, fact, true);
      if (fact.kind === 'player_outcome') {
        putPlayer(session, data, fact);
        const gameId = id(data.playerId), player = session.players[gameId];
        if (player) {
          if (own(data, 'placement')) player.placement = placement(data.placement);
          if (typeof data.playState === 'string' || data.playState === null) player.playState = data.playState;
          if (typeof data.placementStatus === 'string') player.placementStatus = data.placementStatus;
          if (typeof data.eliminated === 'boolean') observeDeath(session, gameId, player, fact, data.eliminated);
          const finalRank = placement(data.finalPlacement)
            ?? (data.placementStatus === 'final' ? placement(data.placement) : null);
          // Terminal outcomes are delivered before their snapshot/end boundary
          // and can span HTTP batches. Keep the prior final rank until all eight
          // matching outcomes and the complete terminal boundary are proven.
          if (finalRank && !terminalOutcome(fact) && !settledEliminationOutcome(fact)) {
            const claims = session.finalPlacements[gameId] ??= new Set();
            claims.add(finalRank);
            if (claims.size > 1) {
              session.placementConflicts.add(gameId); issue(`elimination_conflict:${gameId}`);
            }
            if (finalRank === 1 && data.eliminated === true || finalRank > 1 && data.eliminated === false) {
              session.deathConflicts.add(gameId); issue(`elimination_conflict:${gameId}`);
            }
            player.finalPlacement = finalRank;
            player.placementEvidenceFactId = evidence(fact);
            putElimination(session, gameId, finalRank, fact, 'outcome');
            if (session.placementConflicts.has(gameId)) player.finalPlacement = null;
          }
        }
      }
      if (fact.kind === 'board_snapshot' || fact.kind === 'combat_pairing' || fact.kind === 'combat_result') {
        const local = id(data.localPlayerId);
        if (local && accountKey(session.registered[local])) session.localCandidates.add(local);
        if (Array.isArray(data.players)) for (const player of data.players) putPlayer(session, player, fact);
        // A positive actual opponent ID is a participant even before its display
        // name is revealed. The synthetic controller is never assigned a seat.
        if (id(data.opponentPlayerId) && data.opponentPlayerId !== local) putPlayer(session, { playerId: data.opponentPlayerId }, fact);
      }
      if (fact.kind === 'round_changed') {
        if (data.round === 0 && data.phase === 'hero_selection' && event.phase === 'hero_selection'
            && event.gameRound === 0 && (data.turn == null || data.turn === 0)) {
          if (session.gameRound > 0 || session.ended) issue('game_round_regression');
          else session.phase = 'hero_selection';
          continue;
        }
        const nextRound = round(data.round), turn = id(data.turn);
        const expectedRound = turn && Math.floor((turn + 1) / 2), expectedPhase = turn && (turn % 2 ? 'recruit' : 'combat');
        if (!nextRound || !VALID_PHASES.has(data.phase) || turn && (nextRound !== expectedRound || data.phase !== expectedPhase)
            || event.gameRound != null && event.gameRound !== nextRound || event.phase !== data.phase) {
          issue('invalid_game_round'); continue;
        }
        if (nextRound < session.gameRound || nextRound === session.gameRound && session.phase === 'combat' && data.phase === 'recruit') {
          issue('game_round_regression'); continue;
        }
        session.gameRound = nextRound; session.phase = data.phase;
      }
      if (fact.kind === 'combat_result') {
        const actualRound = round(data.round);
        if (!actualRound || event.gameRound !== actualRound || event.phase !== 'combat') { issue('invalid_battle_round'); continue; }
        const battle = session.battles[actualRound] ?? { gameRound: actualRound, status: 'pending', evidenceFactIds: [] };
        battle.evidenceFactIds.push(evidence(fact));
        // Opponent identity is independent of whether damage proves a skill
        // outcome. A no-damage/partial battle still has an observed pairing.
        if (id(data.localPlayerId) && id(data.opponentPlayerId) && data.localPlayerId !== data.opponentPlayerId) {
          if (battle.localGamePlayerId && (battle.localGamePlayerId !== data.localPlayerId
              || battle.opponentGamePlayerId !== data.opponentPlayerId)) battle.status = 'conflict';
          else Object.assign(battle, { localGamePlayerId: data.localPlayerId, opponentGamePlayerId: data.opponentPlayerId });
        }
        const invalid = Array.isArray(data.issues) ? data.issues.filter(value => !ALLOWED_BATTLE_ISSUES.has(value))
          : ['combat_issues_missing'];
        const heroResult = ['win', 'loss'].includes(data.outcome) && data.source?.kind === 'hero_attack'
          && Number.isFinite(data.damageApplied) && (data.damageApplied > 0
            || data.damageApplied === 0 && data.attackValue > 0 && data.source?.evidence === 'observed_hero_attack_prevented');
        const clearedTie = data.outcome === 'tie' && data.damageApplied === 0 && data.healthLost === 0 && data.armorLost === 0
          && data.source?.kind === 'combat_board_clear' && data.source.evidence === 'observed_both_boards_eliminated';
        const provenResult = (heroResult || clearedTie) && id(data.localPlayerId)
          && id(data.opponentPlayerId) && data.localPlayerId !== data.opponentPlayerId
          && !invalid.length && !session.gaps.length;
        if (provenResult) {
          if (battle.outcome && (battle.outcome !== data.outcome || battle.opponentGamePlayerId !== data.opponentPlayerId
              || battle.localGamePlayerId !== data.localPlayerId)) battle.status = 'conflict';
          else if (battle.status !== 'conflict') Object.assign(battle, { status: 'proven', outcome: data.outcome,
            localGamePlayerId: data.localPlayerId, opponentGamePlayerId: data.opponentPlayerId,
            evidenceFactId: evidence(fact), damageApplied: data.damageApplied, lethal: data.lethal ?? null });
        } else {
          battle.pendingReasons = [...new Set([...(battle.pendingReasons ?? []), ...invalid,
            ...(data.outcome === 'unknown' ? ['outcome_unknown'] : []),
            ...(session.gaps.length ? ['session_coverage_gap'] : []), ...(!Number.isFinite(data.damageApplied) ? ['damage_unknown'] : [])])];
        }
        session.battles[actualRound] = battle;
      }
      if (fact.kind === 'game_ended') { session.ended = true; session.phase = 'complete'; }
    }
  }
  for (const session of sessions.values()) populate(session);

  // Reconnect CREATE_GAME records can restore an interrupted board, or a
  // room-authorized mid-game alias can resume the same game. Both paths
  // require compatible identity and round progression; gaps remain auditable
  // and continue blocking automatic scoring/placement.
  const ordered = [...sessions.values()].sort((a, b) => a.startSequence - b.startSequence);
  let predecessor = null;
  for (const session of ordered) {
    const authorityAlias = own(options.gameSessionAliases, session.id) ? options.gameSessionAliases[session.id] : null;
    const joined = authorityAlias && session.gaps.some(gap => gap.reason === 'started_mid_game');
    const prior = joined ? sessions.get(authorityAlias) : predecessor;
    const restored = session.gaps.some(gap => gap.reason === 'restored_game_snapshot');
    const interrupted = prior?.facts.some(fact => fact.kind === 'session_interrupted'
      && fact.payload.data.reason === 'create_game_while_active');
    const priorIds = prior && Object.keys(prior.players).sort(), nextIds = Object.keys(session.players).sort();
    const priorLocal = prior?.localCandidates.size === 1 ? [...prior.localCandidates][0] : null;
    const nextLocal = session.localCandidates.size === 1 ? [...session.localCandidates][0] : null;
    const firstRound = session.facts.map(fact => round(fact.payload.gameRound)).find(Boolean);
    const sameRoster = priorIds?.length === 8 && nextIds.length === 8 && JSON.stringify(priorIds) === JSON.stringify(nextIds)
      && nextIds.every(gameId => {
        const a = prior.players[gameId], b = session.players[gameId];
        return !(a.accountKey && b.accountKey && a.accountKey !== b.accountKey)
          && !(a.fullBattleTag && b.fullBattleTag && a.fullBattleTag !== b.fullBattleTag);
      });
    // A bounded current-game replay includes the real earlier rounds. Its
    // verified tail, rather than its first historical round, resumes this game.
    const joinedRound = session.facts.findLast(fact => {
      if (fact.kind !== 'round_changed') return false;
      const event = fact.payload, data = event.data, nextRound = round(data.round), turn = id(data.turn);
      if (data.round === 0 && data.phase === 'hero_selection' && event.gameRound === 0
          && event.phase === 'hero_selection' && (data.turn == null || data.turn === 0)) return true;
      return nextRound && VALID_PHASES.has(data.phase)
        && (!turn || nextRound === Math.floor((turn + 1) / 2) && data.phase === (turn % 2 ? 'recruit' : 'combat'))
        && (event.gameRound == null || event.gameRound === nextRound) && event.phase === data.phase;
    });
    const compatibleRoster = priorIds?.length > 0 && priorIds.every(gameId => {
      const a = prior.players[gameId], b = session.players[gameId];
      return b && !(a.accountKey && b.accountKey && a.accountKey !== b.accountKey)
        && !(a.fullBattleTag && b.fullBattleTag && a.fullBattleTag !== b.fullBattleTag);
    });
    const uniqueAccounts = value => {
      const accounts = Object.values(value.players).map(player => player.accountKey).filter(Boolean);
      return new Set(accounts).size === accounts.length;
    };
    const trustedJoin = joined && prior && prior.startSequence < session.startSequence && compatibleRoster
      && !prior.identityConflicts.length && !session.identityConflicts.length && uniqueAccounts(prior) && uniqueAccounts(session)
      && joinedRound && joinedRound.payload.data.round >= prior.gameRound
      && !(joinedRound.payload.data.round === prior.gameRound && prior.phase === 'combat' && joinedRound.payload.data.phase === 'recruit');
    const restoredJoin = restored && interrupted && firstRound && firstRound >= prior.gameRound && sameRoster;
    if ((trustedJoin || restoredJoin) && !prior.ended && !session.spectating && !prior.spectating
        && priorLocal && priorLocal === nextLocal
        && accountKey(prior.registered[priorLocal]) === accountKey(session.registered[nextLocal])
        && accountKey(prior.registered[priorLocal])) {
      const aliases = [...(prior.aliasSessionIds ?? []), session.id];
      let continuation = session.facts;
      if (trustedJoin) {
        const metadata = new Set(['game_started', 'player_registered', 'identity_observed', 'player_name_observed',
          'player_names_restored', 'coverage_gap', 'session_interrupted', 'perspective_changed', 'spectator_ended']);
        const offset = fact => /^(0|[1-9]\d*)$/.test(String(fact.payload.offset))
          && Number.isSafeInteger(Number(fact.payload.offset)) ? Number(fact.payload.offset) : null;
        const start = session.facts.find(fact => fact.kind === 'game_started');
        const oldStarts = prior.facts.filter(fact => fact.kind === 'game_started' && start?.payload.logTime
          && fact.payload.logTime === start.payload.logTime && offset(fact) !== null && offset(fact) === offset(start));
        const oldSources = new Set(oldStarts.map(fact => fact.payload.sourceId));
        const oldOffsets = prior.facts.filter(fact => oldSources.has(fact.payload.sourceId)
          && typeof fact.payload.logTime === 'string').map(offset).filter(value => value !== null);
        const through = oldOffsets.length ? Math.max(...oldOffsets) : null;
        continuation = continuation.filter(fact => {
          if (metadata.has(fact.kind)) return true;
          // Source epochs change after a parser restart. Matching the original
          // CREATE_GAME position and clock maps the new epoch onto that same
          // file, so replayed living states cannot revive an observed death or
          // replace original battle/placement proof with a duplicate fact ID.
          if (through !== null && fact.payload.sourceId === start.payload.sourceId
              && typeof fact.payload.logTime === 'string' && offset(fact) !== null) return offset(fact) > through;
          const observedRound = fact.payload.gameRound;
          if (Number.isInteger(observedRound) && (observedRound < prior.gameRound
              || observedRound === prior.gameRound && prior.phase === 'combat' && fact.payload.phase === 'recruit')) return false;
          // Older clients have no source clock. Their latest state remains
          // usable, while historical same-phase health/outcome frames cannot
          // overwrite an already confirmed current state.
          if (observedRound === prior.gameRound && fact.payload.phase === prior.phase
              && ['player_changed', 'player_outcome', 'player_snapshot'].includes(fact.kind)
              && fact.payload.data.boundary !== 'midgame_start') return false;
          return true;
        });
      }
      prior.facts.push(...continuation); prior.registered = { ...prior.registered, ...session.registered };
      Object.assign(prior, { players: {}, localCandidates: new Set(), gaps: [], battles: {}, eliminations: {},
        deaths: {}, deathConflicts: new Set(), placementConflicts: new Set(), finalPlacements: {},
        gameRound: 0, phase: 'awaiting_local_perspective', ended: false, identityConflicts: [] });
      populate(prior); prior.aliasSessionIds = aliases;
      for (const alias of aliases) sessions.set(alias, prior);
      session.continuationOf = prior.id;
    } else predecessor = session;
  }

  let selected = state.boundSessionId ? sessions.get(state.boundSessionId) : null;
  if (!selected) selected = [...sessions.values()].find(session => !session.spectating && session.localCandidates.size === 1);
  for (const session of sessions.values()) {
    if (session.spectating) issue(`spectating_session_rejected:${session.id}`);
    if (session.localCandidates.size > 1) issue(`local_identity_conflict:${session.id}`);
    if (state.boundSessionId && session !== sessions.get(state.boundSessionId)) issue(`foreign_session:${session.id}`);
  }
  if (!selected) {
    state.phase = 'awaiting_game';
    return finish();
  }
  state.boundSessionId ??= selected.id;
  if (selected.spectating || selected.localCandidates.size !== 1) {
    state.identity.status = selected.spectating ? 'spectating_rejected' : 'local_identity_conflict';
    return finish(new Map(), state.identity.status);
  }
  const local = [...selected.localCandidates][0];
  if (state.localGamePlayerId != null && state.localGamePlayerId !== local) {
    issue('local_identity_changed'); return finish(new Map(), 'local_identity_changed');
  }
  state.localGamePlayerId = local;
  selected.players[local] ??= { gamePlayerId: local, account: selected.registered[local],
    accountKey: accountKey(selected.registered[local]), name: null, fullBattleTag: null, health: null, placement: null, eliminated: false };
  state.bindings[local] = state.ownerPlayerId;
  const localTag = selected.players[local].fullBattleTag;
  const expected = fullTag(state.ownerAccountName);
  const mismatch = localTag && expected && localTag !== expected;
  state.identity = { status: mismatch ? 'account_mismatch' : localTag && expected ? 'verified'
    : localTag ? 'observed_full_battletag' : 'pending_full_battletag',
    scope: 'local_perspective', fullBattleTag: localTag ?? null, expectedBattleTag: expected };
  if (mismatch) issue('owner_battletag_mismatch');
  const used = new Set(Object.values(state.bindings));
  for (const gameId of Object.keys(selected.players).map(Number).sort((a, b) => a - b)) {
    const player = selected.players[gameId];
    const known = player.accountKey && state._accountBindings[player.accountKey];
    if (known && state.bindings[gameId] && state.bindings[gameId] !== known
        || known && !state.bindings[gameId] && used.has(known)) {
      issue(`player_account_conflict:${gameId}`); selected.identityConflicts.push(gameId);
      player.roomPlayerId = null; continue;
    }
    if (gameId !== local && !state.bindings[gameId]) {
      const seat = known && !used.has(known) ? known : state.otherPlayerIds.find(value => !used.has(value));
      if (seat) { state.bindings[gameId] = seat; used.add(seat); }
      else issue('no_available_test_seat');
    }
    player.roomPlayerId = state.bindings[gameId] ?? null;
    player.identityStatus = player.fullBattleTag ? 'full_battletag_observed' : 'pending_full_battletag';
    if (player.accountKey && player.roomPlayerId) state._accountBindings[player.accountKey] = player.roomPlayerId;
  }
  state.participants = selected.players;
  state.aliasSessionIds = [...(selected.aliasSessionIds ?? [])];
  state.gameRound = selected.gameRound; state.phase = selected.phase;
  state.battles = selected.battles; state.ended = selected.ended;
  state.gaps = selected.gaps;
  const proposals = new Map();
  const emit = (key, value) => proposals.set(key, value);
  const identityConflict = selected.identityConflicts.length > 0 || issues.has('event_sequence_conflict');
  let terminalGroup = null;
  state.settledEliminations = [];
  if (!mismatch && !identityConflict) {
    for (const battle of Object.values(state.battles)) {
      const opponent = selected.players[battle.opponentGamePlayerId];
      battle.opponentId = opponent?.roomPlayerId ?? null;
      if (battle.status !== 'proven' || battle.localGamePlayerId !== local) continue;
      if (!opponent?.roomPlayerId || !opponent.fullBattleTag) {
        battle.status = 'pending'; battle.pendingReasons = ['opponent_identity_pending']; continue;
      }
      // The first supported skill is Owl. Its declared twilight round has no
      // scoring event, although the observed battle stays available in the audit.
      if (battle.gameRound === state.owlBoundaryRound) continue;
      emit(`battle:${selected.id}:${battle.gameRound}`, { type: 'skill_battle', gameRound: battle.gameRound,
        outcome: battle.outcome, opponentId: battle.opponentId, evidenceFactId: battle.evidenceFactId });
    }
    const settled = settledEliminationProofs(state._journal, [selected.id, ...(selected.aliasSessionIds ?? [])]);
    for (const group of settled) {
      if (group.players.some(p => selected.placementConflicts.has(p.playerId)
          || selected.deathConflicts.has(p.playerId) || !selected.players[p.playerId]?.roomPlayerId
          || selected.deaths[p.playerId]?.gameRound !== p.eliminationRound)) continue;
      const placements = group.players.map(p => ({ playerId: selected.players[p.playerId].roomPlayerId,
        gamePlayerId: p.playerId, rank: p.rank, previousRank: p.previousRank, gameRound: p.eliminationRound,
        evidenceFactId: selected.deaths[p.playerId].evidenceFactId, placementEvidenceFactId: p.outcomeFactId }));
      state.settledEliminations.push({ id: group.id, gameRound: group.observationRound, placements });
      for (const item of placements) {
        const player = selected.players[item.gamePlayerId];
        player.finalPlacement = item.rank; player.placementEvidenceFactId = item.placementEvidenceFactId;
        selected.finalPlacements[item.gamePlayerId] = new Set([item.rank]);
        selected.eliminations[item.gamePlayerId] = { ...item, rankClaims: [item.rank], source: 'settlement' };
      }
    }
    let rankCounts = new Map();
    for (const item of Object.values(selected.eliminations)) for (const rank of item.rankClaims) {
      rankCounts.set(rank, (rankCounts.get(rank) ?? 0) + 1);
    }
    const terminal = terminalLeaderboardProof(state._journal,
      { sessionIds: [selected.id, ...(selected.aliasSessionIds ?? [])] });
    const priorReviews = state._reviewedEffectKeys ?? [];
    if (terminal && !selected.gaps.length && !selected.deathConflicts.size && !selected.placementConflicts.size
        && ![...rankCounts.values()].some(count => count > 1)
        && !priorReviews.some(key => key.startsWith(`elimination:${selected.id}:`) || key.startsWith(`terminal:${selected.id}:`))
        && Object.keys(selected.players).length === 8
        && terminal.players.every(item => {
          const player = selected.players[item.gamePlayerId], death = selected.deaths[item.gamePlayerId];
          return player?.roomPlayerId && player.fullBattleTag && player.health === item.health
            && player.eliminated === (item.rank > 1)
            && (item.rank === 1 || death && !death.hasGap && round(death.gameRound) && death.gameRound <= terminal.gameRound);
        })
        && new Set(terminal.players.map(item => selected.players[item.gamePlayerId].roomPlayerId)).size === 8) {
      const placements = terminal.players.map(item => {
        const player = selected.players[item.gamePlayerId], death = selected.deaths[item.gamePlayerId];
        return { playerId: player.roomPlayerId, gamePlayerId: item.gamePlayerId, rank: item.rank,
          gameRound: death?.gameRound ?? terminal.gameRound,
          evidenceFactId: death?.evidenceFactId ?? item.outcomeFactId,
          placementEvidenceFactId: item.outcomeFactId };
      }).sort((a, b) => a.rank - b.rank);
      const incompatibleRound = placements.some(item => Object.values(state._effectProposals ?? {}).some(old =>
        old.type === 'elimination' && old.playerId === item.playerId && old.gameRound !== item.gameRound
          && !(old.rank === 1 && item.rank === 1)));
      if (!incompatibleRound) {
        terminalGroup = { type: 'terminal_rankings', gameRound: terminal.gameRound,
          snapshotFactId: terminal.snapshotFactId, endedFactId: terminal.endedFactId,
          evidenceFactId: terminal.endedFactId, placements };
        for (const item of placements) {
          const player = selected.players[item.gamePlayerId];
          player.finalPlacement = item.rank; player.placementEvidenceFactId = item.placementEvidenceFactId;
          selected.finalPlacements[item.gamePlayerId] = new Set([item.rank]);
          selected.eliminations[item.gamePlayerId] = { ...item, rankClaims: [item.rank], source: 'terminal' };
        }
        rankCounts = new Map(placements.map(item => [item.rank, 1]));
        emit(`terminal:${selected.id}:${terminal.snapshotFactId}:${terminal.endedFactId}`, terminalGroup);
      }
    }
    for (const item of Object.values(selected.eliminations)) {
      const player = selected.players[item.gamePlayerId];
      // Core publishes the final snapshot before the end event. They can be
      // delivered separately, so wait until the authority's winner guard holds.
      if (item.rank === 1 && (!selected.ended || !Number.isFinite(player?.health) || player.health <= 0)) continue;
      if (rankCounts.get(item.rank) !== 1) { issue(`placement_conflict:${item.rank}`); continue; }
      if (!player?.roomPlayerId || item.gamePlayerId !== local && !player.fullBattleTag) continue;
      // A later stable living state contradicts an earlier observed death.
      if (selected.deathConflicts.has(item.gamePlayerId) || selected.placementConflicts.has(item.gamePlayerId)) {
        issue(`elimination_conflict:${item.gamePlayerId}`); continue;
      }
      emit(`elimination:${selected.id}:${item.gamePlayerId}`, { type: 'elimination', playerId: player.roomPlayerId,
        rank: item.rank, gameRound: item.gameRound, evidenceFactId: item.evidenceFactId,
        placementEvidenceFactId: item.placementEvidenceFactId });
    }
  }
  const completed = finish(proposals, mismatch ? 'owner_battletag_mismatch' : identityConflict ? 'identity_conflict' : 'evidence_conflict', terminalGroup, state.settledEliminations ?? []);
  const rankingReview = completed._reviewedEffectKeys.some(key => key.startsWith(`elimination:${selected.id}:`)
    || key.startsWith(`terminal:${selected.id}:`));
  completed.roundRankings = projectRoundRankings(selected.facts, {
    sessionIds: [selected.id, ...(selected.aliasSessionIds ?? [])],
    allowTerminalCorrection: !mismatch && !identityConflict && !rankingReview
      && !selected.gaps.length && !selected.placementConflicts.size && !selected.deathConflicts.size,
  });
  return completed;
}
