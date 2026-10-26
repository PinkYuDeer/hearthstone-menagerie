import { createHash, randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { GAME_EVENT_KINDS } from '../../lib/capture-plan.mjs';

export const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export function canonical(value: any): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export const digest = (value: any) => sha(canonical(value));
export const token = () => randomBytes(32).toString('base64url');
export const fail = (status: number, code: string, message = code): never => { throw Object.assign(new Error(message), { statusCode: status, code }); };
export const object = (value: any) => value && typeof value === 'object' && !Array.isArray(value) ? value : fail(400, 'object_required');
export function text(value: any, name: string, max = 160): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) fail(400, 'invalid_' + name);
  return value;
}
export function decimal(value: any, name: string): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) fail(400, 'invalid_' + name);
  return value;
}
export function timestamp(value: any, name: string): string {
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) fail(400, 'invalid_' + name);
  return value;
}
export function equalSecret(a: string, b: string): boolean {
  const left = Buffer.from(a || ''), right = Buffer.from(b || '');
  return left.length === right.length && timingSafeEqual(left, right);
}
export function seal(value: string, secret: string): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', createHash('sha256').update('pairing-delivery:' + secret).digest(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}
export function unseal(value: string, secret: string): string {
  const bytes = Buffer.from(value, 'base64url'), decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update('pairing-delivery:' + secret).digest(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
export const DEFAULT_LIMITS = Object.freeze({ maxRawFrameBytes: 262144, maxCompressedFrameBytes: 278528, maxCaptureRawBytes: 536870912, maxSources: 64, maxObservations: 100000, maxFrames: 100000, maxObservationBytes: 32768, maxObservationBatchCount: 64, maxObservationBatchBytes: 512 * 1024 });
export const PROFILE = Object.freeze({ sourceKinds: ['power-log', 'bob-log', 'zone-log'], maxRawFrameBytes: DEFAULT_LIMITS.maxRawFrameBytes, maxCompressedFrameBytes: DEFAULT_LIMITS.maxCompressedFrameBytes });
export const PROFILE_DIGEST = 'sha256:' + digest(PROFILE);

export function validateFrame(input: any, captureId: string, limits = DEFAULT_LIMITS) {
  const m = object(input);
  if (m.protocolMajor !== 1 || !Number.isInteger(m.protocolMinor) || m.protocolMinor < 0) fail(400, 'unsupported_transport_schema');
  if (m.captureId !== captureId) fail(409, 'capture_mismatch');
  text(m.sourceEpoch, 'sourceEpoch');
  if (!PROFILE.sourceKinds.includes(m.sourceKind)) fail(400, 'unsupported_source_kind');
  decimal(m.frameSeq, 'frameSeq'); decimal(m.offsetStart, 'offsetStart'); decimal(m.offsetEnd, 'offsetEnd');
  if (BigInt(m.frameSeq) < 1n || BigInt(m.offsetEnd) <= BigInt(m.offsetStart)) fail(400, 'invalid_range');
  if (!Number.isInteger(m.rawByteCount) || m.rawByteCount < 1 || m.rawByteCount > limits.maxRawFrameBytes) fail(413, 'raw_frame_limit');
  if (BigInt(m.offsetEnd) - BigInt(m.offsetStart) !== BigInt(m.rawByteCount)) fail(400, 'range_length_mismatch');
  if (!/^[a-f0-9]{64}$/.test(m.rawSha256 || '')) fail(400, 'invalid_rawSha256');
  if (m.compression !== 'gzip') fail(415, 'gzip_required');
  if (m.captureProfileDigest !== PROFILE_DIGEST) fail(409, 'capture_profile_mismatch');
  text(m.clientVersion, 'clientVersion', 80); timestamp(m.observedAt, 'observedAt');
  return m;
}
export function validateObservation(input: any, limits = DEFAULT_LIMITS) {
  const o = object(input); text(o.observationId, 'observationId'); decimal(o.controlSeq, 'controlSeq');
  if (BigInt(o.controlSeq) < 1n || o.schemaVersion !== 1) fail(400, 'invalid_observation_schema');
  if (!['game_event', 'identity_observation', 'source_opened', 'source_gap', 'source_closed', 'capture_closed'].includes(o.kind)) fail(400, 'unsupported_observation_kind');
  text(o.providerVersion, 'providerVersion', 80); timestamp(o.observedAt, 'observedAt'); object(o.payload);
  if (!Array.isArray(o.relatedSourceWatermarks) || o.relatedSourceWatermarks.length > limits.maxSources) fail(400, 'invalid_watermarks');
  for (const w of o.relatedSourceWatermarks) { object(w); text(w.sourceEpoch, 'sourceEpoch'); decimal(w.offset, 'offset'); }
  if (Buffer.byteLength(canonical(o)) > limits.maxObservationBytes) fail(413, 'observation_limit');
  const p = o.payload;
  if (o.kind === 'game_event') {
    if (p.schemaVersion !== 1) fail(400, 'unsupported_game_event_schema');
    const e = object(p.event);
    if (!GAME_EVENT_KINDS.includes(e.kind)) fail(400, 'unsupported_game_event_kind');
    text(e.eventId, 'eventId', 240); text(e.sourceId, 'sourceId', 256);
    if (!Number.isSafeInteger(e.sequence) || e.sequence < 1) fail(400, 'invalid_game_event_sequence');
    // Event source offsets are byte positions in a log and may exceed the
    // JavaScript safe-integer range. Accept legacy safe numbers, but normalize
    // every accepted value to the decimal-string transport form.
    if (typeof e.offset === 'number') {
      if (!Number.isSafeInteger(e.offset) || e.offset < 0) fail(400, 'invalid_game_event_sequence');
      e.offset = String(e.offset);
    } else e.offset = decimal(e.offset, 'offset');
    if (e.sessionId !== null && e.sessionId !== undefined) text(e.sessionId, 'sessionId', 240);
    if (e.gameRound !== null && e.gameRound !== undefined && (!Number.isInteger(e.gameRound) || e.gameRound < 0 || e.gameRound > 100)) fail(400, 'invalid_game_round');
    text(e.phase, 'phase', 80); timestamp(e.observedAt, 'eventObservedAt'); object(e.data);
    if (typeof e.historical !== 'boolean' || e.historical) fail(400, 'historical_game_event_forbidden');
    if (o.relatedSourceWatermarks.length) fail(400, 'semantic_event_has_raw_watermark');
    if ('raw' in p || 'rawBase64' in p || 'raw' in e || 'rawBase64' in e || 'rawLog' in e.data || 'lines' in e.data) fail(400, 'raw_log_in_semantic_event');
  } else if (o.kind === 'source_opened') {
    text(p.sourceEpoch, 'sourceEpoch'); if (!PROFILE.sourceKinds.includes(p.sourceKind)) fail(400, 'unsupported_source_kind');
    decimal(p.initialOffset, 'initialOffset'); decimal(p.firstFrameSeq, 'firstFrameSeq');
    if (BigInt(p.firstFrameSeq) < 1n || !['complete', 'partial', 'from_start', 'unknown'].includes(p.initialCoverage)) fail(400, 'invalid_initial_coverage');
  } else if (['source_gap', 'source_closed'].includes(o.kind)) {
    text(p.sourceEpoch, 'sourceEpoch');
    if (o.kind === 'source_gap') { decimal(p.offsetStart, 'offsetStart'); decimal(p.offsetEnd, 'offsetEnd'); decimal(p.nextFrameSeq, 'nextFrameSeq'); text(p.reason, 'reason', 500); if (BigInt(p.offsetEnd) < BigInt(p.offsetStart) || BigInt(p.nextFrameSeq) < 1n) fail(400, 'invalid_gap'); }
    else { decimal(p.finalOffset, 'finalOffset'); decimal(p.finalFrameSeq, 'finalFrameSeq'); }
  } else if (o.kind === 'capture_closed') {
    if (!Array.isArray(p.sources) || p.sources.length > limits.maxSources) fail(400, 'invalid_capture_sources');
    for (const source of p.sources) { text(source.sourceEpoch, 'sourceEpoch'); decimal(source.initialOffset, 'initialOffset'); decimal(source.finalOffset, 'finalOffset'); decimal(source.finalFrameSeq, 'finalFrameSeq'); }
    if (p.missingSources !== undefined && (!Array.isArray(p.missingSources) || p.missingSources.length > limits.maxSources || p.missingSources.some((s: any) => typeof s !== 'string' || s.length > 160))) fail(400, 'invalid_missing_sources');
  } else {
    const allowed = new Set(['battleTag', 'gameUuid', 'playerId', 'perspective', 'provider', 'associationLevel', 'gameAccountId']);
    if (Object.keys(p).some(key => !allowed.has(key))) fail(400, 'invalid_identity_field');
    for (const value of Object.values(p)) if (value !== null && (typeof value !== 'string' || value.length > 256)) fail(400, 'invalid_identity_value');
  }
  return o;
}

export function validateObservationBatch(input: any, limits = DEFAULT_LIMITS) {
  const body = object(input);
  if (!Array.isArray(body.observations) || body.observations.length < 1 || body.observations.length > limits.maxObservationBatchCount) fail(400, 'observation_batch_count_limit');
  // Count the envelope as well as its observations. The HTTP route also limits
  // raw request bytes, including whitespace and escaped JSON characters.
  if (Buffer.byteLength(JSON.stringify(body)) > limits.maxObservationBatchBytes) fail(413, 'observation_batch_bytes_limit');
  return body.observations.map((observation: any, observationIndex: number) => {
    try { return validateObservation(observation, limits); }
    catch (error: any) { error.observationIndex = observationIndex; throw error; }
  });
}
