import { readFile } from 'node:fs/promises';
const DEFAULT_LIMITS = Object.freeze({ maxObservationBatchCount: 64, maxObservationBatchBytes: 512 * 1024 });
const fail = (status: number, code: string, message = code): never => { throw Object.assign(new Error(message), { statusCode: status, code }); };
const object = (value: any) => value && typeof value === 'object' && !Array.isArray(value) ? value : fail(400, 'object_required');
function text(value: any, name: string, max = 160): string { if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) fail(400, 'invalid_' + name); return value; }

const schema = JSON.parse(await readFile(new URL('../../protocol/compact-events-v1.json', import.meta.url), 'utf8'));
if (schema.version !== 1 || !['eventKinds', 'fields'].every(key => Array.isArray(schema[key]) && schema[key].length > 0
  && schema[key].every((name: any) => typeof name === 'string' && name.length > 0) && new Set(schema[key]).size === schema[key].length)) {
  throw new Error('Invalid compact event wire schema');
}
export const COMPACT_EVENT_WIRE_VERSION = 1;
export const COMPACT_EVENT_KINDS: readonly string[] = Object.freeze(schema.eventKinds);
export const COMPACT_EVENT_FIELDS: readonly string[] = Object.freeze(schema.fields);

function unpackData(value: any, depth = 0): any {
  if (depth > 32) fail(400, 'compact_event_depth_limit');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(400, 'invalid_compact_event_data');
    return value;
  }
  if (Array.isArray(value)) return value.map(item => unpackData(item, depth + 1));
  const packed = object(value), decoded: any = {};
  for (const [key, item] of Object.entries(packed)) {
    let name;
    if (key.startsWith('_')) name = key.slice(1);
    else {
      if (!/^[1-9][0-9]*$/.test(key)) fail(400, 'unknown_compact_field_id');
      const index = Number(key) - 1;
      if (!Number.isSafeInteger(index) || index < 0 || index >= COMPACT_EVENT_FIELDS.length) fail(400, 'unknown_compact_field_id');
      name = COMPACT_EVENT_FIELDS[index];
    }
    if (Object.hasOwn(decoded, name)) fail(400, 'duplicate_compact_field');
    // Preserve arbitrary extension fields, including __proto__, as ordinary
    // own properties rather than invoking Object.prototype setters.
    Object.defineProperty(decoded, name, { value: unpackData(item, depth + 1), enumerable: true, writable: true, configurable: true });
  }
  return decoded;
}

export function decodeCompactEvents(input: any, limits = DEFAULT_LIMITS) {
  const body = object(input);
  if (body.v !== COMPACT_EVENT_WIRE_VERSION) fail(400, 'unsupported_event_wire_version');
  if (Object.keys(body).some(key => !['v', 'p', 'c', 'e'].includes(key))) fail(400, 'compact_event_field_not_allowed');
  if (Buffer.byteLength(JSON.stringify(body)) > limits.maxObservationBatchBytes) fail(413, 'observation_batch_bytes_limit');
  text(body.p, 'providerVersion', 80);
  if (!Array.isArray(body.c) || body.c.length < 1 || body.c.length > 64) fail(400, 'compact_event_context_limit');
  if (!Array.isArray(body.e) || body.e.length < 1 || body.e.length > limits.maxObservationBatchCount) fail(400, 'observation_batch_count_limit');
  for (const context of body.c) {
    if (!Array.isArray(context) || context.length !== 3) fail(400, 'invalid_compact_event_context');
    if (context[0] !== null) text(context[0], 'sessionId', 240);
    text(context[1], 'sourceId', 256); text(context[2], 'phase', 80);
  }
  const observations = body.e.map((row: any, observationIndex: number) => {
    try {
      if (!Array.isArray(row) || (row.length !== 9 && row.length !== 10)) fail(400, 'invalid_compact_event_row');
      const [eventId, controlSeq, sequence, observedAt, offset, gameRound, contextIndex, kindId, packedData] = row;
      if (!Number.isInteger(contextIndex) || contextIndex < 0 || contextIndex >= body.c.length) fail(400, 'invalid_compact_event_context_index');
      if (!Number.isInteger(kindId) || kindId < 1 || kindId > COMPACT_EVENT_KINDS.length) fail(400, 'unknown_compact_event_kind_id');
      if (typeof controlSeq !== 'string' || typeof offset !== 'string') fail(400, 'invalid_compact_event_decimal');
      if (gameRound !== null && !Number.isInteger(gameRound)) fail(400, 'invalid_game_round');
      const logTime = row.length === 10 ? row[9] : null;
      if (logTime !== null && (typeof logTime !== 'string' || logTime.length > 80 || /[\x00-\x1f]/.test(logTime))) fail(400, 'invalid_compact_event_log_time');
      const [sessionId, sourceId, phase] = body.c[contextIndex];
      text(eventId, 'eventId', 240);
      return { observationId: 'event_' + eventId, controlSeq, schemaVersion: 1, providerVersion: body.p, observedAt,
        relatedSourceWatermarks: [], kind: 'game_event', payload: { schemaVersion: 1,
          event: { eventId, sequence, kind: COMPACT_EVENT_KINDS[kindId - 1], sessionId, gameRound, phase, observedAt,
            logTime, sourceId, offset, historical: false, data: unpackData(packedData) } } };
    } catch (error: any) { error.observationIndex = observationIndex; throw error; }
  });
  return { observations };
}

