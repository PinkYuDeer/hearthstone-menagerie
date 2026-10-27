import { createRoomAggregator } from './room-aggregator.mjs';

const roomIdOf = capture => capture?.context?.roomId;
const latestRound = summary => Math.max(0, ...Object.keys(summary?.rounds ?? {}).map(Number).filter(Number.isFinite));

/** Bridges durable source summaries into the persistent room projection. */
export function createRoomConsumer(store) {
  const rooms = new Map();
  const roomRounds = new Map();
  function projection(roomId) {
    let room = rooms.get(roomId);
    if (room) return room;
    const saved = store.getRoomState(roomId);
    if (!saved?.context) return null;
    room = createRoomAggregator({ context: saved.context, state: saved.state });
    rooms.set(roomId, room);
    return room;
  }
  function accept(captureId) {
    const capture = store.getCapture(captureId), roomId = roomIdOf(capture);
    if (!roomId) return { skipped: true, reason: 'capture_without_room' };
    const room = projection(roomId);
    if (!room) return { skipped: true, reason: 'room_context_missing' };
    const summary = store.getSourceSummary(captureId);
    room.updateSource({ sourceId: captureId, accountId: capture.accountId,
      summary, webState: { state: 'in_room', roomId }, classification: capture.classification });
    const round = latestRound(summary);
    roomRounds.set(roomId, Math.max(roomRounds.get(roomId) ?? 0, round));
    const sealId = `auto-${captureId}-${summary.throughSeq}`;
    const sealed = room.seal({ sealId, gameRound: round || null, final: summary.gameClaims?.some(x => x.kind === 'game.ended') === true });
    const committed = store.commitRoomSeal({ roomId, sealId,
      control: { type: 'source_update', captureId, throughSeq: summary.throughSeq, gameRound: round || null },
      state: room.snapshot(), events: sealed.events });
    return { ...committed, roomId, ...sealed.status, emitted: sealed.events.length };
  }
  return {
    accept,
    status(roomId) {
      const room = projection(roomId);
      if (!room) return store.getRoomStatus(roomId);
      const base = store.getRoomStatus(roomId);
      const status = room.status({ gameRound: roomRounds.get(roomId) || null });
      return { ...base, ...status, context: base.context };
    },
  };
}
