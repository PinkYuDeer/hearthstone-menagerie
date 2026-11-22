import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';

test('garden reports require account rights and expose the authenticated canonical page visit', async t => {
  const h = await httpFixture(t, { engine: createTestEngine() }, { authenticated: true, options: { pagesFromDist: true } });
  const registration = await h.request('/api/auth/register', { body: { name: 'GardenAdmin#1234', password: 'Garden-Strong-2026!',
    inviteCode: h.server.accounts.pendingBootstrapInvite().code } });
  const { cookie } = registration;
  assert.equal(registration.status, 201);
  const owner = registration.data.account;
  const origin = `http://127.0.0.1:${h.server.address().port}`;
  const page = await fetch(origin + '/garden-data?view=members', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /garden-data-members/);
  const visit = await h.request('/api/account/visit', { cookie, body: { page: '/profile?name=secret#stats', expectedAccountId: owner.id } });
  assert.equal(visit.status, 200);
  const members = await h.request('/api/account/analytics/members', { cookie });
  assert.equal(members.status, 200);
  const [member] = members.data.members;
  assert.deepEqual(member.pageFootprints.map(item => item.pageKey).sort(), ['/garden-data', '/profile#stats']);
  assert.equal((await h.request('/api/account/analytics/animals?expectedAccountId=stale', { cookie })).status, 409);
  assert.equal((await h.request('/api/account/analytics?days=15', { cookie })).status, 400);
  assert.equal((await h.request('/api/account/analytics/members')).status, 401);
  const regular = await h.request('/api/auth/register', { body: { name: 'GardenMember#1234', password: 'Garden-Strong-2026!',
    inviteCode: h.server.accounts.createInvite(owner.id).code } });
  assert.equal((await h.request('/api/account/analytics/members', { cookie: regular.cookie })).status, 403);
});
