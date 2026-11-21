import { hasSameSiteRequestSource } from "#server/http/request-source.mjs";
import { IngestHttpError } from "#server/ingest/service/codec.mjs";

const CODE = /^[A-F0-9]{12}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Website half of device pairing: the signed-in account approves the code its own companion displays, and the
 * capture module records that account as the device owner. Room membership is never chosen here; the capture
 * module resolves it per capture afterwards.
 */
export function createIngestPairingHttp({ ingest }) {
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
    if (!ingest) return send(response, 503, { error: 'ingest_unavailable' });
    let device;
    try {
      if (status) {
        if (!UUID.test(status[1])) return send(response, 404, { error: 'pairing_unavailable' });
        device = ingest.pairingConnection(status[1], { accountId: request.account.id });
      } else {
        const body = await readBodyJson(request, 4096);
        const code = typeof body?.code === 'string' ? body.code.trim() : '';
        if (!CODE.test(code)) return send(response, 400, { error: 'invalid_pairing_code' });
        device = ingest.confirmPairing({ code: code.toUpperCase(), accountId: request.account.id });
      }
    } catch (error) {
      if (!(error instanceof IngestHttpError)) throw error;
      if (error.status === 410 || error.status === 404) return send(response, status ? 404 : 410, { error: 'pairing_unavailable' });
      return send(response, 502, { error: 'pairing_failed' });
    }
    if (status) return send(response, 200, { pairingId: device.pairingId, connected: device.connected });
    return send(response, 200, { approved: true, deviceId: device.deviceId ?? null, pairingId: device.pairingId,
      statusUrl: `/api/ingest/v2/pairings/${device.pairingId}/status` });
  };
}
