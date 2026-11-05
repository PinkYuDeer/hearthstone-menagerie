import * as layout from '#server/paths.mjs';
import { readFileSync } from 'node:fs';

// The upstream artwork does not opt into browser CORS. A same-origin, fixed-ID
// cache lets WebGL composite the native multiply shaders with the card portrait.
// There is no user-controlled host, path, redirect, disk cache or arbitrary URL.
const catalog = JSON.parse(readFileSync(layout.companionPath("Zoo.Collector.Core/Data/CardMetadata.254477.json")));
const cardIds = new Set(catalog.groups.flatMap(group => group.cardIds));

export function createBattlegroundsArtCache({ fetcher = fetch, maxBytes = 16 * 1048576, now = Date.now } = {}) {
  const cache = new Map(), pending = new Map(), waiting = []; let size = 0, active = 0;
  const remember = (id, value) => {
    cache.set(id, value); size += value.bytes?.length ?? 0;
    while (size > maxBytes || cache.size > 256) {
      const first = cache.keys().next().value;
      size -= cache.get(first).bytes?.length ?? 0; cache.delete(first);
    }
    return value;
  };
  async function download(id) {
    if (active >= 4) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try {
      const response = await fetcher(`https://art.hearthstonejson.com/v1/256x/${id}.jpg`, {
        redirect: 'error', signal: AbortSignal.timeout(8000), headers: { accept: 'image/jpeg' },
      });
      if (!response.ok || !/^image\/jpeg(?:;|$)/i.test(response.headers.get('content-type') ?? '')
          || Number(response.headers.get('content-length') ?? 0) > 262144) throw new Error('artwork unavailable');
      const chunks = []; let length = 0;
      for await (const chunk of response.body) {
        length += chunk.length;
        if (length > 262144) throw new Error('artwork exceeds size limit');
        chunks.push(Buffer.from(chunk));
      }
      const bytes = Buffer.concat(chunks);
      if (bytes.length < 4 || !bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) throw new Error('invalid JPEG');
      return remember(id, { status: 200, bytes, expires: now() + 86400000 });
    } catch { return remember(id, { status: 404, expires: now() + 300000 }); }
    finally { if (waiting.length) waiting.shift()(); else active--; }
  }
  return {
    async get(id) {
      if (typeof id !== 'string' || !/^[A-Za-z0-9_]{1,128}$/.test(id) || !cardIds.has(id)) return { status: 404 };
      const stored = cache.get(id);
      if (stored && stored.expires > now()) { cache.delete(id); cache.set(id, stored); return stored; }
      if (stored) { size -= stored.bytes?.length ?? 0; cache.delete(id); }
      if (pending.has(id)) return pending.get(id);
      if (pending.size >= 64) return { status: 503 };
      const request = download(id); pending.set(id, request);
      try { return await request; } finally { pending.delete(id); }
    },
  };
}
