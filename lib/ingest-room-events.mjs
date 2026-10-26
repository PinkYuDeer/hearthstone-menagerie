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
        const nextCursor = events.at(-1).cursor;
        if (!Number.isSafeInteger(nextCursor) || nextCursor <= cursor) throw new Error('room_event_cursor_regressed');
        await transaction(async () => {
          await apply(events, { cursor, nextCursor });
          // Persist the cursor in the same transaction as the domain write.
          // A failed cursor write therefore causes the domain callback to roll
          // back and the batch is safe to retry.
          await persistCursor?.(nextCursor);
          cursor = nextCursor;
        });
        processed += events.length;
      }
    })();
    try { return await running; } finally { running = null; }
  }
  return { drain, get cursor() { return cursor; } };
}

