import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const password = 'Global-Invites-Test!2026';
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-global-invites-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { cookie, body } = {}) {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json(),
      cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, code) {
    const result = await request('/api/auth/register', { body: { name, password, inviteCode: code } });
    assert.equal(result.status, 201);
    return result;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('开发者#4321', bootstrap.code);
  return { server, request, register, dev, bootstrap };
}

test('developer can list all issuers with complete public records while default remains own records', async t => {
  const h = await fixture(t);
  const managementInvite = h.server.accounts.createInvite(h.dev.data.account.id, { tier: 'management' });
  const manager = await h.register('分发者#4322', managementInvite.code);
  const used = h.server.accounts.createInvite(manager.data.account.id);
  const recipient = await h.register('兑换者#4323', used.code);
  const active = h.server.accounts.createInvite(manager.data.account.id);
  const revoked = h.server.accounts.createInvite(manager.data.account.id);
  h.server.accounts.revokeInvite(manager.data.account.id, revoked.id);
  const expired = h.server.accounts.createInvite(manager.data.account.id);
  h.server.accounts.db.prepare('UPDATE account_invites SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', expired.id);
  const all = await h.request('/api/account/invites?scope=all', { cookie: h.dev.cookie });
  assert.equal(all.status, 200);
  assert.equal(all.data.invites.length, 6);
  const find = id => all.data.invites.find(item => item.id === id);
  assert.equal(find(h.bootstrap.id).issuerId, null);
  assert.equal(find(h.bootstrap.id).issuerName, null);
  assert.equal(find(used.id).issuerId, manager.data.account.id);
  assert.equal(find(used.id).issuerName, manager.data.account.name);
  assert.equal(find(used.id).redeemedBy, recipient.data.account.name);
  assert.equal(find(used.id).status, 'redeemed');
  assert.ok(find(used.id).redeemedAt);
  assert.equal(find(active.id).status, 'active');
  assert.equal(find(active.id).code, active.code);
  assert.equal(find(active.id).createdAt, active.createdAt);
  assert.equal(find(active.id).expiresAt, active.expiresAt);
  assert.equal(find(active.id).canRevoke, true);
  assert.equal(find(revoked.id).status, 'revoked');
  assert.equal(find(revoked.id).canRevoke, false);
  assert.equal(find(expired.id).status, 'expired');
  assert.doesNotMatch(JSON.stringify(all.data), /password|digest|token/i);
  const own = await h.request('/api/account/invites', { cookie: h.dev.cookie });
  assert.deepEqual(own.data.invites.map(item => item.id), [managementInvite.id]);
  const managementOwn = await h.request('/api/account/invites?scope=mine', { cookie: manager.cookie });
  assert.equal(managementOwn.status, 200);
  assert.equal(managementOwn.data.invites.length, 4);
  assert.ok(managementOwn.data.invites.every(item => item.issuerId === manager.data.account.id));
  assert.equal((await h.request('/api/account/invites?scope=all', { cookie: manager.cookie })).status, 403);
  assert.equal((await h.request('/api/account/invites?scope=anything', { cookie: h.dev.cookie })).status, 400);
  assert.equal((await h.request('/api/account/invites?scope=', { cookie: h.dev.cookie })).status, 400);
  assert.equal((await h.request('/api/account/invites?scope=all')).status, 401);
  assert.throws(() => h.server.accounts.listInvites(manager.data.account.id, { scope: 'all' }), error => error.status === 403);
});

test('developer access is recomputed for existing sessions after the developer identity is removed', async t => {
  const h = await fixture(t);
  const invitation = h.server.accounts.createInvite(h.dev.data.account.id, { tier: 'developer' });
  const second = await h.register('其他开发者#4324', invitation.code);
  assert.equal((await h.request('/api/account/invites?scope=all', { cookie: second.cookie })).status, 200);
  const db = h.server.accounts.db;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE account_invites SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), invitation.id);
    db.prepare("DELETE FROM account_achievements WHERE account_id = ? AND tier = 'developer'").run(second.data.account.id);
    db.prepare("UPDATE accounts SET invite_tier = 'ordinary' WHERE id = ?").run(second.data.account.id);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  assert.equal((await h.request('/api/account/invites?scope=all', { cookie: second.cookie })).status, 403);
  assert.equal((await h.request('/api/account/invites?scope=mine', { cookie: second.cookie })).status, 200);
});
