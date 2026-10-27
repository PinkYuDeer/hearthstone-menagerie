import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';
import { createIngestGateway } from '../../services/ingest/gateway.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('website cookie approval and connection poll bind the exact device to its approving account without any room', async t => {
  const directory = await mkdtemp(join(workPath('tests'), 'pairing-status-http-'));
  const internalToken = 'isolated-pairing-return-status-token';
  const store = createIngestStore({ path: join(directory, 'ingest.sqlite') });
  const ingest = createIngestGateway({ store, config: loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: internalToken }),
    resolveCapture: async () => ({ webState: { state: 'paired_idle' } }) });
  ingest.listen(0, '127.0.0.1'); await once(ingest, 'listening');
  const ingestOrigin = `http://127.0.0.1:${ingest.address().port}`;
  const website = await createServer({ authEnabled: true, mengConfig: null, dataFile: join(directory, 'rooms.json'),
    ingestOrigin, platformInternalToken: internalToken, ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0 });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  const origin = `http://127.0.0.1:${website.address().port}`;
  t.after(async () => {
    website.closeAllConnections(); await new Promise(done => website.close(done));
    ingest.closeAllConnections(); await new Promise(done => ingest.close(done)); store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const invitation = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const owner = await website.accounts.register({ name: 'PairOwner#1001', password: 'Pairing!Http123',
    inviteCode: invitation.code });
  const other = await website.accounts.register({ name: 'PairOther#1002', password: 'Pairing!Http123',
    inviteCode: website.accounts.createInvite(owner.account.id, { tier: 'ordinary' }).code });
  const cookie = account => `zoo_account=${encodeURIComponent(account.token)}`;
  async function post(target, path, body, account) {
    return fetch(target + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(account ? { cookie: cookie(account) } : {}) }, body: JSON.stringify(body) });
  }
  const pair = await (await post(ingestOrigin, '/ingest/v2/pairings', {})).json();
  const approvedResponse = await post(origin, '/api/ingest/v2/pairings/approve', { code: pair.code, accountId: other.account.id }, owner);
  assert.equal(approvedResponse.status, 200);
  const approved = await approvedResponse.json();
  const statusPath = `/api/ingest/v2/pairings/${pair.pairingId}/status`;
  assert.deepEqual(approved, { approved: true, deviceId: pair.deviceId, pairingId: pair.pairingId, statusUrl: statusPath });
  assert.equal(store.getDevice(pair.deviceId).accountId, owner.account.id);
  const lookup = account => fetch(origin + statusPath, { headers: account ? { cookie: cookie(account) } : {} });
  assert.equal((await lookup()).status, 401);
  assert.equal((await lookup(other)).status, 404);
  let status = await lookup(owner);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await status.json(), { pairingId: pair.pairingId, connected: false });
  const unrelated = await (await post(ingestOrigin, '/ingest/v2/pairings', {})).json();
  await post(origin, '/api/ingest/v2/pairings/approve', { code: unrelated.code }, owner);
  await post(ingestOrigin, '/ingest/v2/sessions', { deviceToken: unrelated.deviceToken });
  assert.deepEqual(await (await lookup(owner)).json(), { pairingId: pair.pairingId, connected: false });
  await post(ingestOrigin, '/ingest/v2/sessions', { deviceToken: pair.deviceToken });
  status = await lookup(owner);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { pairingId: pair.pairingId, connected: true });
  assert.equal(store.listCaptures().length, 0);
  assert.deepEqual(Object.keys(website.tournamentEngine.rooms), []);
  const foreign = await fetch(origin + statusPath, { headers: { cookie: cookie(owner), origin: 'https://foreign.example' } });
  assert.equal(foreign.status, 403);
  store.revokeDevice(pair.deviceId);
  assert.equal((await lookup(owner)).status, 404);
});
