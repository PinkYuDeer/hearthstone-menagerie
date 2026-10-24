import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
const localAddress = address => address === '::1' || /^127\./.test(address ?? '') || /^::ffff:127\./.test(address ?? '');
const matches = (received, expected) => typeof expected === 'string' && expected.length >= 32 && typeof received === 'string'
  && Buffer.byteLength(received) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(received), Buffer.from(expected));

// Call only after the public-origin decision has accepted the HTTPS proxy.
// Sakura appends the actual client IP, while retaining client-supplied XFF.
// Trust exactly its final hop; local diagnostics may not spoof public clients.
export function normalizeFormalForwarding(request, publicOrigin) {
  const host = new URL('http://' + request.headers.host).hostname;
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim();
  delete request.headers['x-forwarded-for'];
  delete request.headers['x-real-ip'];
  if (host === new URL(publicOrigin).hostname && localAddress(request.socket.remoteAddress) && isIP(forwarded))
    request.headers['x-forwarded-for'] = forwarded;
}

// The loopback TLS proxy must overwrite Host and X-Forwarded-Proto. The public
// listener never reads a credential body before this transport check succeeds.
export function formalPublicOriginDecision(request, publicOrigin, { trustedProxyToken } = {}) {
  const origin = new URL(publicOrigin);
  let host;
  try { host = new URL('http://' + request.headers.host); }
  catch { return { status: 421 }; }
  const local = localAddress(request.socket.remoteAddress);
  if (local && ['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname)) return null;
  if (host.hostname !== origin.hostname || host.port && host.port !== '443') return { status: 421 };
  let path;
  try { const parsed = new URL(request.url, origin); path = parsed.pathname + parsed.search; }
  catch { return { status: 400 }; }
  if (/^\/internal(?:\/|$)/.test(path) || /^\/(?:live-test|live-dev)\.html(?:\?|$)/.test(path)
      || /^\/api\/live-test(?:\/|$)/.test(path)) return { status: 404 };
  if (request.socket.encrypted || local && request.headers['x-forwarded-proto'] === 'https'
      && matches(request.headers['x-zoo-https-proxy'], trustedProxyToken)) return null;
  if (['GET', 'HEAD'].includes(request.method)) return { status: 308, location: origin.origin + path };
  return { status: 426 };
}
