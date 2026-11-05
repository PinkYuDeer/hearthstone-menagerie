import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const PURPOSE = 'native-web-authorization-v1\n';
const hash = value => createHash('sha256').update(value).digest('hex');
const equal = (left, right) => {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};
function binding({ body, cookie = '', authorization = '' }) {
  return { bodyHash: hash(JSON.stringify(body)), cookieHash: hash(cookie), authorizationHash: hash(authorization) };
}

// Only the website proxy creates this proof, after its authenticated Oracle
// operation succeeds. Public headers must never be forwarded as this proof.
export function createNativeWebAuthorizationContext(input, secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Native web authorization requires an internal signing secret');
  const payload = Buffer.from(JSON.stringify({ v: 1, at: input.now ?? Date.now(), ...binding(input) })).toString('base64url');
  return payload + '.' + createHmac('sha256', secret).update(PURPOSE + payload).digest('base64url');
}

export function readNativeWebAuthorizationContext(value, input) {
  try {
    if (typeof input.secret !== 'string' || Buffer.byteLength(input.secret) < 32 || typeof value !== 'string' || value.length > 2048) return null;
    const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(value);
    if (!parts || !equal(parts[2], createHmac('sha256', input.secret).update(PURPOSE + parts[1]).digest('base64url'))) return null;
    const context = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')), now = input.now ?? Date.now();
    if (context.v !== 1 || !Number.isSafeInteger(context.at) || context.at < now - 30000 || context.at > now + 5000) return null;
    for (const [key, expected] of Object.entries(binding(input))) if (context[key] !== expected) return null;
    return { issuedAt: context.at };
  } catch { return null; }
}

const SOURCE_PURPOSE = 'native-web-authorization-source-v1\n';
// Source provenance never attests that the browser passed Oracle or approved
// anything. Its separate purpose cannot be used as an approval capability.
export function createNativeWebAuthorizationSource(input, secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32 || !isIP(input.clientIp)) throw new Error('Native authorization source requires a valid IP and internal signing secret');
  const payload = Buffer.from(JSON.stringify({ v: 1, at: input.now ?? Date.now(), clientIp: input.clientIp,
    method: input.method, path: input.path, bodyHash: hash(JSON.stringify(input.body)) })).toString('base64url');
  return payload + '.' + createHmac('sha256', secret).update(SOURCE_PURPOSE + payload).digest('base64url');
}

export function readNativeWebAuthorizationSource(value, input) {
  try {
    if (typeof input.secret !== 'string' || Buffer.byteLength(input.secret) < 32 || typeof value !== 'string' || value.length > 2048) return null;
    const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(value);
    if (!parts || !equal(parts[2], createHmac('sha256', input.secret).update(SOURCE_PURPOSE + parts[1]).digest('base64url'))) return null;
    const context = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')), now = input.now ?? Date.now();
    if (context.v !== 1 || !Number.isSafeInteger(context.at) || context.at < now - 30000 || context.at > now + 5000 || !isIP(context.clientIp)) return null;
    if (context.method !== input.method || context.path !== input.path || context.bodyHash !== hash(JSON.stringify(input.body))) return null;
    return { clientIp: context.clientIp, issuedAt: context.at };
  } catch { return null; }
}
