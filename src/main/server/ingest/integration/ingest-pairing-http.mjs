import { hasSameSiteRequestSource } from "#server/http/request-source.mjs";

const CODE = /^[A-F0-9]{12}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
    const approval = url.pathname === '/api/ingest/v2/pairings/approve';
    const status = url.pathname.match(/^\/api\/ingest\/v2\/pairings\/([^/]+)\/status$/);
    if (!approval && !status) return false;
    if (request.method !== (approval ? 'POST' : 'GET')) return send(response, 405, { error: 'method_not_allowed' });
    if (!request.account?.id) return send(response, 401, { error: 'login_required' });
    if (!hasSameSiteRequestSource(request)) return send(response, 403, { error: 'cross_site_request' });
    if (!ingestOrigin || !internalToken) return send(response, 503, { error: 'ingest_unavailable' });
    let endpoint, payload;
    if (status) {
      if (!UUID.test(status[1])) return send(response, 404, { error: 'pairing_unavailable' });
      endpoint = `/internal/v2/pairings/${status[1]}/status`;
      payload = { accountId: request.account.id };
    } else {
      const body = await readBodyJson(request, 4096);
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      if (!CODE.test(code)) return send(response, 400, { error: 'invalid_pairing_code' });
      endpoint = '/internal/v2/pairings/confirm';
      payload = { code: code.toUpperCase(), accountId: request.account.id };
    }
    let upstream;
    try {
      upstream = await fetchImpl(new URL(endpoint, ingestOrigin), { method: 'POST',
        headers: { authorization: `Bearer ${internalToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000), redirect: 'error' });
    } catch { return send(response, 503, { error: 'ingest_unavailable' }); }
    if (upstream.status === 410 || upstream.status === 404) return send(response, status ? 404 : 410, { error: 'pairing_unavailable' });
    if (!upstream.ok) return send(response, 502, { error: 'pairing_failed' });
    const device = await upstream.json().catch(() => ({}));
    if (!UUID.test(device.pairingId) || status && device.pairingId !== status[1]
        || status && typeof device.connected !== 'boolean') return send(response, 502, { error: 'pairing_failed' });
    if (status) return send(response, 200, { pairingId: device.pairingId, connected: device.connected });
    return send(response, 200, { approved: true, deviceId: device.deviceId ?? null, pairingId: device.pairingId,
      statusUrl: `/api/ingest/v2/pairings/${device.pairingId}/status` });
  };
}
