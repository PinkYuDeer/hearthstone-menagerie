// Narrow room_events bridge.  The ingest cursor advances only inside the same
// website transaction as the domain write, so a retry cannot skip an event.
export function createIngestRoomEventConsumer({ read, transaction, apply, initialCursor = 0, batchSize = 100, persistCursor = null } = {}) {
  if (typeof read !== 'function' || typeof transaction !== 'function' || typeof apply !== 'function')
    throw new TypeError('room event consumer requires read, transaction and apply');
  let cursor = initialCursor;
  let running = null;
  async function drain() {
    if (running) return running;
    running = (async () => {
      let processed = 0;
      while (true) {
        const events = await read({ cursor, limit: batchSize });
        if (!events?.length) return { cursor, processed };
        let previousEventCursor = cursor;
        for (const event of events) {
          if (!Number.isSafeInteger(event?.cursor) || event.cursor <= previousEventCursor)
            throw new Error('room_event_cursor_regressed');
          previousEventCursor = event.cursor;
        }
        const nextCursor = events.at(-1).cursor;
        const previousCursor = cursor;
        try {
          await transaction(() => {
            const applied = apply(events, { cursor, nextCursor });
            const persist = () => {
              const persisted = persistCursor?.(nextCursor);
              if (persisted && typeof persisted.then === 'function')
                return persisted.then(() => { cursor = nextCursor; });
              cursor = nextCursor;
            };
            return applied && typeof applied.then === 'function' ? applied.then(persist) : persist();
          }, { events, cursor: previousCursor, nextCursor });
        } catch (error) {
          // A transaction adapter may fail while committing after its callback
          // returned. Restore the in-memory cursor so the durable batch retries.
          cursor = previousCursor;
          throw error;
        }
        processed += events.length;
      }
    })();
    try { return await running; } finally { running = null; }
  }
  return { drain, get cursor() { return cursor; } };
}


/** Fetch sealed website room events from the ingest service's internal API. */
export function createIngestRoomEventReader({ origin, token, fetchImpl = fetch } = {}) {
  if (!origin || !token) throw new Error('ingest room event reader requires origin and internal token');
  return async ({ cursor, limit }) => {
    const url = new URL('/internal/v2/events', origin);
    url.searchParams.set('cursor', String(cursor)); url.searchParams.set('limit', String(limit));
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
    if (!response.ok) throw new Error(`ingest_room_events_${response.status}`);
    const events = await response.json();
    if (!Array.isArray(events) || events.length > limit) throw new Error('invalid_ingest_room_events_response');
    return events;
  };
}
