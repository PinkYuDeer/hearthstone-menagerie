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
      const state = { stream, epochId, nextChunk: 0, parts: [], bytes: 0, error: null, lastUsed: Date.now() };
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
      state.nextChunk++;
      return parseJson(Buffer.concat(state.parts));
    } catch (error) {
      reset(captureId);
      throw error.status ? error : new IngestHttpError(422, 'invalid_compressed_body');
    }
  }
  return { decode, reset, close() { clearInterval(expiry); for (const id of states.keys()) reset(id); } };
}
