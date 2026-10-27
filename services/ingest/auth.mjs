import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { IngestHttpError } from './codec.mjs';

export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export function bearer(request) {
  const value = request.headers.authorization;
  return typeof value === 'string' && /^Bearer [A-Za-z0-9_-]{24,200}$/.test(value) ? value.slice(7) : null;
}
export function secureEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function createDeviceAuth({ store, config, now = Date.now }) {
  function pairing() {
    const deviceId = randomUUID(), deviceToken = randomBytes(32).toString('base64url');
    const pairingId = randomUUID(), code = randomBytes(6).toString('hex').toUpperCase();
    const expiresAt = now() + config.pairingTtlMs;
    store.createPairing({ pairingId, codeHash: tokenHash(code), expiresAt, deviceId, tokenHash: tokenHash(deviceToken) });
    return { pairingId, code, deviceId, deviceToken, expiresAt };
  }
  function confirm({ code, accountId }) {
    if (typeof code !== 'string' || !/^[A-F0-9]{12}$/i.test(code)
        || typeof accountId !== 'string' || !accountId || accountId.length > 128) throw new IngestHttpError(422, 'invalid_pairing');
    const device = store.confirmPairing({ codeHash: tokenHash(code.toUpperCase()), accountId });
    if (!device) throw new IngestHttpError(404, 'pairing_not_available');
    return { deviceId: device.deviceId, pairingId: device.pairingId, paired: true };
  }
  function pairingConnection(pairingId, body) {
    const accountId = body?.accountId;
    if (typeof accountId !== 'string' || !accountId || accountId.length > 128)
      throw new IngestHttpError(422, 'invalid_pairing');
    const status = store.getPairingConnection({ pairingId, accountId });
    if (!status) throw new IngestHttpError(404, 'pairing_not_available');
    return status;
  }
  function login({ deviceToken }) {
    if (typeof deviceToken !== 'string' || !/^[A-Za-z0-9_-]{24,200}$/.test(deviceToken)) throw new IngestHttpError(401, 'invalid_device');
    const device = store.getDeviceByTokenHash(tokenHash(deviceToken));
    if (!device || device.revokedAt != null) throw new IngestHttpError(401, 'invalid_device');
    const sessionToken = randomBytes(32).toString('base64url'), sessionId = randomUUID(), expiresAt = now() + config.sessionTtlMs;
    store.createSession({ sessionId, deviceId: device.deviceId, tokenHash: tokenHash(sessionToken), expiresAt });
    return { sessionToken, sessionId, expiresAt, deviceId: device.deviceId, accountId: device.accountId };
  }
  function session(request) {
    const token = bearer(request);
    const identity = token && store.getSessionByTokenHash(tokenHash(token));
    if (!identity || identity.expiresAt <= now() || identity.revokedAt != null) throw new IngestHttpError(401, 'invalid_session');
    return identity;
  }
  return { pairing, confirm, pairingConnection, login, session };
}
