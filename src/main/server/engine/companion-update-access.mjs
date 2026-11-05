import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const PREFIX = 'zupdate_';
const AUDIENCE = 'zoo-companion-update-blobs/v1';
const MAXIMUM_LIFETIME = 10 * 60 * 1000;
const validSecret = secret => typeof secret === 'string' && Buffer.byteLength(secret) >= 32;
const signature = (payload, secret) => createHmac('sha256', secret).update(AUDIENCE + '\0' + payload).digest();

// A download capability has no account/session proof and cannot authorize any
// collector or game operation. Keep it in memory and send it only in a header.
export function issueCompanionUpdateAccess({ secret, accountId, now = Date.now(), ttlMs = MAXIMUM_LIFETIME }) {
  if (!validSecret(secret) || typeof accountId !== 'string' || !accountId || accountId.length > 200
      || !Number.isSafeInteger(now) || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAXIMUM_LIFETIME)
    throw new TypeError('Invalid companion update access configuration');
  const expires = now + ttlMs;
  const payload = Buffer.from(JSON.stringify({ aud: AUDIENCE, sub: accountId, iat: now, exp: expires,
    nonce: randomBytes(16).toString('base64url') })).toString('base64url');
  return { token: PREFIX + payload + '.' + signature(payload, secret).toString('base64url'), expiresAt: new Date(expires).toISOString() };
}

export function verifyCompanionUpdateAccess(token, { secret, now = Date.now() } = {}) {
  if (!validSecret(secret) || !Number.isSafeInteger(now) || typeof token !== 'string' || token.length > 1500 || !token.startsWith(PREFIX)) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token.slice(PREFIX.length));
  if (!match) return null;
  const [ , encoded, supplied ] = match;
  const bytes = Buffer.from(supplied, 'base64url'), expected = signature(encoded, secret);
  if (bytes.length !== expected.length || bytes.toString('base64url') !== supplied || !timingSafeEqual(bytes, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.aud !== AUDIENCE || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 200
        || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat > now
        || payload.exp <= now || payload.exp - payload.iat < 1 || payload.exp - payload.iat > MAXIMUM_LIFETIME
        || !/^[A-Za-z0-9_-]{22}$/.test(payload.nonce)) return null;
    return { accountId: payload.sub, expiresAt: new Date(payload.exp).toISOString() };
  } catch { return null; }
}
