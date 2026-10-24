import test from 'node:test';
import assert from 'node:assert/strict';
import { issueCompanionUpdateAccess, verifyCompanionUpdateAccess } from '../../lib/companion-update-access.mjs';

test('update capability is scoped, short lived, tamper resistant, and independent of account proofs', () => {
  const secret = 'fixture-only-update-access-secret-123456';
  const now = 1900000000000;
  const access = issueCompanionUpdateAccess({ secret, accountId: 'account-fixture', now });
  assert.match(access.token, /^zupdate_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(verifyCompanionUpdateAccess(access.token, { secret, now }), { accountId: 'account-fixture', expiresAt: access.expiresAt });
  assert.equal(verifyCompanionUpdateAccess(access.token, { secret, now: now + 600000 }), null);
  assert.equal(verifyCompanionUpdateAccess(access.token, { secret, now: now - 1 }), null);
  assert.equal(verifyCompanionUpdateAccess(access.token, { secret: secret + 'other', now }), null);
  assert.equal(verifyCompanionUpdateAccess(access.token.replace(/.$/, access.token.endsWith('A') ? 'B' : 'A'), { secret, now }), null);
  assert.equal(verifyCompanionUpdateAccess('zsession_' + access.token, { secret, now }), null);
  assert.equal(verifyCompanionUpdateAccess(access.token + '\r\n', { secret, now }), null);
  assert.equal(verifyCompanionUpdateAccess(access.token), null);
  assert.notEqual(issueCompanionUpdateAccess({ secret, accountId: 'account-fixture', now }).token, access.token);
  assert.throws(() => issueCompanionUpdateAccess({ secret, accountId: 'account-fixture', now, ttlMs: 600001 }));
  assert.throws(() => issueCompanionUpdateAccess({ secret: 'short', accountId: 'account-fixture', now }));
});
