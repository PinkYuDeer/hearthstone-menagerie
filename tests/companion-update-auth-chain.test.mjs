import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createServer } from '../server.mjs';
import { createIngestStore } from '../services/ingest/store.mjs';
import { createIngestGateway } from '../services/ingest/gateway.mjs';
import { loadIngestConfig } from '../services/ingest/config.mjs';
import { prepareCompanionUpdate, publishCompanionUpdate,
  COMPANION_UPDATE_BLOB_PREFIX } from '../lib/companion-updates.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

// Exercise the production website proxy, ingest device authentication, ticket
// issuer and blob authorization together. No browser/account cookie is sent.
async function fixture(t, { ageMs = 10_000, sessionTtlMs = 60 * 60_000 } = {}) {
  const parent = workPath('tmp', 'companion-update-auth-chain');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'case-'));
  const repositoryDirectory = join(directory, 'updates');
  const packageDirectory = join(directory, 'package');
  await mkdir(join(packageDirectory, 'app'), { recursive: true });
  const content = Buffer.from('signed update downloaded with the existing companion login');
  await writeFile(join(packageDirectory, 'app', 'Zoo.Desktop.exe'), content);
  const publication = { packageDirectory, repositoryDirectory,
    signingDirectory: join(directory, 'signing'), serverUrl: 'http://127.0.0.1:4175' };
  const release = await prepareCompanionUpdate(publication);
  await publishCompanionUpdate(publication);
  const blobPath = COMPANION_UPDATE_BLOB_PREFIX + release.payload.files[0].sha256;
  let time = Date.now() - ageMs;
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'update-chain-fixture-shared-internal-secret' }), sessionTtlMs };
  const store = createIngestStore({ path: join(directory, 'ingest.sqlite'), now: () => time });
  const ingest = createIngestGateway({ store, config, now: () => time,
    resolveCapture: async () => ({ webState: { state: 'paired_idle' } }) });
  const calls = [];
  ingest.on('request', request => calls.push(new URL(request.url, 'http://localhost').pathname));
  let website, origin;
  t.after(async () => {
    if (website) { website.closeAllConnections(); await new Promise(done => website.close(done)); }
    ingest.closeAllConnections(); await new Promise(done => ingest.close(done));
    store.close();
    assert.ok(resolve(directory).startsWith(resolve(parent) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  ingest.listen(0, '127.0.0.1'); await once(ingest, 'listening');
  const ingestOrigin = `http://127.0.0.1:${ingest.address().port}`;
  async function startWebsite() {
    website = await createServer({ dataFile: join(directory, 'rooms.json'),
      sqliteFile: join(directory, 'website.sqlite'), mengConfig: null, authEnabled: true,
      platformInternalToken: config.internalToken, ingestOrigin, ingestCompanionPollMs: 0,
      legacyPlatformBridge: false, pagesFromDist: true, companionUpdatesDirectory: repositoryDirectory });
    website.listen(0, '127.0.0.1'); await once(website, 'listening');
    origin = `http://127.0.0.1:${website.address().port}`;
  }
  await startWebsite();
  async function post(path, body = {}, token, internal = false) {
    const response = await fetch((internal ? ingestOrigin : origin) + path, {
      method: 'POST', redirect: 'manual', headers: {
        'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}),
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  }
  const pair = await post('/ingest/v2/pairings');
  assert.equal(pair.status, 201);
  assert.equal((await post('/internal/v2/pairings/confirm', {
    code: pair.body.code, accountId: 'update-chain-fixture-account',
  }, config.internalToken, true)).status, 200);
  async function login() {
    const result = await post('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken });
    assert.equal(result.status, 201);
    assert.equal(result.body.accountId, 'update-chain-fixture-account');
    assert.equal(result.body.deviceId, pair.body.deviceId);
    return result.body.sessionToken;
  }
  const sessionToken = await login();
  async function access(token = sessionToken) {
    return post('/ingest/v2/update-access', {}, token);
  }
  async function download(token, method = 'GET') {
    const response = await fetch(origin + blobPath, { method, redirect: 'manual',
      headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(5000) });
    return { response, bytes: Buffer.from(await response.arrayBuffer()) };
  }
  return { calls, content, access, download, login,
    advance: milliseconds => { time += milliseconds; }, currentTime: () => { time = Date.now(); },
    rotateKey: async () => {
      website.closeAllConnections(); await new Promise(done => website.close(done)); website = null;
      config.internalToken = 'update-chain-fixture-rotated-internal-secret';
      await startWebsite();
    } };
}

test('logged-in companion downloads signed updates through the real website without another browser login', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  assert.equal((await f.download()).response.status, 401);
  const ticket = await f.access(); assert.equal(ticket.status, 200);
  assert.match(ticket.body.token, /^zupdate_/);
  const head = await f.download(ticket.body.token, 'HEAD');
  assert.equal(head.response.status, 200); assert.equal(head.bytes.length, 0);
  const file = await f.download(ticket.body.token);
  assert.equal(file.response.status, 200); assert.deepEqual(file.bytes, f.content);
  assert.equal(file.response.headers.get('cache-control'), 'private, no-store');
  assert.equal(f.calls.filter(path => path === '/ingest/v2/pairings').length, 1);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/sessions').length, 1);
});

test('expired ingest sessions renew with the existing device and download without repeating pairing', { timeout: 20000 }, async t => {
  const f = await fixture(t, { sessionTtlMs: 1000 });
  f.advance(1001);
  assert.equal((await f.access()).status, 401);
  const renewed = await f.login();
  const ticket = await f.access(renewed); assert.equal(ticket.status, 200);
  assert.equal((await f.download(ticket.body.token)).response.status, 200);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/pairings').length, 1);
  assert.equal(f.calls.filter(path => path === '/internal/v2/pairings/confirm').length, 1);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/sessions').length, 2);
});

test('expired download tickets refresh from the same signed-in session without another login', { timeout: 20000 }, async t => {
  const f = await fixture(t, { ageMs: 10 * 60_000 + 1000 });
  const old = await f.access(); assert.equal(old.status, 200);
  assert.equal((await f.download(old.body.token)).response.status, 401);
  f.currentTime();
  const refreshed = await f.access(); assert.equal(refreshed.status, 200);
  assert.equal((await f.download(refreshed.body.token)).response.status, 200);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/pairings').length, 1);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/sessions').length, 1);
});

test('rotated update signing authority accepts a refreshed ticket from the existing device session', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const old = await f.access(); assert.equal(old.status, 200);
  await f.rotateKey();
  assert.equal((await f.download(old.body.token)).response.status, 401);
  const refreshed = await f.access(); assert.equal(refreshed.status, 200);
  assert.equal((await f.download(refreshed.body.token)).response.status, 200);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/pairings').length, 1);
  assert.equal(f.calls.filter(path => path === '/ingest/v2/sessions').length, 1);
});
