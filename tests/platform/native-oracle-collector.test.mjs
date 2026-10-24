import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { issueCompanionUpdateAccess, verifyCompanionUpdateAccess } from '../../lib/companion-update-access.mjs';

const SECRET = 'oracle-collector-isolated-internal-secret-2026';
const PASSWORD = 'Oracle-Collector-Test!2026';
const NAME = '神谕采集器#2026';

test('PostgreSQL and real HTTP require Cap for fresh login while preserving web pairing and existing collector sessions',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'zoo-oracle-collector-'));
    let website, websiteOrigin, capCalls = 0, app;
    // This adapter resolves the temporary website's assigned port after both
    // services exist. It performs real HTTP, with no account/store mocks.
    const config = { connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: SECRET, pairingSecret: SECRET,
      nativeLoginIpLimit: 100, nativeLoginAccountLimit: 100,
      bridge: async (action, body, headers = {}) => {
        const response = await fetch(new URL('/internal/platform/v1/' + action, websiteOrigin), {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': SECRET, ...headers }, body: JSON.stringify(body) });
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error), { statusCode: response.status, ...result,
          code: result.code ?? result.error ?? 'legacy_authority_rejected' });
        return result;
      } };
    t.after(async () => {
      if (website) { website.closeAllConnections(); await new Promise(resolve => website.close(resolve)); }
      if (app) await app.close();
      await rm(directory, { force: true, recursive: true });
    });
    app = await createPlatformApp(config); await app.listen({ host: '127.0.0.1', port: 0 });
    const platformPort = app.server.address().port;
    const blob = Buffer.from('oracle-update-download-fixture');
    const blobHash = createHash('sha256').update(blob).digest('hex');
    const updatesDirectory = join(directory, 'updates');
    await mkdir(join(updatesDirectory, 'blobs'), { recursive: true });
    await writeFile(join(updatesDirectory, 'blobs', blobHash), blob);
    website = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, managementLoginFile: null,
      presenceGraceMs: 3600000, platformApiOrigin: app.listeningOrigin, platformInternalToken: SECRET,
      companionUpdatesDirectory: updatesDirectory,
      oracleGate: { enabled: true, capOrigin: 'http://unused-cap.invalid:3000', siteKey: 'collector-tests', secret: 'isolated-cap-private-secret',
        hashingSecret: 'isolated-oracle-hashing-secret-collector-2026', fetchImpl: async (url, init) => {
          capCalls++;
          assert.equal(url, 'http://unused-cap.invalid:3000/collector-tests/siteverify');
          assert.equal(JSON.parse(init.body).response, 'isolated-browser-cap-token-' + capCalls);
          return new Response(JSON.stringify({ success: true }), { headers: { 'content-type': 'application/json' } });
        } } });
    website.listen(0, '127.0.0.1'); await once(website, 'listening');
    websiteOrigin = `http://127.0.0.1:${website.address().port}`;
    config.publicOrigin = websiteOrigin;
    const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
    const registered = await website.accounts.register({ name: NAME, password: PASSWORD, inviteCode: bootstrap.code });
    const engine = website.tournamentEngine;
    const judge = engine.createSession({ name: '神谕测试裁判#2026', role: 'judge' });
    const actor = engine.createSession({ name: NAME, role: 'player' });
    let room = engine.createRoom(judge.token, { title: 'Oracle isolated collector' });
    room = engine.action(room.id, actor.token, { type: 'join', seat: 1, revision: room.revision });
    const request = async (path, body, headers = {}) => {
      const response = await fetch(websiteOrigin + path, { method: body === undefined ? 'GET' : 'POST', headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text(); let result; try { result = JSON.parse(text); } catch { result = text; }
      return { status: response.status, headers: response.headers, body: result };
    };
    const credentials = { name: NAME, password: PASSWORD, deviceName: 'Oracle isolated Windows', privacyVersion: '2026-10-16' };
    const accountId = registered.account.id;
    const nativeSessions = async () => (await app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_native_sessions WHERE account_id=$1', [accountId])).rows[0].n;
    for (const password of [PASSWORD, 'wrong-password']) {
      const fresh = await request('/collector/v1/sessions/login', { ...credentials, password });
      assert.equal(fresh.status, 428, JSON.stringify(fresh.body));
      assert.equal(fresh.body.code, 'ORACLE_REQUIRED'); assert.equal(fresh.body.oracle.level, 1);
      assert.equal(fresh.body.oracle.native, true); assert.equal(fresh.body.oracle.pairingUrl, '/collector-pairing.html');
    }
    assert.equal(await nativeSessions(), 0, 'fresh gated password attempts must not create native sessions');
    assert.equal(capCalls, 0, 'native password requests must never invoke browser Cap');

    // Seed only the retained-session boundary: this is a real persisted session
    // issued before the login policy changed, backed by a real AccountStore proof.
    // New clients below must complete website Cap and use the pairing HTTP flow.
    const login = await app.platformStore.newNativeSession({ accountId, accountName: NAME, accountProof: registered.token,
      expiresAt: registered.expiresAt }, credentials.deviceName, 'oracle-test/retained-session', credentials.privacyVersion);
    const sessionToken = login.sessionToken;
    const handshake = () => request('/collector/v1/sessions/handshake', { accountId, gameSessionId: 'oracle-live-game', gameActive: false }, { authorization: 'Bearer ' + sessionToken });
    const first = await handshake(); assert.equal(first.status, 200, JSON.stringify(first.body));
    const binding = first.body.binding; assert.equal(binding.roomId, room.id);
    assert.equal(await nativeSessions(), 1);

    const browserCookies = new Map();
    const browserRequest = async (path, body, headers = {}) => {
      const response = await request(path, body, { cookie: [...browserCookies].map(([key, value]) => `${key}=${value}`).join('; '),
        'user-agent': 'Oracle Collector Browser', ...headers });
      for (const value of response.headers.getSetCookie()) {
        const [key, ...rest] = value.split(';')[0].split('='); browserCookies.set(key, rest.join('='));
      }
      return response;
    };
    const webCredentials = { name: NAME, password: PASSWORD };
    assert.equal((await browserRequest('/api/v1/collector/context')).status, 401);
    const challenge = await browserRequest('/api/auth/login', webCredentials);
    assert.equal(challenge.status, 428); assert.equal(challenge.body.oracle.level, 1);
    assert.equal(browserCookies.has('zoo_account'), false);
    const verified = await browserRequest('/api/oracle-gate/verify', { challengeId: challenge.body.oracle.challengeId, capToken: 'isolated-browser-cap-token-1' });
    assert.equal(verified.status, 200, JSON.stringify(verified.body)); assert.equal(capCalls, 1);
    const webLogin = await browserRequest('/api/auth/login', webCredentials, { 'x-oracle-pass': verified.body.token });
    assert.equal(webLogin.status, 200, JSON.stringify(webLogin.body));
    const cookie = [...browserCookies].map(([key, value]) => `${key}=${value}`).join('; ');
    const context = await browserRequest('/api/v1/collector/context');
    assert.equal(context.status, 200); assert.equal(context.body.accountId, accountId);
    assert.ok(context.body.memberships.some(membership => membership.roomId === room.id));
    const access = await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + sessionToken });
    assert.equal(access.status, 200); assert.equal(verifyCompanionUpdateAccess(access.body.token, { secret: SECRET }).accountId, accountId);
    assert.deepEqual(Object.keys(access.body).sort(), ['expiresAt', 'token']);
    assert.equal((await request('/collector/v1/sessions/update-access', {}, { cookie })).status, 401);
    assert.equal((await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + binding.deviceToken })).status, 401);
    assert.equal((await request('/collector/v1/sessions/update-access', { accountId }, { authorization: 'Bearer ' + sessionToken })).status, 400);
    const blobPath = '/companion/v1/updates/blobs/' + blobHash;
    const download = async (headers = {}, method = 'GET', path = blobPath) => {
      const response = await fetch(websiteOrigin + path, { method, headers });
      return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
    };
    const nativeDownload = await download({ authorization: 'Bearer ' + access.body.token });
    assert.equal(nativeDownload.status, 200); assert.deepEqual(nativeDownload.bytes, blob);
    assert.equal(nativeDownload.headers.get('cache-control'), 'private, no-store');
    assert.equal((await download({ cookie })).status, 200);
    for (const token of [undefined, sessionToken, binding.deviceToken, access.body.token + 'x',
      issueCompanionUpdateAccess({ secret: SECRET, accountId, now: Date.now() - 600_001 }).token]) {
      const headers = token ? { authorization: 'Bearer ' + token } : {};
      for (const method of ['GET', 'HEAD']) assert.equal((await download(headers, method)).status, 401);
    }
    assert.equal((await download({}, 'GET', blobPath + '?token=' + encodeURIComponent(access.body.token))).status, 404);
    assert.equal((await download({ authorization: 'Bearer ' + access.body.token }, 'GET', '/js/roles.js')).status, 401,
      'update capability must not unlock website rules or gameplay resources');

    const blocked = await request('/collector/v1/sessions/login', credentials, { 'x-oracle-pass': 'forged', 'x-forwarded-for': '198.51.100.7' });
    assert.equal(blocked.status, 428); assert.equal(blocked.body.code, 'ORACLE_REQUIRED');
    assert.equal(blocked.body.oracle.native, true); assert.equal(blocked.body.oracle.pairingUrl, '/collector-pairing.html');
    assert.equal(await nativeSessions(), 1, 'gated password login must not persist another native session');

    // A browser already authenticated to the website can pair without a new
    // challenge even while password login is gated. Device credentials remain
    // the authority for polling and uploads.
    const pair = await request('/collector/v1/pairings', { deviceName: 'Oracle paired Windows', clientVersion: 'oracle-test/1' });
    assert.equal(pair.status, 201);
    const verificationUri = new URL(pair.body.verificationUri);
    assert.equal(verificationUri.origin, websiteOrigin); assert.equal(verificationUri.pathname, '/collector-pairing.html');
    assert.equal(verificationUri.searchParams.get('code'), pair.body.userCode);
    const pairingPage = await browserRequest(verificationUri.pathname + verificationUri.search);
    assert.equal(pairingPage.status, 200); assert.match(pairingPage.body, /collector-pairing\.js/);
    assert.equal((await browserRequest('/collector-pairing.js')).status, 200);
    const polling = () => request(`/collector/v1/pairings/${pair.body.pairingId}/token`, { pollToken: pair.body.pollToken });
    assert.equal((await polling()).status, 202);
    assert.equal((await request('/api/v1/collector/pairings/approve', { userCode: pair.body.userCode, roomId: room.id })).status, 401);
    assert.equal((await polling()).status, 202, 'anonymous approval cannot authorize the device');
    const approved = await request('/api/v1/collector/pairings/approve', { userCode: pair.body.userCode, roomId: room.id }, { cookie });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const paired = await polling(); assert.equal(paired.status, 200); assert.equal(paired.body.status, 'approved');

    // Published desktop clients require a real account session. Even an already
    // logged-in browser must verify this particular authorization with Cap.
    const authorization = await request('/collector/v1/authorizations', { deviceName: 'Oracle browser Windows', clientVersion: 'oracle-test/web',
      privacyVersion: credentials.privacyVersion, name: NAME });
    assert.equal(authorization.status, 201, JSON.stringify(authorization.body));
    assert.equal(new URL(authorization.body.verificationUri).origin, websiteOrigin);
    const webPolling = () => request('/collector/v1/authorizations/' + authorization.body.authorizationId + '/token', { pollToken: authorization.body.pollToken });
    assert.equal((await webPolling()).status, 202);
    const approvalBody = { userCode: authorization.body.userCode };
    const approvalHeaders = { 'x-companion-account': webLogin.body.account.id };
    const approvalChallenge = await browserRequest('/api/v1/collector/authorizations/approve', approvalBody, approvalHeaders);
    assert.equal(approvalChallenge.status, 428); assert.equal(approvalChallenge.body.oracle.level, 1);
    assert.equal(await nativeSessions(), 1, 'website Cookie alone must not create the desktop account session');
    assert.equal((await webPolling()).status, 202);
    const approvalPass = await browserRequest('/api/oracle-gate/verify', { challengeId: approvalChallenge.body.oracle.challengeId, capToken: 'isolated-browser-cap-token-2' });
    assert.equal(approvalPass.status, 200, JSON.stringify(approvalPass.body));
    const approval = await browserRequest('/api/v1/collector/authorizations/approve', approvalBody, { ...approvalHeaders, 'x-oracle-pass': approvalPass.body.token });
    assert.equal(approval.status, 200, JSON.stringify(approval.body));
    assert.equal(approval.body.authorizationId, authorization.body.authorizationId);
    assert.equal(approval.body.sessionToken, undefined); assert.equal(approval.body.pollToken, undefined);
    const authorized = await webPolling(); assert.equal(authorized.status, 200, JSON.stringify(authorized.body));
    assert.equal(authorized.body.status, 'approved'); assert.equal(authorized.body.account.id, accountId);
    assert.match(authorized.body.sessionToken, /^zsession_/);
    assert.deepEqual((await webPolling()).body, authorized.body, 'lost native response retries must return the same session');
    assert.equal(await nativeSessions(), 2);
    const webHandshake = await request('/collector/v1/sessions/handshake', { accountId, gameActive: false }, { authorization: 'Bearer ' + authorized.body.sessionToken });
    assert.equal(webHandshake.status, 200, JSON.stringify(webHandshake.body));
    const webBinding = webHandshake.body.binding; assert.equal(webBinding.roomId, room.id);
    const webUpdate = await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + authorized.body.sessionToken });
    assert.equal(webUpdate.status, 200, JSON.stringify(webUpdate.body));
    assert.equal((await download({ authorization: 'Bearer ' + webUpdate.body.token })).status, 200);
    const observation = id => ({ observationId: id, controlSeq: '1', kind: 'identity_observation', schemaVersion: 1,
      providerVersion: 'oracle-test/1', observedAt: new Date().toISOString(), relatedSourceWatermarks: [], payload: { battleTag: NAME } });
    for (const target of [binding, paired.body, webBinding]) {
      const body = observation('oracle-observation-' + target.captureId);
      const path = '/collector/v1/captures/' + target.captureId + '/observations';
      const headers = { authorization: 'Bearer ' + target.deviceToken, 'x-server-recovery-epoch': login.serverRecoveryEpoch };
      const accepted = await request(path, body, headers); assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
      const duplicate = await request(path, body, headers); assert.equal(duplicate.status, 200); assert.equal(duplicate.body.status, 'duplicate');
      assert.equal((await request('/api/v1/me/tasks', undefined, headers)).status, 200);
    }
    await app.platformStore.pool.query("UPDATE platform_captures SET updated_at=now()-interval '2 minutes' WHERE id=$1", [binding.captureId]);
    assert.equal((await handshake()).status, 200);
    assert.equal((await app.platformStore.liveDev(room.id)).devices.find(device => device.captureId === binding.captureId).status, 'connected');
    for (let index = 0; index < 2; index++) {
      const controller = new AbortController();
      const stream = await fetch(`${websiteOrigin}/api/rooms/${room.id}/events?token=${encodeURIComponent(actor.token)}`, { headers: { cookie }, signal: controller.signal });
      assert.equal(stream.status, 200); assert.match(stream.headers.get('content-type'), /text\/event-stream/);
      const reader = stream.body.getReader(); const chunk = await reader.read();
      assert.match(Buffer.from(chunk.value).toString(), /data:/); controller.abort(); await reader.cancel().catch(() => {});
    }
    await app.close(); app = await createPlatformApp(config); await app.listen({ host: '127.0.0.1', port: platformPort });
    const resumed = await handshake(); assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    assert.deepEqual(resumed.body.binding, binding, 'service restart must preserve session and device/capture ownership');
    const pairedHeaders = { authorization: 'Bearer ' + paired.body.deviceToken, 'x-server-recovery-epoch': paired.body.serverRecoveryEpoch };
    assert.equal((await request('/api/v1/me/tasks', undefined, pairedHeaders)).status, 200);
    assert.equal((await request('/collector/v1/captures/' + paired.body.captureId + '/observations', { ...observation('oracle-after-restart'), controlSeq: '2' }, pairedHeaders)).status, 201);
    const webResumed = await request('/collector/v1/sessions/handshake', { accountId, gameActive: false }, { authorization: 'Bearer ' + authorized.body.sessionToken });
    assert.equal(webResumed.status, 200, JSON.stringify(webResumed.body)); assert.deepEqual(webResumed.body.binding, webBinding);
    assert.deepEqual((await webPolling()).body, authorized.body, 'service restart must preserve the browser authorization result');
    assert.equal(await nativeSessions(), 2, 'pairing and reconnects must not manufacture further account sessions');
    assert.equal(capCalls, 2, 'website login and approval each require Cap; normal collector operations must not request another');
    assert.equal(website.accounts.db.prepare("SELECT count(*) AS n FROM oracle_gate_challenges WHERE state='consumed'").get().n, 2);
    await app.platformStore.pool.query("UPDATE platform_native_sessions SET expires_at=now()-interval '1 second' WHERE account_id=$1", [accountId]);
    assert.equal((await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + sessionToken })).status, 401);
    await app.platformStore.pool.query("UPDATE platform_native_sessions SET expires_at=now()+interval '1 hour' WHERE account_id=$1", [accountId]);
    const identity = await app.platformStore.nativeSessionIdentity(sessionToken);
    website.accounts.logout(identity.accountProof);
    const upstreamRevoked = await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + sessionToken });
    assert.equal(upstreamRevoked.status, 403); assert.equal(upstreamRevoked.body.code, 'account_authorization_revoked');
    const revoked = await app.platformStore.logoutNativeSession(sessionToken, async () => ({})); assert.equal(revoked.loggedOut, true);
    assert.equal((await request('/collector/v1/sessions/update-access', {}, { authorization: 'Bearer ' + sessionToken })).status, 401);
  });
