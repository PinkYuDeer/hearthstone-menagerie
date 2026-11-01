import { createRoomAggregator } from './room-aggregator.mjs';
import { contentHash } from './store.mjs';

const roomIdOf = capture => capture?.context?.roomId;
const latestRound = summary => Math.max(0, ...Object.keys(summary?.rounds ?? {}).map(Number).filter(Number.isFinite));
// A judge's beta test restart starts a new attempt within the same website
// round. Captures last bound to an earlier attempt belong to the discarded
// game and must not merge into (or conflict with) the new one.
const sameAttempt = (capture, context) => (capture?.context?.attemptId ?? null) === (context?.attemptId ?? null);
// A source's current game that began before this room round (a backlog from
// an earlier day, the previous round's game) never enters the round. Ten
// minutes absorb the companion's clock skew.
const EARLIER_GAME_MS = 10 * 60_000;
// Only Battlegrounds enters a room: a ranked or casual match played while
// waiting stays out, as does a new game until it reports its type.
const otherMode = summary => summary?.reportsGameTypes === true && !/^GT_BATTLEGROUNDS/.test(summary.game?.gameType ?? '');
const earlierGame = (summary, webState) => {
  const started = Date.parse(summary?.game?.startedAt ?? ''), floor = Date.parse(webState?.roundStartedAt ?? '');
  return Number.isFinite(started) && Number.isFinite(floor) && started < floor - EARLIER_GAME_MS;
};

/** Bridges durable source summaries into the persistent room projection. */
export function createRoomConsumer(store, { now = Date.now, sourceTtlMs = 20_000 } = {}) {
  if (!Number.isSafeInteger(sourceTtlMs) || sourceTtlMs < 1) throw new Error('invalid_clock_source_ttl');
  const rooms = new Map(), contextSignatures = new Map();
  const roomRounds = new Map();
  // Rebuild a room after restart from what each seal already persisted:
  // room_events give applied facts, reviews and emitted ids; control records
  // give seal hashes; the store's recovered SourceReducers give current claims.
  function restoredState(roomId, lastRev) {
    const applied = new Map(), reviews = new Map(), emitted = [], seals = [];
    for (const event of store.readRoomEventsForRoom(roomId)) {
      emitted.push(event.eventId);
      const type = event.type ?? (event.key.startsWith('review/') ? 'review' : 'fact');
      if (type === 'review') reviews.set(`${event.key.slice('review/'.length)}#${event.value.reason}`, { hash: contentHash(event.value), ...event.value });
      else applied.set(event.key, { value: event.value, valueHash: contentHash(event.value), ...(type === 'manual' ? { manual: true } : {}) });
    }
    for (const record of store.readControlRecords(roomId)) if (record.payload?.sealHash) seals.push([record.controlId, record.payload.sealHash]);
    return { revision: lastRev, applied: [...applied], reviews: [...reviews], seals, emitted };
  }
  function projection(roomId) {
    const context = store.getRoomContext(roomId);
    const signature = context ? contentHash(context) : null;
    let room = rooms.get(roomId);
    if (room && contextSignatures.get(roomId) === signature) return room;
    rooms.delete(roomId);
    const saved = store.getRoomState(roomId);
    if (!saved?.context) return null;
    room = createRoomAggregator({ context: saved.context, state: restoredState(roomId, saved.lastRev) });
    contextSignatures.set(roomId, signature);
    const webState = store.getRoomStatus(roomId).webState;
    for (const capture of store.listRoomCaptures(roomId)) {
      if (!sameAttempt(capture, saved.context)) continue;
      const summary = store.getSourceSummary(capture.captureId);
      if (summary?.throughSeq && !earlierGame(summary, webState) && !otherMode(summary)) {
        room.updateSource({ sourceId: capture.captureId, accountId: capture.accountId,
          summary, webState: { state: 'in_room', roomId }, classification: capture.classification });
        room.setAvailability(capture.captureId, capture.status?.clockAvailable !== false);
      }
    }
    rooms.set(roomId, room);
    return room;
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
    if (!room || !sameAttempt(capture, context)) {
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
      room.setAvailability(capture.captureId, false);
      const sealed = room.seal({ sealId, gameRound: latestRound(summary) || null });
      store.commitCaptureLiveness({ captureId: capture.captureId,
        status: { ...heartbeat, clockAvailable: false, clockUnavailableThroughSeq: summary.throughSeq,
          clockUnavailableAt: expiredAt },
        roomSeal: { roomId, sealId, control: { ...control, sealHash: sealed.sealHash }, events: sealed.events } });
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
    if (!sameAttempt(capture, store.getRoomContext(roomId))) return { skipped: true, reason: 'earlier_attempt' };
    const summary = store.getSourceSummary(captureId);
    if (earlierGame(summary, store.getRoomStatus(roomId).webState)) return { skipped: true, reason: 'earlier_game' };
    if (otherMode(summary)) return { skipped: true, reason: 'not_battlegrounds' };
    room.updateSource({ sourceId: captureId, accountId: capture.accountId,
      summary, webState: { state: 'in_room', roomId }, classification: capture.classification });
    const unavailableThroughSeq = capture.status?.clockUnavailableThroughSeq ?? 0;
    const resumedBoundarySeq = capture.status?.clockAvailable === false ? Math.max(0,
      ...Object.values(summary.rounds ?? {}).flatMap(round => round.claims ?? [])
        .filter(claim => claim.kind === 'game.clock' && claim.value?.available === true && claim.sourceSeq > unavailableThroughSeq)
        .map(claim => claim.sourceSeq)) : 0;
    room.setAvailability(captureId, capture.status?.clockAvailable !== false || resumedBoundarySeq > 0);
    const round = latestRound(summary);
    roomRounds.set(roomId, Math.max(roomRounds.get(roomId) ?? 0, round));
    const sealId = `auto-${captureId}-${summary.throughSeq}`;
    const sealed = room.seal({ sealId, gameRound: round || null, final: summary.gameClaims?.some(x => x.kind === 'game.ended') === true });
    const roomSeal = { roomId, sealId,
      control: { type: 'source_update', captureId, throughSeq: summary.throughSeq, gameRound: round || null,
        ...(resumedBoundarySeq ? { sourceAvailable: true, resumedBoundarySeq, unavailableThroughSeq } : {}),
        sealHash: sealed.sealHash }, events: sealed.events };
    let committed;
    try {
      committed = resumedBoundarySeq ? store.commitCaptureLiveness({ captureId,
        status: { clockAvailable: true, clockResumedBoundarySeq: resumedBoundarySeq }, roomSeal }).committed : store.commitRoomSeal(roomSeal);
    } catch (error) { rooms.delete(roomId); throw error; }
    return { ...committed, roomId, emitted: sealed.events.length };
  }
  return {
    accept, heartbeat, expire,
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
