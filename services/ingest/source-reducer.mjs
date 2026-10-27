import assert from 'node:assert/strict';
import { contentHash } from './store.mjs';
import { CONTEXT_KINDS, IDENTITY_KINDS, eventSubjects, extractRound, playerRows } from './extractors.mjs';

const clone = value => structuredClone(value);
const sorted = values => [...values].sort((a, b) => a - b);
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); for (const child of Object.values(value)) frozen(child);
  }
  return value;
}
function mergePatch(previous, patch) {
  const result = { ...previous };
  for (const [key, value] of Object.entries(patch)) result[key] = clone(value);
  return result;
}

export function createSourceReducer({ captureId, verify = false, loadRoundEvents, snapshot, sourceContext = {} } = {}) {
  if (!captureId) throw new Error('SourceReducer requires captureId');
  let throughSeq = snapshot?.throughSeq ?? 0;
  let rounds = snapshot?.rounds ?? {}, identities = snapshot?.identities ?? {};
  let contextEvents = snapshot?.contextEvents ?? [], gameState = snapshot?.gameState ?? {};
  let buildState = snapshot?.buildState ?? {};
  const baseContext = clone(sourceContext ?? {});
  let context = snapshot?.context ?? baseContext, closed = new Map(snapshot?.closed ?? []);
  let raw = new Map((snapshot?.activeEvents ?? []).map(([r, events]) => [Number(r), events]));
  let hashes = new Map(snapshot?.hashes ?? []), pending = new Map(snapshot?.pending ?? []);
  let playerRounds = new Map((snapshot?.playerRounds ?? []).map(([id, values]) => [id, new Set(values)]));
  let changedRounds = [], transaction = null;
  let stats = { extractedRounds: 0, loadedRounds: 0, verifiedBatches: 0 };
  const contextAt = seq => {
    let result = clone(baseContext);
    for (const event of contextEvents) {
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
    return result;
  };
  function summary() {
    const result = { captureId, throughSeq, context, gameState, buildState, identities, rounds,
      gameClaims: rounds[0]?.claims ?? [], changedRounds, stats: { ...stats } };
    Object.defineProperty(result, 'claims', { enumerable: true,
      get: () => Object.values(rounds).flatMap(r => r.claims) });
    return result;
  }
  function begin() {
    transaction = { throughSeq, rounds, identities, contextEvents, gameState, buildState, context,
      closed, raw, hashes, pending, playerRounds, changedRounds, stats: { ...stats }, newHashes: [], parent: transaction };
    raw = new Map(raw); pending = new Map(pending);
    closed = new Map(closed); playerRounds = new Map(playerRounds);
  }
  function rollback() {
    if (!transaction) return;
    for (const seq of transaction.newHashes) hashes.delete(seq);
    const point = transaction;
    ({ throughSeq, rounds, identities, contextEvents, gameState, buildState, context, closed, raw, hashes,
      pending, playerRounds, changedRounds, stats } = point);
    transaction = point.parent;
  }
  function commit() {
    if (!transaction) return;
    if (transaction.parent) transaction.parent.newHashes.push(...transaction.newHashes);
    transaction = transaction.parent;
  }
  function roundEvents(round) {
    if (raw.has(round)) return raw.get(round);
    if (!rounds[round]) return [];
    if (!loadRoundEvents) throw new Error(`Closed round ${round} requires persistent event loader`);
    const events = loadRoundEvents(round);
    if (!Array.isArray(events)) throw new Error('Round loader must return an event array synchronously');
    const values = events.filter(e => (e.gameRound ?? 0) === round && e.seq <= throughSeq).sort((a, b) => a.seq - b.seq);
    raw.set(round, values); stats.loadedRounds++;
    return values;
  }
  function applyBatch(events, { contentHashes = null } = {}) {
    if (contentHashes != null && (!Array.isArray(contentHashes) || contentHashes.length !== events.length))
      throw new Error('Source event hashes must match the batch');
    const owns = !transaction; if (owns) begin();
    try {
      const dirty = new Set(), mutableRounds = new Set();
      for (const [index, original] of events.entries()) {
        if (!Number.isSafeInteger(original.seq) || original.seq < 1 || !original.payload)
          throw new Error('Invalid source event');
        const hash = contentHashes?.[index] ?? contentHash(original), previous = hashes.get(original.seq);
        if (previous && previous !== hash) throw new Error('Source sequence content conflict');
        if (!previous) { hashes.set(original.seq, hash); transaction.newHashes.push(original.seq); pending.set(original.seq, clone(original)); }
      }
      while (pending.has(throughSeq + 1)) {
        const event = pending.get(throughSeq + 1); pending.delete(event.seq); throughSeq++;
        const round = event.gameRound ?? 0;
        const values = roundEvents(round);
        if (!mutableRounds.has(round)) {
          raw.set(round, values.filter(x => x.seq !== event.seq)); mutableRounds.add(round);
        }
        raw.get(round).push(event); dirty.add(round);
        for (const id of eventSubjects(event)) {
          const key = String(id), values = new Set(playerRounds.get(key) ?? []); values.add(round); playerRounds.set(key, values);
        }
        if (CONTEXT_KINDS.has(event.kind)) {
          if (event.payload.appliesThroughSeq != null
              && (!Number.isSafeInteger(event.payload.appliesThroughSeq)
                || event.payload.appliesThroughSeq < (event.payload.appliesFromSeq ?? event.seq)))
            throw new Error('Invalid context correction sequence range');
          contextEvents = [...contextEvents, event]; context = contextAt(throughSeq);
          if (event.payload.appliesFromSeq != null) for (const [key, value] of Object.entries(rounds)) {
            if (value.lastSeq >= event.payload.appliesFromSeq
                && (event.payload.appliesThroughSeq == null || value.firstSeq <= event.payload.appliesThroughSeq)) dirty.add(Number(key));
          }
        }
        if (event.kind === 'game_state') gameState = mergePatch(gameState, event.payload);
        if (event.kind === 'game_build_observed') buildState = mergePatch(buildState, event.payload);
        if (IDENTITY_KINDS.has(event.kind) || event.kind === 'game_started') {
          if (event.kind !== 'player_names_restored' || event.payload.expectedGameUuid === context.gameUuid) {
            identities = { ...identities };
            for (const player of playerRows(event)) if (player.playerId != null) {
              identities[player.playerId] = frozen(mergePatch(identities[player.playerId] ?? {}, player));
              for (const affected of playerRounds.get(String(player.playerId)) ?? []) dirty.add(affected);
            }
          }
        }
        if (event.kind === 'round_changed' && round > 1 && event.phase === 'recruit') {
          closed.set(round - 1, clone(event.evidence)); dirty.add(round - 1);
        }
        if (event.kind === 'game_ended') for (const key of Object.keys(rounds)) dirty.add(Number(key));
      }
      rounds = { ...rounds };
      for (const round of sorted(dirty)) {
        const values = roundEvents(round);
        rounds[round] = frozen(extractRound(values, { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null }));
        stats.extractedRounds++;
      }
      changedRounds = sorted(dirty);
      if (verify) {
        for (const round of Object.keys(rounds).map(Number)) {
          const values = roundEvents(round);
          assert.deepEqual(rounds[round], extractRound(values, { round, captureId, contextAt, confirmedBy: closed.get(round) ?? null }));
        }
        stats.verifiedBatches++;
      }
      // Closed-round raw events have an indexed persistent source. Keep only the
      // compact immutable summary in memory; late facts really reload that round.
      if (loadRoundEvents) for (const round of closed.keys()) raw.delete(round);
      const result = { dirtyRounds: changedRounds, summary: summary() };
      if (owns) commit(); return result;
    } catch (error) { if (owns) rollback(); throw error; }
  }
  return {
    begin, commit, rollback, applyBatch, getSummary: summary,
    getRound(round) { return rounds[round] ?? null; },
    snapshot() {
      return clone({ captureId, throughSeq, context, contextEvents, gameState, buildState, identities, rounds,
        closed: [...closed], activeEvents: [...raw], hashes: [...hashes], pending: [...pending],
        playerRounds: [...playerRounds].map(([id, values]) => [id, [...values]]) });
    },
  };
}
