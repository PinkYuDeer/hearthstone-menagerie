import { hasSameSiteRequestSource } from './request-source.mjs';

const CODE = /^[A-F0-9]{12}$/i;

/**
 * Website half of ingest-v2 device pairing: the signed-in account approves the
 * code its own companion displays, and the website forwards account ownership
 * to ingest over the loopback internal API. Room membership is never chosen
 * here; ingest resolves it per capture from the website afterwards.
 */
export function createIngestPairingHttp({ ingestOrigin, internalToken, fetchImpl = fetch }) {
  const send = (response, status, value) => {
    const bytes = Buffer.from(JSON.stringify(value));
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
      'content-length': bytes.length });
    response.end(bytes);
    return true;
  };
  return async function handle(request, response, url, readBodyJson) {
    if (url.pathname !== '/api/ingest/v2/pairings/approve') return false;
    if (request.method !== 'POST') return send(response, 405, { error: 'method_not_allowed' });
    if (!request.account?.id) return send(response, 401, { error: 'login_required' });
    if (!hasSameSiteRequestSource(request)) return send(response, 403, { error: 'cross_site_request' });
    if (!ingestOrigin || !internalToken) return send(response, 503, { error: 'ingest_unavailable' });
    const body = await readBodyJson(request, 4096);
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!CODE.test(code)) return send(response, 400, { error: 'invalid_pairing_code' });
    let upstream;
    try {
      upstream = await fetchImpl(new URL('/internal/v2/pairings/confirm', ingestOrigin), { method: 'POST',
        headers: { authorization: `Bearer ${internalToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ code: code.toUpperCase(), accountId: request.account.id }),
        signal: AbortSignal.timeout(5000), redirect: 'error' });
    } catch { return send(response, 503, { error: 'ingest_unavailable' }); }
    if (upstream.status === 410 || upstream.status === 404) return send(response, 410, { error: 'pairing_unavailable' });
    if (!upstream.ok) return send(response, 502, { error: 'pairing_failed' });
    const device = await upstream.json().catch(() => ({}));
    return send(response, 200, { approved: true, deviceId: device.deviceId ?? null });
  };
}
