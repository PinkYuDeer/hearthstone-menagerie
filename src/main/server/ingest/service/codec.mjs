import { createBrotliDecompress, gunzipSync, brotliDecompressSync } from 'node:zlib';

export class IngestHttpError extends Error {
  constructor(status, code, message = code) { super(message); this.status = status; this.code = code; }
}
export async function readBody(request, maximum) {
  const parts = []; let length = 0;
  for await (const part of request) {
    length += part.length;
    if (length > maximum) throw new IngestHttpError(413, 'body_too_large');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export function parseJson(bytes) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new IngestHttpError(422, 'invalid_json'); }
}

const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const plainObject = value => value != null && typeof value === 'object' && !Array.isArray(value);
const playerId = value => Number.isSafeInteger(value) && value >= 0;
function validStateTree(value, depth = 0) {
  if (depth > 32) return false;
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 262144;
  if (Array.isArray(value)) return value.length <= 4096 && value.every(item => validStateTree(item, depth + 1));
  return plainObject(value) && Object.keys(value).length <= 256
    && Object.entries(value).every(([key, item]) => !forbiddenKeys.has(key) && validStateTree(item, depth + 1));
}

function fullPlayerMap(players) {
  if (!Array.isArray(players) || players.length > 4096 || !validStateTree(players))
    throw new IngestHttpError(422, 'invalid_state_baseline');
  const result = new Map();
  for (const player of players) {
    if (!plainObject(player) || !playerId(player.playerId) || result.has(player.playerId)
        || Object.keys(player).some(key => forbiddenKeys.has(key))) throw new IngestHttpError(422, 'invalid_state_baseline');
    result.set(player.playerId, structuredClone(player));
  }
  return result;
}

function deltaPlayerMap(previous, delta) {
  if (!plainObject(delta) || delta.key !== 'players' || typeof delta.full !== 'boolean'
      || !Array.isArray(delta.players) || delta.players.length > 4096) throw new IngestHttpError(422, 'invalid_state_delta');
  const next = delta.full ? new Map() : new Map([...previous].map(([id, value]) => [id, structuredClone(value)]));
  const seen = new Set();
  for (const change of delta.players) {
    if (!plainObject(change) || !playerId(change.playerId) || seen.has(change.playerId)
        || !plainObject(change.set) || !Array.isArray(change.unset) || !validStateTree(change))
      throw new IngestHttpError(422, 'invalid_state_delta');
    seen.add(change.playerId);
    const setKeys = Object.keys(change.set), unset = change.unset;
    if (setKeys.some(key => forbiddenKeys.has(key) || key === 'playerId')
        || unset.some(key => typeof key !== 'string' || forbiddenKeys.has(key) || key === 'playerId')
        || new Set(unset).size !== unset.length || unset.some(key => Object.hasOwn(change.set, key)))
      throw new IngestHttpError(422, 'invalid_state_delta');
    if (!delta.full && !next.has(change.playerId)) throw new IngestHttpError(409, 'state_baseline_required');
    const player = next.get(change.playerId) ?? { playerId: change.playerId };
    for (const [key, value] of Object.entries(change.set)) player[key] = structuredClone(value);
    for (const key of unset) delete player[key];
    next.set(change.playerId, player);
  }
  return next;
}

function restoreStateDelta(frame, state) {
  if (!plainObject(frame)) return frame;
  if (frame.stateEncoding == null) throw new IngestHttpError(422, 'state_encoding_required');
  if (frame.stateEncoding !== 'state-delta-v1') throw new IngestHttpError(415, 'unsupported_state_encoding');
  const first = state.nextChunk === 0;
  if (first && !Object.hasOwn(frame, 'stateBaselines')) throw new IngestHttpError(409, 'state_baseline_required');
  if (!first && Object.hasOwn(frame, 'stateBaselines')) throw new IngestHttpError(422, 'unexpected_state_baseline');
  if (Object.hasOwn(frame, 'stateBaselines')) {
    if (!plainObject(frame.stateBaselines) || Object.keys(frame.stateBaselines).some(key => key !== 'players'))
      throw new IngestHttpError(422, 'invalid_state_baseline');
    state.players = fullPlayerMap(frame.stateBaselines.players);
    state.playerBaselineReady = true;
  }
  const restored = { ...frame }; delete restored.stateEncoding; delete restored.stateBaselines;
  if (!Array.isArray(frame.events)) return restored;
  restored.events = frame.events.map(event => {
    if (event?.kind !== 'player_snapshot') return event;
    if (!plainObject(event.payload) || !plainObject(event.payload.stateDelta))
      throw new IngestHttpError(422, 'player_snapshot_delta_required');
    const delta = event.payload.stateDelta;
    if (!delta.full && !state.playerBaselineReady) throw new IngestHttpError(409, 'state_baseline_required');
    state.players = deltaPlayerMap(state.players, delta);
    state.playerBaselineReady = true;
    const payload = { ...event.payload, players: [...state.players.values()].map(value => structuredClone(value)) };
    delete payload.stateDelta;
    return { ...event, payload };
  });
  return restored;
}

export function createFrameDecoder({ maxBodyBytes = 4 * 1024 * 1024 } = {}) {
  const states = new Map();
  function reset(captureId) { states.get(captureId)?.stream.destroy(); states.delete(captureId); }
  const expiry = setInterval(() => {
    for (const [id, state] of states) if (Date.now() - state.lastUsed > 60_000) reset(id);
  }, 30_000);
  expiry.unref();
  async function decode(captureId, bytes, headers) {
    const codec = headers['x-ingest-codec'] || headers['content-encoding'] || 'identity';
    if (codec !== 'br-stream-v1') {
      reset(captureId);
      try {
        const decoded = codec === 'identity' || codec === 'json' ? bytes
          : codec === 'gzip' ? gunzipSync(bytes, { maxOutputLength: maxBodyBytes })
            : codec === 'br' ? brotliDecompressSync(bytes, { maxOutputLength: maxBodyBytes }) : null;
        if (!decoded) throw new IngestHttpError(415, 'unsupported_codec');
        if (decoded.length > maxBodyBytes) throw new IngestHttpError(413, 'body_too_large');
        return parseJson(decoded);
      } catch (error) {
        if (error.status) throw error;
        throw new IngestHttpError(error.code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 422, 'invalid_compressed_body');
      }
    }
    const epochId = headers['x-ingest-epoch'], chunk = Number(headers['x-ingest-chunk']);
    if (typeof epochId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(epochId)
        || !Number.isSafeInteger(chunk) || chunk < 0 || chunk >= 64) throw new IngestHttpError(422, 'invalid_epoch');
    if (headers['x-ingest-reset'] === '1') {
      if (chunk !== 0) throw new IngestHttpError(409, 'reset_required');
      reset(captureId);
      const stream = createBrotliDecompress();
      const state = { stream, epochId, nextChunk: 0, parts: [], bytes: 0, error: null, lastUsed: Date.now(),
        players: new Map(), playerBaselineReady: false };
      stream.on('error', error => { state.error = error; });
      stream.on('data', part => {
        state.bytes += part.length;
        if (state.bytes > maxBodyBytes) { state.error = new IngestHttpError(413, 'body_too_large'); stream.destroy(); }
        else state.parts.push(part);
      });
      states.set(captureId, state);
    }
    const state = states.get(captureId);
    if (!state || state.epochId !== epochId || state.nextChunk !== chunk || state.error) {
      reset(captureId); throw new IngestHttpError(409, 'reset_required');
    }
    state.parts = []; state.bytes = 0;
    state.lastUsed = Date.now();
    try {
      await new Promise((resolve, reject) => {
        const onError = error => { state.stream.off('error', onError); reject(error); };
        state.stream.once('error', onError);
        state.stream.write(bytes, error => {
          if (error) return onError(error);
          state.stream.flush(error => {
            state.stream.off('error', onError);
            if (error || state.error) reject(error || state.error); else resolve();
          });
        });
      });
      const frame = restoreStateDelta(parseJson(Buffer.concat(state.parts)), state);
      state.nextChunk++;
      return frame;
    } catch (error) {
      reset(captureId);
      throw error.status ? error : new IngestHttpError(422, 'invalid_compressed_body');
    }
  }
  return { decode, reset, close() { clearInterval(expiry); for (const id of states.keys()) reset(id); } };
}
