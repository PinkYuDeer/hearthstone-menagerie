/** Consumer-side admission planning for the website room-event stream.
 *
 * Room events are only a trigger and cursor for the sealed rule evidence; the
 * display values are projected from the admitted evidence later. Before a
 * batch can become one `reconcile_rules` command we must apply the stream's
 * terminal filters here:
 * - a stale website round or a missing room is skipped (never blocks the cursor);
 * - an event without a sealed snapshot (identity/review/plain facts) is skipped,
 *   so a review can never establish a game;
 * - once this attempt's game UUID is bound, another capture's UUID is skipped;
 * - a context revision ahead of the room throws 409 instead of writing.
 * Skipped events do not write the room's evidence cursor or derive anything. */
const integer = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;
const text = value => typeof value === 'string' && value.length > 0;
const admissionError = message => Object.assign(new Error(message), { status: 409 });

function decodeKey(event) {
  try { return typeof event?.key === 'string' ? event.key.split('/').map(decodeURIComponent) : []; }
  catch { return []; }
}
export function ingestRoomEventRound(event) {
  const parts = decodeKey(event), offset = parts[0] === 'review' ? 1 : 0;
  const round = Number(parts[1 + offset]);
  return Number.isSafeInteger(round) && round >= 0 ? round : null;
}

export function planIngestRoomAdmission({ room, events, snapshot, prepared }) {
  if (!room) return { admitted: [], skipped: events.map(event => ({ event, reason: 'missing_room' })) };
  const admitted = [], skipped = [];
  const bound = room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null;
  for (const event of events) {
    if (event.roomId !== room.id || ingestRoomEventRound(event) !== (room.roundNumber ?? 0)) {
      skipped.push({ event, reason: 'stale_room_round' }); continue;
    }
    if (!integer(event.contextRevision, 0) || event.contextRevision > (room.revision ?? 0))
      throw admissionError('ingest_room_event_context_ahead');
    const row = prepared?.get(event.eventId);
    if (!row?.snapshot || !snapshot || row.snapshot.digest !== snapshot.digest) {
      skipped.push({ event, reason: 'no_sealed_snapshot' }); continue;
    }
    if (bound && bound !== snapshot.gameUuid) { skipped.push({ event, reason: 'other_game_uuid' }); continue; }
    admitted.push(event);
  }
  admitted.sort((left, right) => left.cursor - right.cursor);
  return { admitted, skipped };
}

/** The latest admitted event of the batch names the room evidence cursor. */
export function ingestRoomEventMetadata(event) {
  return { cursor: event.cursor, roomRev: event.roomRev, contextRevision: event.contextRevision,
    eventId: event.eventId, sealId: event.sealId };
}
