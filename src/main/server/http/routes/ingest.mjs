import { MAX_INGEST_RESOLVE_BYTES } from '#server/ingest/integration/ingest-body-limits.mjs';

export function createIngestHttp({ ingestOrigin, internalToken, readBodyJson, json, sameSecret, resolveCapture }) {
  async function internal(request, response, url) {
    if (url.pathname !== '/internal/ingest/v2/resolve-capture') return false;
    if (request.method !== 'POST') {
      json(response, 405, { error: 'method_not_allowed' });
      return true;
    }
    const secret = internalToken();
    if (!secret || !sameSecret(request.headers.authorization, `Bearer ${secret}`)) {
      json(response, 401, { error: 'internal_unauthorized' });
      return true;
    }
    const body = await readBodyJson(request, MAX_INGEST_RESOLVE_BYTES);
    const resolution = await resolveCapture(body);
    if (!resolution) {
      json(response, 403, { error: 'account_not_found' });
      return true;
    }
    json(response, 200, resolution);
    return true;
  }

  async function proxy(request, response, url) {
    const path = url.pathname;
    if (!path.startsWith('/ingest/v2/') || !ingestOrigin) return false;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(request.method)) {
      json(response, 405, { error: 'method_not_allowed' });
      return true;
    }
    const headers = {};
    for (const name of ['authorization', 'content-type', 'content-encoding', 'content-length', 'x-ingest-codec',
      'x-ingest-epoch', 'x-ingest-chunk', 'x-ingest-reset']) {
      if (request.headers[name]) headers[name] = request.headers[name];
    }
    const upstream = await fetch(new URL(path + url.search, ingestOrigin), {
      method: request.method, headers, redirect: 'manual', duplex: 'half',
      ...(!['GET', 'HEAD'].includes(request.method) ? { body: request } : {}), signal: AbortSignal.timeout(30_000),
    });
    const responseHeaders = {};
    for (const name of ['content-type', 'content-length', 'cache-control', 'retry-after', 'x-ingest-epoch', 'x-ingest-chunk']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }
    response.writeHead(upstream.status, responseHeaders);
    if (request.method === 'HEAD') {
      response.end();
      return true;
    }
    for await (const chunk of upstream.body ?? []) response.write(chunk);
    response.end();
    return true;
  }

  async function website(request, response, url) {
    const path = url.pathname;
    if (path === '/api/ingest/v2/status' && request.method === 'GET') {
      if (!ingestOrigin) {
        json(response, 503, { error: 'ingest_unavailable' });
        return true;
      }
      const roomId = url.searchParams.get('roomId');
      if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) {
        json(response, 400, { error: 'room_required' });
        return true;
      }
      const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(roomId)}/status`, ingestOrigin), {
        headers: { authorization: `Bearer ${internalToken()}` },
        signal: AbortSignal.timeout(5000), redirect: 'error',
      });
      let body = await upstream.text();
      // Observed lobby BattleTags are an internal bot-naming input, not public status.
      try {
        const value = JSON.parse(body);
        for (const source of value.sources ?? []) delete source.observedTags;
        body = JSON.stringify(value);
      } catch {}
      response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json',
        'cache-control': 'no-store' });
      response.end(body);
      return true;
    }
    if (path === '/api/ingest/v2/archive' && request.method === 'POST') {
      if (!ingestOrigin) {
        json(response, 503, { error: 'ingest_unavailable' });
        return true;
      }
      const body = await readBodyJson(request, 16 * 1024);
      const roomId = body.roomId;
      if (!roomId || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId) || typeof body.enabled !== 'boolean') {
        json(response, 400, { error: 'invalid_archive_toggle' });
        return true;
      }
      const upstream = await fetch(new URL(`/internal/v2/rooms/${encodeURIComponent(roomId)}/archive`, ingestOrigin), {
        method: 'POST', headers: { authorization: `Bearer ${internalToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: body.enabled }), signal: AbortSignal.timeout(5000), redirect: 'error',
      });
      const text = await upstream.text();
      response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json',
        'cache-control': 'no-store' });
      response.end(text);
      return true;
    }
    return false;
  }

  return { internal, proxy, website };
}
