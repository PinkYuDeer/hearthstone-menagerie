import { createRoomAggregator } from './room-aggregator.mjs';
import { contentHash } from './store.mjs';
import { createRuleSnapshot, RULE_SNAPSHOT_VERSION, RULE_SNAPSHOT_EXTRACTION_REVISION, ruleSnapshotContextSignature } from './rule-snapshot.mjs';
import { sourceRosterBindings } from './source-roster-bindings.mjs';
import { gameLobbyIdentity } from './lobby-identity.mjs';

const roomIdOf = capture => capture?.context?.roomId;
const latestRound = summary => Math.max(0, ...Object.keys(summary?.rounds ?? {}).map(Number).filter(Number.isFinite));
// A judge's beta test restart starts a new attempt within the same website
// round. Captures last bound to an earlier attempt belong to the discarded
// game and must not merge into (or conflict with) the new one.
const sameAttempt = (capture, context) => (capture?.context?.attemptId ?? null) === (context?.attemptId ?? null);
const sameScope = (capture, context) => sameAttempt(capture, context)
  && (capture?.context?.roomRound ?? null) === (context?.roomRound ?? null);
// A source's current game that began before this room round (a backlog from
// an earlier day, the previous round's game) never enters the round. A grace
// window would admit the last game's roster into a newly created room.
// Only Battlegrounds enters a room: a ranked or casual match played while
// waiting stays out, as does a new game until it reports its type.
const otherMode = summary => summary?.reportsGameTypes === true && !/^GT_BATTLEGROUNDS/.test(summary.game?.gameType ?? '');
const earlierGame = (summary, webState) => {
  const started = Date.parse(summary?.game?.startedAt ?? ''), floor = Date.parse(webState?.roundStartedAt ?? '');
  return Number.isFinite(started) && Number.isFinite(floor) && started < floor;
};

/** Bridges durable source summaries into the persistent room projection. */
export function createRoomConsumer(store, { now = Date.now, sourceTtlMs = 20_000 } = {}) {
  if (!Number.isSafeInteger(sourceTtlMs) || sourceTtlMs < 1) throw new Error('invalid_clock_source_ttl');
  const rooms = new Map(), contextSignatures = new Map();
  const roomRounds = new Map();
  function roomInputs(roomId) {
    let context = store.getRoomContext(roomId);
    const webState = store.getRoomStatus(roomId).webState;
    if (!context) return { context, webState, candidates: [] };
    const candidates = [];
    for (const capture of store.listRoomCaptures(roomId).filter(capture => sameScope(capture, context))) {
      const views = (store.getSourceGameViews?.(capture.captureId) ?? [store.getSourceSummary(capture.captureId)])
        .filter(summary => summary?.throughSeq && !earlierGame(summary, webState) && !otherMode(summary));
      // Keep the first physical player game in this attempt. A later watched
      // game contributes separately, preserving the original own terminal data.
      const own = summary => (summary.selfContexts ?? [summary.context]).some(c => c?.localRole === 'player'
        && c.isSpectating !== true && c.localPlayerId != null && c.perspectiveOwner != null
        && String(c.localPlayerId) === String(c.perspectiveOwner));
      const first = views.find(view => own(view) && gameLobbyIdentity(view.identities)) ?? views[0];
      if (!first) continue;
      for (const view of views.filter(view => (view.game?.startSeq ?? 1) >= (first.game?.startSeq ?? 1))) {
        const sourceId = view === first ? capture.captureId : `${capture.captureId}@${view.game?.startSeq ?? 1}`;
        const gameUuid = context.sourceGameUuids?.[capture.captureId] ?? view.context?.gameUuid;
        if (typeof gameUuid === 'string' && gameUuid) context = { ...context,
          sourceGameUuids: { ...context.sourceGameUuids, [sourceId]: gameUuid } };
        candidates.push({ sourceId, transportCaptureId: capture.captureId, viewStartSeq: view.game?.startSeq ?? null,
          accountId: capture.accountId, summary: { ...view, captureId: sourceId,
            gameClaims: view.gameClaims ?? view.rounds?.[0]?.claims ?? [] } });
      }
    }
    context = sourceRosterBindings(context, candidates);
    // A shared agent-* key is a transport alias. Native summaries additionally
    // require the canonical source's independently observed physical UUID;
    // identical accounts in a later rematch must not corroborate this game.
    if (context.gameUuid?.startsWith('agent-')) {
      const anchor = candidates.find(source => source.sourceId === source.transportCaptureId
        && source.summary.context?.gameUuid === context.gameUuid
        && context.lobbyFingerprint && context.sourceLobbyFingerprints?.[source.sourceId] === context.lobbyFingerprint);
      context = { ...context, nativePhysicalGameUuid: anchor?.summary.context?.physicalGameUuid ?? null };
    }
    return { context, webState, candidates };
  }
  // Rebuild a room after restart from what each seal already persisted:
  // room_events give applied facts, reviews and emitted ids; control records
  // give seal hashes; the store's recovered SourceReducers give current claims.
  function restoredState(roomId, lastRev) {
    const applied = new Map(), reviews = new Map(), emitted = [], seals = [];
    for (const event of store.readRoomEventsForRoom(roomId)) {
      emitted.push(event.eventId);
      const type = event.type ?? (event.key.startsWith('review/') ? 'review' : 'fact');
      if (type === 'review') reviews.set(`${event.key.slice('review/'.length)}#${event.value.reason}`, { hash: contentHash(event.value), ...event.value });
      else if (type !== 'rule_snapshot') {
        applied.set(event.key, { value: event.value, valueHash: contentHash(event.value), ...(type === 'manual' ? { manual: true } : {}) });
        if (type === 'fact') for (const slot of reviews.keys()) if (slot.startsWith(`${event.key}#`)) reviews.delete(slot);
      }
    }
    for (const record of store.readControlRecords(roomId)) if (record.payload?.sealHash) seals.push([record.controlId, record.payload.sealHash]);
    return { revision: lastRev, applied: [...applied], reviews: [...reviews], seals, emitted };
  }
  function projection(roomId) {
    const { context, webState, candidates } = roomInputs(roomId);
    // The lobby/draw boundary can advance without changing the roster or
    // bindings. Rebuild so a previously cached source cannot bypass the gate.
    const signature = context ? JSON.stringify([ruleSnapshotContextSignature(context), webState?.roundStartedAt ?? null]) : null;
    let room = rooms.get(roomId);
    if (room && contextSignatures.get(roomId) === signature) { room.updateContext(context); return room; }
    rooms.delete(roomId);
    const saved = store.getRoomState(roomId);
    if (!saved?.context) return null;
    room = createRoomAggregator({ context, state: restoredState(roomId, saved.lastRev) });
    contextSignatures.set(roomId, signature);
    for (const source of candidates) {
      room.updateSource({ ...source, webState: { state: 'in_room', roomId } });
      room.setAvailability(source.sourceId, store.getCapture(source.transportCaptureId).status?.clockAvailable !== false);
    }
    rooms.set(roomId, room);
    return room;
  }
  function snapshotFor(roomId) {
    const { context, candidates } = roomInputs(roomId);
    if (!context?.gameUuid || !Number.isSafeInteger(context.roomRound) || !Array.isArray(context.players)) return {};
    if (!candidates.length) return {};
    const sourceWatermarks = Object.fromEntries(candidates.map(source => [source.sourceId, source.summary.throughSeq]));
    const inputSignature = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: RULE_SNAPSHOT_EXTRACTION_REVISION,
      identity: ruleSnapshotContextSignature(context), sourceWatermarks });
    const latest = store.getLatestRuleSnapshotRef(roomId);
    if (latest?.inputSignature === inputSignature) return {
      ruleSnapshotRef: { snapshotId: latest.snapshotId, digest: latest.digest }, sourceWatermarks, ruleSnapshotInput: inputSignature,
    };
    const sources = candidates.map(source => ({ sourceId: source.sourceId, transportCaptureId: source.transportCaptureId, accountId: source.accountId,
      summary: { captureId: source.summary.captureId, throughSeq: source.summary.throughSeq,
        identities: source.summary.identities ?? {} },
      rounds: Object.fromEntries(Object.keys(source.summary.rounds ?? {})
        .map(round => [round, source.viewStartSeq != null && store.getSourceGameRound
          ? store.getSourceGameRound(source.transportCaptureId, source.viewStartSeq, Number(round))
          : store.getSourceRound(source.transportCaptureId, Number(round))])) }));
    const ruleSnapshot = createRuleSnapshot({ context, sources });
    return { ruleSnapshot, ruleSnapshotInput: inputSignature, sourceWatermarks, notifyRuleSnapshot: latest?.digest !== ruleSnapshot.digest,
      ruleSnapshotRef: { snapshotId: `rules-${ruleSnapshot.digest}`, digest: ruleSnapshot.digest } };
  }
  function sealRoom(roomId, room, options, control, snapshot = snapshotFor(roomId)) {
    const sealed = room.seal({ ...options, sourceWatermarks: snapshot.sourceWatermarks ?? {},
      ruleSnapshotRef: snapshot.ruleSnapshotRef, notifyRuleSnapshot: snapshot.notifyRuleSnapshot });
    return { sealed, roomSeal: { roomId, sealId: options.sealId, control: { ...control, sealHash: sealed.sealHash,
      ...(snapshot.ruleSnapshotRef ? { ruleSnapshotRef: snapshot.ruleSnapshotRef, sourceWatermarks: snapshot.sourceWatermarks } : {}) },
    events: sealed.events, ruleSnapshot: snapshot.ruleSnapshot, ruleSnapshotInput: snapshot.ruleSnapshotInput } };
  }
  function expireCapture(capture, at, heartbeatAt = null) {
    const roomId = roomIdOf(capture), status = capture.status ?? {};
    const lastSeenAt = Number.isSafeInteger(status.lastSeenAt) && status.lastSeenAt >= 0 ? status.lastSeenAt : null;
    const expiredAt = lastSeenAt === null ? null : lastSeenAt + sourceTtlMs;
    const heartbeat = heartbeatAt === null ? {} : { lastSeenAt: Math.max(lastSeenAt ?? 0, heartbeatAt) };
    if (status.clockAvailable === false || expiredAt !== null && at < expiredAt || !roomId) {
      if (heartbeatAt !== null) store.commitCaptureLiveness({ captureId: capture.captureId, status: heartbeat });
      return { expired: false };
    }
    const context = store.getRoomContext(roomId), room = context && projection(roomId);
    if (!room || !sameScope(capture, context)) {
      if (heartbeatAt !== null) store.commitCaptureLiveness({ captureId: capture.captureId, status: heartbeat });
      return { expired: false };
    }
    // A newly created capture has not supplied any phase yet. Start its
    // trusted heartbeat without creating a spurious offline control record.
    const summary = store.getSourceSummary(capture.captureId);
    if (!summary?.throughSeq) {
      if (heartbeatAt !== null) store.commitCaptureLiveness({ captureId: capture.captureId, status: heartbeat });
      return { expired: false };
    }
    const control = { type: 'source_unavailable', captureId: capture.captureId, throughSeq: summary.throughSeq,
      lastSeenAt, expiredAt, sourceTtlMs, reason: lastSeenAt === null ? 'heartbeat_unobserved' : 'heartbeat_expired' };
    const sealId = `source-unavailable-${contentHash({ ...control, roomId, roomRound: context.roomRound, gameUuid: context.gameUuid })}`;
    try {
      for (const source of roomInputs(roomId).candidates.filter(source => source.transportCaptureId === capture.captureId))
        room.setAvailability(source.sourceId, false);
      const { sealed, roomSeal } = sealRoom(roomId, room, { sealId, gameRound: latestRound(summary) || null }, control);
      store.commitCaptureLiveness({ captureId: capture.captureId,
        status: { ...heartbeat, clockAvailable: false, clockUnavailableThroughSeq: summary.throughSeq,
          clockUnavailableAt: expiredAt },
        roomSeal });
      return { expired: true, roomId, captureId: capture.captureId, sealId, emitted: sealed.events.length };
    } catch (error) { rooms.delete(roomId); throw error; }
  }
  function heartbeat(captureId, at = now()) {
    if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid_capture_heartbeat');
    return expireCapture(store.getCapture(captureId), at, at);
  }
  function expire(at = now()) {
    if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid_capture_expiry');
    return store.listCaptures().map(capture => expireCapture(capture, at)).filter(result => result.expired);
  }
  function accept(captureId) {
    const capture = store.getCapture(captureId), roomId = roomIdOf(capture);
    if (!roomId) return { skipped: true, reason: 'capture_without_room' };
    // Roster revisions and same-revision source binding additions rebuild
    // from durable facts, preserving prior seals while every source remaps.
    const room = projection(roomId);
    if (!room) return { skipped: true, reason: 'room_context_missing' };
    if (!sameScope(capture, store.getRoomContext(roomId))) return { skipped: true, reason: 'earlier_attempt' };
    const summary = store.getSourceSummary(captureId);
    const views = roomInputs(roomId).candidates.filter(source => source.transportCaptureId === captureId);
    const rejected = earlierGame(summary, store.getRoomStatus(roomId).webState) ? 'earlier_game'
      : otherMode(summary) ? 'not_battlegrounds' : null;
    // A delayed batch may contain the player's valid room game followed by a
    // ranked or not-yet-classified game. Filter each physical view above;
    // the latest game must not suppress the earlier room evidence's seal.
    if (rejected && !views.length) {
      rooms.delete(roomId);
      return { skipped: true, reason: rejected };
    }
    for (const source of views) room.updateSource({ ...source, webState: { state: 'in_room', roomId } });
    const unavailableThroughSeq = capture.status?.clockUnavailableThroughSeq ?? 0;
    const resumedBoundarySeq = capture.status?.clockAvailable === false ? Math.max(0,
      ...Object.values(summary.rounds ?? {}).flatMap(round => round.claims ?? [])
        .filter(claim => claim.kind === 'game.clock' && claim.value?.available === true && claim.sourceSeq > unavailableThroughSeq)
        .map(claim => claim.sourceSeq)) : 0;
    for (const source of views) room.setAvailability(source.sourceId, capture.status?.clockAvailable !== false || resumedBoundarySeq > 0);
    const round = Math.max(0, ...views.map(source => latestRound(source.summary)));
    roomRounds.set(roomId, Math.max(roomRounds.get(roomId) ?? 0, round));
    const scope = ruleSnapshotContextSignature(roomInputs(roomId).context);
    const sealId = `auto-${contentHash({ captureId, throughSeq: summary.throughSeq, scope })}`;
    const prior = store.getControlRecord(sealId);
    if (prior) return { duplicate: true, roomId, lastRev: store.getRoomStatus(roomId).lastRev, emitted: 0 };
    const { sealed, roomSeal } = sealRoom(roomId, room,
      { sealId, gameRound: round || null, final: summary.gameClaims?.some(x => x.kind === 'game.ended') === true },
      { type: 'source_update', captureId, throughSeq: summary.throughSeq, gameRound: round || null,
        ...(resumedBoundarySeq ? { sourceAvailable: true, resumedBoundarySeq, unavailableThroughSeq } : {}) });
    let committed;
    try {
      committed = resumedBoundarySeq ? store.commitCaptureLiveness({ captureId,
        status: { clockAvailable: true, clockResumedBoundarySeq: resumedBoundarySeq }, roomSeal }).committed : store.commitRoomSeal(roomSeal);
    } catch (error) { rooms.delete(roomId); throw error; }
    return { ...committed, roomId, emitted: sealed.events.length };
  }
  return {
    accept, heartbeat, expire,
    contextChanged(roomId) {
      const room = projection(roomId);
      if (!room) return { skipped: true, reason: 'room_context_missing' };
      const context = store.getRoomContext(roomId), captures = store.listRoomCaptures(roomId)
        .filter(capture => sameScope(capture, context));
      const sourceWatermarks = Object.fromEntries(captures.map(capture => [capture.captureId, store.getSourceSummary(capture.captureId)?.throughSeq ?? 0]));
      if (!Object.values(sourceWatermarks).some(Boolean)) return { skipped: true, reason: 'source_evidence_missing' };
      const snapshot = snapshotFor(roomId);
      if (!snapshot.ruleSnapshot) return { duplicate: true, emitted: 0 };
      const signature = ruleSnapshotContextSignature(roomInputs(roomId).context);
      const sealId = `context-${contentHash({ input: snapshot.ruleSnapshotInput, digest: snapshot.ruleSnapshot.digest })}`;
      if (store.getControlRecord(sealId)) return { duplicate: true };
      try {
        const { sealed, roomSeal } = sealRoom(roomId, room, { sealId }, { type: 'context_remap', signature }, snapshot);
        const committed = store.commitRoomSeal(roomSeal);
        return { ...committed, emitted: sealed.events.length };
      } catch (error) { rooms.delete(roomId); throw error; }
    },
    // A failed transaction may have left seals in memory that never reached
    // SQLite; drop those rooms so the next access rebuilds them from disk.
    invalidate(captureIds = null) {
      if (!captureIds) { rooms.clear(); return; }
      for (const captureId of captureIds) {
        try { const roomId = roomIdOf(store.getCapture(captureId)); if (roomId) rooms.delete(roomId); } catch { rooms.clear(); }
      }
    },
    status(roomId) {
      const room = projection(roomId);
      if (!room) return store.getRoomStatus(roomId);
      const base = store.getRoomStatus(roomId);
      const status = room.status({ gameRound: roomRounds.get(roomId) || null });
      return { ...base, ...status, context: base.context };
    },
  };
}
