import assert from 'node:assert/strict';
import { contentHash } from "./store.mjs";
import { CONTEXT_KINDS, IDENTITY_KINDS, eventSubjects, extractRound, playerRows } from "./extractors.mjs";

export const SOURCE_REDUCER_VERSION = 'source-v2-18';

const clone = value => structuredClone(value);
const sorted = values => [...values].sort((a, b) => a - b);
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); for (const child of Object.values(value)) frozen(child);
  }
  return value;
}
// With a persistent round loader, a closed round keeps only what
// RoomAggregator reads (its claims and boundaries); rule sections are
// re-extracted from the events table on demand by getRound().
const slimRound = r => ({ round: r.round, claims: r.claims, closed: r.closed, confirmedBy: r.confirmedBy,
  firstSeq: r.firstSeq, lastSeq: r.lastSeq, slim: true });
function mergePatch(previous, patch) {
  const result = { ...previous };
  for (const [key, value] of Object.entries(patch)) result[key] = clone(value);
  return result;
}

// One capture spans every game the companion sees. Only the current real game
// is summarized: a new game starts at game_started, a reconnect (game_started
// right after session_interrupted) continues it, and a restarted companion's new
// session rejoins the game it reports the same Hearthstone gameUuid for.
// Completed games keep compact views so a later spectator game cannot discard
// the original player's evidence. Full historical sections reload on demand.
const gameUuidOf = event => typeof event.payload?.gameUuid === 'string' && event.payload.gameUuid ? event.payload.gameUuid : null;
const firstGame = () => ({ startSeq: 1, uuid: null, startedAt: null, gameType: null, previous: null });
const gameTypeOf = event => event.kind === 'session_context' && typeof event.payload?.gameType === 'string'
  && /^GT_/.test(event.payload.gameType) ? event.payload.gameType : null;

export function createSourceReducer({ captureId, verify = false, loadRoundEvents, snapshot, sourceContext = {} } = {}) {
  if (!captureId) throw new Error('SourceReducer requires captureId');
  let throughSeq = snapshot?.throughSeq ?? 0;
  let rounds = snapshot?.rounds ?? {}, identities = frozen(snapshot?.identities ?? {});
  let contextEvents = snapshot?.contextEvents ?? [], gameState = frozen(snapshot?.gameState ?? {});
  let buildState = frozen(snapshot?.buildState ?? {});
  const baseContext = clone(sourceContext ?? {});
  let context = snapshot?.context ?? baseContext, closed = new Map(snapshot?.closed ?? []);
  let raw = new Map((snapshot?.activeEvents ?? []).map(([r, events]) => [Number(r), events.map(frozen)]));
  let hashes = new Map(snapshot?.hashes ?? []), pending = new Map((snapshot?.pending ?? []).map(([seq, event]) => [seq, frozen(event)]));
  let playerRounds = new Map((snapshot?.playerRounds ?? []).map(([id, values]) => [id, new Set(values)]));
  let game = frozen(snapshot?.game ?? firstGame()), lastKind = snapshot?.lastKind ?? null;
  let pastGames = frozen(snapshot?.pastGames ?? []);
  // Whether this source reports Hearthstone game types at all (fixtures do not).
  let reportsGameTypes = snapshot?.reportsGameTypes === true;
  // Every round's seq span (all games), and the identity / round-close events
  // since the earliest game a boundary could still return to.
  let roundSpans = new Map(snapshot?.roundSpans ?? []);
  let identityLog = snapshot?.identityLog ?? [], closedLog = snapshot?.closedLog ?? [];
  let changedRounds = [], transaction = null;
  let stats = { extractedRounds: 0, loadedRounds: 0, verifiedBatches: 0 };
  // Immutable slim-round references change only when that round is dirty.
  // Complete server-only reads therefore reload a closed round at most once
  // per correction, without keeping its raw journal in the active-event cache.
  const fullRoundCache = new WeakMap();
  // contextAt is a pure function of (contextEvents, seq), and the set of
  // applicable context events only changes at appliesFrom/appliesThrough
  // breakpoints. Memoize one frozen context per breakpoint interval.
  let contextMemo = { events: null, identities: null, games: null, startSeq: null, points: [], values: new Map() };
  const contextAt = seq => {
    if (contextMemo.events !== contextEvents || contextMemo.identities !== identityLog
        || contextMemo.games !== pastGames || contextMemo.startSeq !== game.startSeq) {
      const points = new Set([game.startSeq, ...pastGames.map(view => view.game.startSeq)]);
      for (const entry of identityLog) if (entry.gameUuid) points.add(entry.seq);
      for (const event of contextEvents) {
        points.add(event.payload.appliesFromSeq ?? event.seq);
        if (event.payload.appliesThroughSeq != null) points.add(event.payload.appliesThroughSeq + 1);
      }
      contextMemo = { events: contextEvents, identities: identityLog, games: pastGames, startSeq: game.startSeq,
        points: [...points].sort((a, b) => a - b), values: new Map() };
    }
    const { points } = contextMemo;
    let low = 0, high = points.length;
    while (low < high) { const middle = (low + high) >> 1; if (points[middle] <= seq) low = middle + 1; else high = middle; }
    let value = contextMemo.values.get(low);
    if (!value) { value = Object.freeze(computeContextAt(seq)); contextMemo.values.set(low, value); }
    return value;
  };
  const computeContextAt = seq => {
    const startSeq = seq >= game.startSeq ? game.startSeq
      : pastGames.find(view => seq >= view.game.startSeq && seq <= view.throughSeq)?.game.startSeq ?? 1;
    let result = startSeq === 1 ? clone(baseContext) : { ...clone(baseContext), localRole: 'unknown',
      localPlayer: null, localPlayerId: null, perspectiveOwner: null, isSpectating: null };
    for (const event of contextEvents) {
      if (event.seq < startSeq) continue;
      const p = event.payload;
      if ((p.appliesFromSeq ?? event.seq) > seq) continue;
      if (p.appliesThroughSeq != null && seq > p.appliesThroughSeq) continue;
      const retroactive = p.appliesFromSeq != null && p.appliesFromSeq < event.seq;
      const targetInterval = p.targetIntervalId ?? (retroactive ? p.intervalId : null);
      if (targetInterval != null && result.intervalId !== targetInterval) continue;
      if (event.kind === 'session_context') result = mergePatch(result, p);
      else if (event.kind === 'role_changed') result = { ...result, localRole: p.after ?? p.localRole,
        intervalId: p.intervalId ?? (retroactive ? result.intervalId : `role:${event.seq}`) };
      else {
        let owner = result.perspectiveOwner;
        for (const key of ['after', 'perspectiveOwner', 'watchedPlayer', 'watchedPlayerId']) {
          if (Object.hasOwn(p, key)) { owner = p[key]; break; }
        }
        if (p.isSpectating === false && owner == null && result.localRole === 'player')
          owner = result.localPlayerId ?? null;
        result = { ...result, perspectiveOwner: owner,
          intervalId: p.intervalId ?? (retroactive ? result.intervalId : `perspective:${event.seq}`) };
      }
    }
    // Transport captures use agent-<capture>, while memory independently
    // reports the physical match UUID in identity_observed. The summary itself
    // must never establish that UUID, and another CREATE_GAME resets its scope.
    const physical = new Set(identityLog.filter(entry => entry.seq >= startSeq && entry.seq <= seq && entry.gameUuid)
      .map(entry => entry.gameUuid));
    return physical.size ? { ...result, physicalGameUuid: physical.size === 1 ? [...physical][0] : null } : result;
  };
  const inGame = event => event.seq >= game.startSeq;
  function rebuildIdentities() {
    const next = {};
    for (const entry of identityLog) if (entry.seq >= game.startSeq) for (const player of entry.rows)
      next[player.playerId] = frozen(mergePatch(next[player.playerId] ?? {}, player));
    identities = frozen(next);
  }
  function rebuildClosed() {
    closed = new Map(closedLog.filter(entry => entry.seq >= game.startSeq).map(entry => [entry.round, entry.evidence]));
  }
  function retainGame(endSeq) {
    if (endSeq < game.startSeq) return;
    const retainedRounds = {};
    for (const round of new Set([...Object.keys(rounds).map(Number), ...roundSpans.keys()])) {
      const span = roundSpans.get(round);
      if (span && (span[1] < game.startSeq || span[0] > endSeq)) continue;
      const values = roundEvents(round).filter(event => event.seq >= game.startSeq && event.seq <= endSeq);
      if (!values.length) continue;
      const extracted = extractRound(values, { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null });
      retainedRounds[round] = frozen(loadRoundEvents ? slimRound(extracted) : extracted);
    }
    if (!Object.keys(retainedRounds).length) return;
    const retained = frozen({ captureId, throughSeq: endSeq, context: contextAt(endSeq), selfContexts: selfContexts(endSeq), gameState, buildState,
      identities, rounds: retainedRounds, reportsGameTypes,
      game: { startSeq: game.startSeq, endSeq, uuid: game.uuid, startedAt: game.startedAt, gameType: game.gameType ?? null } });
    pastGames = frozen([...pastGames.filter(view => view.game.startSeq !== game.startSeq), retained]
      .sort((a, b) => a.game.startSeq - b.game.startSeq));
  }
  // Only original explicit context observations can establish a paired self
  // identity. An inherited context on a later game_started is not such proof.
  function selfContexts(endSeq = throughSeq, startSeq = game.startSeq) {
    return contextEvents.filter(event => event.seq >= startSeq && event.seq <= endSeq
      && event.kind === 'session_context' && event.payload.localRole === 'player'
      && event.payload.localPlayerId != null && event.payload.perspectiveOwner != null
      && String(event.payload.localPlayerId) === String(event.payload.perspectiveOwner)
      && event.payload.isSpectating !== true)
      .map(event => ({ ...contextAt(event.seq), observedSeq: event.seq }));
  }
  function correctRetainedContexts(event) {
    const from = event.payload.appliesFromSeq, to = event.payload.appliesThroughSeq ?? throughSeq;
    if (from == null) return;
    pastGames = frozen(pastGames.map(view => {
      if (view.throughSeq < from || view.game.startSeq > to) return view;
      const corrected = {};
      for (const [round, value] of Object.entries(view.rounds)) {
        if (value.lastSeq < from || value.firstSeq > to) { corrected[round] = value; continue; }
        const values = roundEvents(Number(round)).filter(e => e.seq >= view.game.startSeq && e.seq <= view.throughSeq);
        const extracted = extractRound(values, { round: Number(round), captureId, contextAt, confirmedBy: value.confirmedBy });
        corrected[round] = loadRoundEvents ? slimRound(extracted) : extracted;
        stats.extractedRounds++;
      }
      return { ...view, context: contextAt(view.throughSeq),
        selfContexts: selfContexts(view.throughSeq, view.game.startSeq), rounds: corrected };
    }));
  }
  /** Moves the summarized game; every round of either game is re-extracted. */
  function moveGame(next, dirty) {
    if (next.startSeq > game.startSeq) retainGame(next.startSeq - 1);
    // A tentative new session whose UUID proves it resumed the previous game
    // rejoins that game. Its preserved view is no longer a separate game.
    else if (next.startSeq < game.startSeq)
      pastGames = frozen(pastGames.filter(view => view.game.startSeq < next.startSeq));
    for (const round of Object.keys(rounds)) dirty.add(Number(round));
    game = frozen(next);
    for (const [round, span] of roundSpans) if (span[1] >= game.startSeq) dirty.add(round);
    rebuildIdentities(); rebuildClosed();
    context = contextAt(throughSeq);
    const keep = Math.min(game.startSeq, game.previous?.startSeq ?? game.startSeq);
    identityLog = identityLog.filter(entry => entry.seq >= keep);
    closedLog = closedLog.filter(entry => entry.seq >= keep);
  }
  function summary() {
    const result = { captureId, throughSeq, context, selfContexts: selfContexts(), gameState, buildState, identities, rounds,
      game: { startSeq: game.startSeq, uuid: game.uuid, startedAt: game.startedAt, gameType: game.gameType ?? null }, reportsGameTypes,
      gameClaims: rounds[0]?.claims ?? [], changedRounds, stats: { ...stats } };
    Object.defineProperty(result, 'claims', { enumerable: true,
      get: () => Object.values(rounds).flatMap(r => r.claims) });
    return result;
  }
  function begin() {
    transaction = { throughSeq, rounds, identities, contextEvents, gameState, buildState, context,
      closed, raw, hashes, pending, playerRounds, changedRounds, game, lastKind, reportsGameTypes, roundSpans, identityLog, closedLog,
      pastGames,
      stats: { ...stats }, newHashes: [], parent: transaction };
    raw = new Map(raw); pending = new Map(pending);
    closed = new Map(closed); playerRounds = new Map(playerRounds); roundSpans = new Map(roundSpans);
  }
  function rollback() {
    if (!transaction) return;
    for (const seq of transaction.newHashes) hashes.delete(seq);
    const point = transaction;
    ({ throughSeq, rounds, identities, contextEvents, gameState, buildState, context, closed, raw, hashes,
      pending, playerRounds, changedRounds, game, lastKind, reportsGameTypes, roundSpans, identityLog, closedLog, pastGames, stats } = point);
    transaction = point.parent;
  }
  function commit() {
    if (!transaction) return;
    if (transaction.parent) transaction.parent.newHashes.push(...transaction.newHashes);
    transaction = transaction.parent;
  }
  function roundEvents(round) {
    if (raw.has(round)) return raw.get(round);
    if (!rounds[round] && !roundSpans.has(round)) return [];
    if (!loadRoundEvents) throw new Error(`Closed round ${round} requires persistent event loader`);
    const events = loadRoundEvents(round);
    if (!Array.isArray(events)) throw new Error('Round loader must return an event array synchronously');
    const values = events.filter(e => (e.gameRound ?? 0) === round && e.seq <= throughSeq).sort((a, b) => a.seq - b.seq).map(frozen);
    raw.set(round, values); stats.loadedRounds++;
    return values;
  }
  function applyBatch(events, { contentHashes = null } = {}) {
    if (contentHashes != null && (!Array.isArray(contentHashes) || contentHashes.length !== events.length))
      throw new Error('Source event hashes must match the batch');
    const owns = !transaction; if (owns) begin();
    try {
      // The store rejects or filters every already-acknowledged seq before it
      // reaches the reducer, so applied hashes only need to live in SQLite.
      if (loadRoundEvents) for (const seq of hashes.keys()) if (seq <= throughSeq) hashes.delete(seq);
      const dirty = new Set(), mutableRounds = new Set();
      for (const [index, original] of events.entries()) {
        if (!Number.isSafeInteger(original.seq) || original.seq < 1 || !original.payload)
          throw new Error('Invalid source event');
        const hash = contentHashes?.[index] ?? contentHash(original), previous = hashes.get(original.seq);
        if (previous && previous !== hash) throw new Error('Source sequence content conflict');
        if (!previous) { hashes.set(original.seq, hash); transaction.newHashes.push(original.seq); pending.set(original.seq, frozen(loadRoundEvents ? original : clone(original))); }
      }
      while (pending.has(throughSeq + 1)) {
        const event = pending.get(throughSeq + 1); pending.delete(event.seq); throughSeq++;
        const round = event.gameRound ?? 0;
        const values = roundEvents(round);
        if (!mutableRounds.has(round)) {
          raw.set(round, values.filter(x => x.seq !== event.seq)); mutableRounds.add(round);
        }
        raw.get(round).push(event); dirty.add(round);
        const span = roundSpans.get(round); roundSpans.set(round, [span?.[0] ?? event.seq, event.seq]);
        if (event.kind === 'game_started' && lastKind !== 'session_interrupted')
          moveGame({ startSeq: event.seq, uuid: null, startedAt: event.observedAt ?? null, gameType: null,
            previous: { startSeq: game.startSeq, uuid: game.uuid, startedAt: game.startedAt, gameType: game.gameType ?? null, previous: null } }, dirty);
        const gameType = gameTypeOf(event);
        if (gameType) { reportsGameTypes = true; if (gameType !== game.gameType) game = frozen({ ...game, gameType }); }
        const uuid = event.kind === 'native_warband_summary' ? null : gameUuidOf(event);
        if (uuid && !game.uuid) {
          if (game.previous?.uuid === uuid) moveGame({ ...game.previous, previous: null }, dirty);
          else game = frozen({ ...game, uuid });
        }
        lastKind = event.kind;
        for (const id of eventSubjects(event)) {
          const key = String(id), values = new Set(playerRounds.get(key) ?? []); values.add(round); playerRounds.set(key, values);
        }
        if (CONTEXT_KINDS.has(event.kind)) {
          if (event.payload.appliesThroughSeq != null
              && (!Number.isSafeInteger(event.payload.appliesThroughSeq)
                || event.payload.appliesThroughSeq < (event.payload.appliesFromSeq ?? event.seq)))
            throw new Error('Invalid context correction sequence range');
          contextEvents = [...contextEvents, event]; context = contextAt(throughSeq);
          correctRetainedContexts(event);
          if (event.payload.appliesFromSeq != null) for (const [key, value] of Object.entries(rounds)) {
            if (value.lastSeq >= event.payload.appliesFromSeq
                && (event.payload.appliesThroughSeq == null || value.firstSeq <= event.payload.appliesThroughSeq)) dirty.add(Number(key));
          }
        }
        if (event.kind === 'game_state') gameState = frozen(mergePatch(gameState, event.payload));
        if (event.kind === 'game_build_observed') buildState = frozen(mergePatch(buildState, event.payload));
        if (IDENTITY_KINDS.has(event.kind) || event.kind === 'game_started') {
          if (event.kind !== 'player_names_restored' || event.payload.expectedGameUuid === context.gameUuid) {
            // Round extraction does not read identities; RoomAggregator remaps
            // every claim when a source's identities change, so an identity
            // event must not re-extract the player's whole history here.
            const rows = playerRows(event).filter(player => player.playerId != null);
            const physical = event.kind === 'identity_observed' && typeof event.payload.gameUuid === 'string'
              && event.payload.gameUuid && !event.payload.gameUuid.startsWith('agent-') ? event.payload.gameUuid : null;
            identityLog = [...identityLog, frozen({ seq: event.seq, rows, ...(physical ? { gameUuid: physical } : {}) })];
            if (physical) context = contextAt(throughSeq);
            const next = { ...identities };
            for (const player of rows) next[player.playerId] = frozen(mergePatch(next[player.playerId] ?? {}, player));
            identities = Object.freeze(next);
          }
        }
        if (event.kind === 'round_changed' && round > 1 && event.phase === 'recruit') {
          closed.set(round - 1, clone(event.evidence)); dirty.add(round - 1);
          closedLog = [...closedLog, frozen({ seq: event.seq, round: round - 1, evidence: clone(event.evidence) })];
        }
        if (event.kind === 'game_ended') for (const key of Object.keys(rounds)) dirty.add(Number(key));
      }
      rounds = { ...rounds };
      for (const round of sorted(dirty)) {
        const values = roundEvents(round).filter(inGame);
        if (!values.length) { delete rounds[round]; continue; }
        rounds[round] = frozen(extractRound(values, { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null }));
        stats.extractedRounds++;
      }
      changedRounds = sorted(dirty);
      if (verify) {
        for (const round of Object.keys(rounds).map(Number)) {
          const values = roundEvents(round).filter(inGame);
          const fresh = extractRound(values, { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null });
          assert.deepEqual(rounds[round], rounds[round]?.slim ? slimRound(fresh) : fresh);
        }
        stats.verifiedBatches++;
      }
      // Closed-round raw events have an indexed persistent source. Keep only the
      // compact immutable summary in memory; late facts really reload that round.
      if (loadRoundEvents) for (const round of closed.keys()) {
        raw.delete(round);
        if (rounds[round] && !rounds[round].slim) rounds[round] = frozen(slimRound(rounds[round]));
      }
      const result = { dirtyRounds: changedRounds, summary: summary() };
      if (owns) commit(); return result;
    } catch (error) { if (owns) rollback(); throw error; }
  }
  return {
    begin, commit, rollback, applyBatch, getSummary: summary,
    getGameViews() {
      const current = summary();
      current.game.endSeq = throughSeq;
      return [...pastGames, current];
    },
    getGameRound(viewStartSeq, round) {
      if (viewStartSeq === game.startSeq) return this.getRound(round);
      const view = pastGames.find(value => value.game.startSeq === viewStartSeq), value = view?.rounds?.[round];
      if (!value?.slim) return value ?? null;
      let complete = fullRoundCache.get(value);
      if (!complete) {
        // The index loader may return this round from several physical games.
        // Keep only this view's acknowledged interval and original event owners.
        const values = roundEvents(round).filter(event => event.seq >= viewStartSeq && event.seq <= view.throughSeq);
        complete = frozen(extractRound(values, { round, captureId, contextAt, confirmedBy: value.confirmedBy }));
        fullRoundCache.set(value, complete); raw.delete(round);
      }
      return complete;
    },
    getRound(round) {
      const value = rounds[round];
      if (!value?.slim) return value ?? null;
      let complete = fullRoundCache.get(value);
      if (!complete) {
        complete = frozen(extractRound(roundEvents(round).filter(inGame), { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null }));
        fullRoundCache.set(value, complete); raw.delete(round);
      }
      return complete;
    },
    snapshot({ copy = true } = {}) {
      const value = { captureId, throughSeq, context, contextEvents, gameState, buildState, identities, rounds,
        closed: [...closed], activeEvents: [...raw], hashes: [...hashes], pending: [...pending],
        playerRounds: [...playerRounds].map(([id, values]) => [id, [...values]]),
        game, lastKind, reportsGameTypes, roundSpans: [...roundSpans], identityLog, closedLog, pastGames };
      return copy ? clone(value) : value;
    },
  };
}
