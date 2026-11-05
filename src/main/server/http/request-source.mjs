// Browser source headers are optional for native clients, but an explicit
// cross-site source must never trigger an authenticated resource transfer.
export function hasSameSiteRequestSource(request) {
  if (request.headers['sec-fetch-site'] === 'cross-site') return false;
  if (!request.headers.origin) return true;
  try {
    const origin = new URL(request.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host;
  } catch { return false; }
}
