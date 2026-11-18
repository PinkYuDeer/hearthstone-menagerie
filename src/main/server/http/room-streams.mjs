import { createSseTransport } from '#server/http/sse-transport.mjs';

const SSE_TOKEN_MARKER = '__zoo_sse_token__';

export function createRoomStreams({ getRoom, getRoomPage, storedRoom, actorForToken, viewerFor, refreshRoomProjection, accountLive, bearer,
  onConnected, onDisconnected, clearRoomPresence, ssePublishIntervalMs = 0,
  maxSseBufferBytes = 512 * 1024, maxSsePendingEvents = 8 }) {
  if (!Number.isSafeInteger(maxSseBufferBytes) || maxSseBufferBytes < 1) throw new Error('SSE 缓冲上限须为正整数');
  if (!Number.isSafeInteger(maxSsePendingEvents) || maxSsePendingEvents < 1) throw new Error('SSE 待发送事件上限须为正整数');
  const streams = new Map();
  const ssePublishTimers = new Map();
  const ssePublishPending = new Map();
  const ssePublishedAt = new Map();
  // Share one serialization per revision/viewer, but never share real tokens.
  const sseProjectionCache = new Map();
  // Companion display changes do not revise the stored room record.
  const auxiliaryVersions = new Map();
  const auxiliaryVersion = roomId => auxiliaryVersions.get(roomId) ?? 0;

  function bumpAuxiliaryVersion(roomId) {
    auxiliaryVersions.set(roomId, auxiliaryVersion(roomId) + 1);
    sseProjectionCache.delete(roomId);
  }

  function streamViewerKey(room, token) {
    const actor = actorForToken(token);
    const viewer = viewerFor(storedRoom(room.id), actor);
    return { viewer, key: viewer.isJudge ? 'judge' : viewer.playerId ? `player:${viewer.playerId}` : 'observer' };
  }

  function streamPayload(room, token, page) {
    // Referee actions depend on the actual God owner, not just the "judge" role.
    // New projections contain no session tokens; never substitute marker text into their content.
    const { viewer, key } = page ? { key: `page:${token ?? ''}` } : streamViewerKey(room, token);
    const streamVersion = `${room.revision}:${auxiliaryVersion(room.id)}`;
    let roomCache = sseProjectionCache.get(room.id);
    if (!roomCache || roomCache.revision !== streamVersion) {
      roomCache = { revision: streamVersion, views: new Map() };
      sseProjectionCache.set(room.id, roomCache);
    }
    let data = roomCache.views.get(key);
    if (page) {
      if (!data) {
        const projected = getRoomPage(room.id, token ?? null);
        data = JSON.stringify({ room: projected });
        // A newly connected tab must get the current reveal clock and offers even at the same room revision.
        if (projected.display?.stage !== 'draw') roomCache.views.set(key, data);
      }
      return data;
    }
    if (!data) {
      // The token is only needed in private attachment URLs. Cache the marker
      // for all tabs of the same viewer and restore their own token on wire.
      const projectedRoom = getRoom(room.id, token ?? null);
      const projected = refreshRoomProjection(projectedRoom, room.id, viewer);
      data = JSON.stringify({ room: projected });
      if (token) data = data.replaceAll(token, SSE_TOKEN_MARKER);
      roomCache.views.set(key, data);
    }
    if (!token) return data;
    return data.replaceAll(SSE_TOKEN_MARKER, token);
  }

  function dropStream(roomId, response) {
    const clients = streams.get(roomId);
    const state = clients?.get(response);
    if (state) state.closed = true;
    clients?.delete(response);
    if (!clients?.size) {
      streams.delete(roomId);
      sseProjectionCache.delete(roomId);
    }
    response.destroy();
  }

  function writeStreamUpdate(state, room) {
    if (!state || state.closed || state.response.destroyed || state.response.writableEnded) return;
    if (state.authorized && !state.authorized()) return dropStream(state.roomId, state.response);
    state.latestRoom = room;
    if (!state.slow && state.lastRevision === room.revision && state.lastAuxiliary === auxiliaryVersion(room.id)) return;
    if (state.slow) {
      state.pendingEvents += 1;
      if (state.pendingEvents > maxSsePendingEvents) dropStream(state.roomId, state.response);
      return;
    }
    if ((state.bufferedBytes?.() ?? state.response.writableLength) > maxSseBufferBytes) {
      dropStream(state.roomId, state.response);
      return;
    }
    const body = `id: ${room.revision}\ndata: ${streamPayload(room, state.token, state.page)}\n\n`;
    const accepted = (state.output ?? state.response).write(body);
    state.lastRevision = room.revision;
    state.lastAuxiliary = auxiliaryVersion(room.id);
    if (!accepted) {
      state.slow = true;
      state.pendingEvents = 0;
      armStreamDrain(state, room);
    }
  }

  function armStreamDrain(state, fallbackRoom) {
    if (state.drainAttached) return;
    state.drainAttached = true;
    (state.output ?? state.response).once('drain', () => {
      state.drainAttached = false;
      if (state.closed || state.response.destroyed || state.response.writableEnded) return;
      state.slow = false;
      state.pendingEvents = 0;
      writeStreamUpdate(state, state.latestRoom ?? fallbackRoom);
    });
  }

  function publish(snapshot) {
    const room = { id: snapshot.id, revision: snapshot.meta?.revision ?? snapshot.revision };
    if (!ssePublishIntervalMs) {
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, room);
      return;
    }
    // Quiet-period changes are immediate; only a short burst is merged into
    // one trailing update carrying the latest room.
    const now = Date.now(), last = ssePublishedAt.get(room.id) ?? -Infinity;
    if (!ssePublishTimers.has(room.id) && now - last >= ssePublishIntervalMs) {
      ssePublishedAt.set(room.id, now);
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, room);
      return;
    }
    ssePublishPending.set(room.id, room);
    if (ssePublishTimers.has(room.id)) return;
    const timer = setTimeout(() => {
      ssePublishTimers.delete(room.id);
      const latest = ssePublishPending.get(room.id);
      ssePublishPending.delete(room.id);
      if (!latest) return;
      ssePublishedAt.set(room.id, Date.now());
      for (const state of streams.get(room.id)?.values() ?? []) writeStreamUpdate(state, latest);
    }, Math.max(0, last + ssePublishIntervalMs - now));
    timer.unref();
    ssePublishTimers.set(room.id, timer);
  }

  function publishDeletion(roomId) {
    const clients = streams.get(roomId);
    clearRoomPresence(roomId);
    streams.delete(roomId);
    sseProjectionCache.delete(roomId);
    const message = `event: room_deleted\ndata: ${JSON.stringify({ roomId })}\n\n`;
    for (const state of clients?.values() ?? []) {
      const response = state.response;
      state.closed = true;
      if (!response.destroyed && !response.writableEnded) (state.output ?? response).end(message);
    }
  }

  function open(request, response, id, url) {
    const token = bearer(request) ?? request.roomToken ?? url.searchParams.get('token');
    const actor = actorForToken(token);
    const page = url.searchParams.get('view') === 'page';
    const transport = createSseTransport(request, response);
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff', ...transport.headers });
    response.flushHeaders();
    if (!streams.has(id)) streams.set(id, new Map());
    const streamState = { roomId: id, response, ...transport, token, authorized: () => accountLive(request),
      slow: false, pendingEvents: 0, page, latestRoom: page ? { id, revision: storedRoom(id).meta.revision } : getRoom(id),
      lastRevision: null, drainAttached: false, closed: false };
    streams.get(id).set(response, streamState);
    if (actor) onConnected(id, actor, response);
    // Preserve the initial getRoom authorization/error behavior above while
    // sharing the same serialized visibility projection as later broadcasts.
    const lastEventId = Number(request.headers['last-event-id']);
    if (Number.isSafeInteger(lastEventId) && lastEventId === streamState.latestRoom.revision) {
      streamState.lastRevision = lastEventId;
    } else writeStreamUpdate(streamState, streamState.latestRoom);
    const heartbeat = setInterval(() => {
      if (streamState.closed || response.destroyed || response.writableEnded) return;
      if (!accountLive(request)) return dropStream(id, response);
      if (streamState.slow || streamState.bufferedBytes() > maxSseBufferBytes) return dropStream(id, response);
      if (!streamState.output.write(': keep-alive\n\n')) {
        streamState.slow = true;
        streamState.pendingEvents = 0;
        armStreamDrain(streamState, streamState.latestRoom);
      }
    }, 25000);
    heartbeat.unref();
    response.on('close', () => {
      streamState.closed = true;
      clearInterval(heartbeat);
      const clients = streams.get(id);
      clients?.delete(response);
      if (!clients?.size) {
        streams.delete(id);
        sseProjectionCache.delete(id);
      }
      if (actor) onDisconnected(id, actor, response);
    });
  }

  function close() {
    for (const clients of streams.values()) for (const state of clients.values()) {
      state.closed = true;
      (state.output ?? state.response).end();
    }
    streams.clear();
    sseProjectionCache.clear();
    for (const timer of ssePublishTimers.values()) clearTimeout(timer);
    ssePublishTimers.clear();
    ssePublishPending.clear();
    ssePublishedAt.clear();
  }

  return { open, publish, publishDeletion, bumpAuxiliaryVersion, close };
}
