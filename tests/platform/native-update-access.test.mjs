import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, fail } from '../../services/platform/contracts.ts';
import { verifyCompanionUpdateAccess } from '../../lib/companion-update-access.mjs';

test('native update access checks a session and current website authority before returning only a scoped download capability', async t => {
  const secret = 'native-update-api-test-secret-at-least-32-bytes';
  const identity = { accountId: 'native-owner', accountName: '更新测试#2026', accountProof: 'private-website-proof', nativeAccount: true };
  let revoked = false, mismatch = false, lookups = 0, authorityChecks = 0;
  const app = await createPlatformApp({ internalToken: secret, pairingSecret: secret,
    store: { epoch: 'update-access-test', limits: DEFAULT_LIMITS,
      async nativeSessionIdentity(token) { lookups++; if (token !== 'zsession_active') fail(401, 'native_session_invalid'); return identity; } },
    bridge: async (action, body) => {
      authorityChecks++; assert.equal(action, 'native-update-access'); assert.deepEqual(body, identity);
      if (revoked) fail(403, 'account_authorization_revoked');
      return { valid: true, accountId: mismatch ? 'other-account' : identity.accountId };
    } });
  t.after(() => app.close());
  const post = (payload = {}, token, headers = {}) => app.inject({ method: 'POST', url: '/collector/v1/sessions/update-access', payload,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
  for (const token of [undefined, 'zdev_device', 'zupdate_download', 'website-proof']) assert.equal((await post({}, token, { cookie: 'zoo_account=browser' })).statusCode, 401);
  assert.equal((await post({ accountId: 'forged' }, 'zsession_active')).statusCode, 400);
  assert.equal(lookups, 0); assert.equal(authorityChecks, 0);
  assert.equal((await post({}, 'zsession_expired')).statusCode, 401); assert.equal(authorityChecks, 0);
  const response = await post({}, 'zsession_active'); assert.equal(response.statusCode, 200);
  const body = response.json(); assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'token']);
  assert.match(body.token, /^zupdate_/); assert.equal(verifyCompanionUpdateAccess(body.token, { secret }).accountId, identity.accountId);
  assert.equal(response.headers['cache-control'], 'no-store'); assert.doesNotMatch(response.body, /private-website-proof|zsession_active/);
  assert.ok(Date.parse(body.expiresAt) <= Date.now() + 600_000);
  mismatch = true; assert.equal((await post({}, 'zsession_active')).statusCode, 403);
  revoked = true; assert.equal((await post({}, 'zsession_active')).statusCode, 403);
});
