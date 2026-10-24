import '../../lib/server-timezone.mjs';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { PlatformStore } from './store.ts';
import { COMPACT_EVENT_WIRE_VERSION, decodeCompactEvents } from './compact-events.ts';
import { PROFILE, PROFILE_DIGEST, fail, equalSecret, sha, text, object, validateFrame, validateObservation, validateObservationBatch } from './contracts.ts';
import { createOracleNativeContext, readOracleNativeContext } from '../../lib/oracle-gate.mjs';
import { issueCompanionUpdateAccess } from '../../lib/companion-update-access.mjs';
import { readNativeWebAuthorizationContext, readNativeWebAuthorizationSource } from '../../lib/native-web-authorization-context.mjs';
import { validMatchmaking } from '../../lib/formal-matchmaking.mjs';

const unzip = promisify(gunzip);
const PRIVACY_VERSION = '2026-10-16';
export async function createPlatformApp(options: any = {}) {
  const internalToken = options.internalToken ?? process.env.PLATFORM_INTERNAL_TOKEN;
  const pairingSecret = options.pairingSecret ?? process.env.PLATFORM_PAIRING_SECRET;
  if (typeof internalToken !== 'string' || Buffer.byteLength(internalToken) < 32) throw new Error('PLATFORM_INTERNAL_TOKEN must contain at least 32 bytes');
  if (typeof pairingSecret !== 'string' || Buffer.byteLength(pairingSecret) < 32) throw new Error('PLATFORM_PAIRING_SECRET must contain at least 32 bytes');
  const role = options.role ?? process.env.PLATFORM_ROLE ?? 'all';
  if (!['api', 'ingest', 'all'].includes(role)) throw new Error('Invalid PLATFORM_ROLE');
  const store = options.store ?? await new PlatformStore({ connectionString: options.connectionString ?? process.env.DATABASE_URL, secret: pairingSecret, limits: options.limits,
    parserBuildDigest: options.parserBuildDigest ?? process.env.PLATFORM_PARSER_BUILD_DIGEST, cardDataDigest: options.cardDataDigest ?? process.env.PLATFORM_CARD_DATA_DIGEST,
    parserContinuationContract: options.parserContinuationContract }).init();
  const logger = options.logger ? { ...(typeof options.logger === 'object' ? options.logger : {}), redact: { paths: [
    'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-platform-internal-token"]', 'req.headers["x-platform-cookie"]',
    'req.headers["x-platform-authorization"]', 'req.body.password', 'body.password', 'password',
    'req.headers["x-platform-native-context"]',
    'req.headers["x-platform-authorization-context"]', 'req.body.pollToken', 'body.pollToken', 'pollToken',
    'req.headers["x-platform-authorization-source"]',
    'req.body.resumeDeviceToken', 'body.resumeDeviceToken', 'resumeDeviceToken', 'sessionToken', 'deviceToken', 'accountProof', 'token',
  ], remove: true } } : false;
  const app = Fastify({ logger, trustProxy: false, bodyLimit: 2 * 1048576, requestTimeout: 30000, connectionTimeout: 30000 });
  app.decorate('platformStore', store);
  const authorizationCleanup = typeof store.cleanupNativeAuthorizations === 'function' ? setInterval(() => {
    store.cleanupNativeAuthorizations().catch((error: any) => app.log.error({ err: error }, 'native authorization cleanup failed'));
  }, 60000) : undefined;
  authorizationCleanup?.unref();
  app.addHook('onClose', async () => { if (authorizationCleanup) clearInterval(authorizationCleanup); if (!options.store) await store.close(); });
  await app.register(multipart, { limits: { fileSize: store.limits.maxCompressedFrameBytes, fieldSize: 16384, fields: 1, files: 1, parts: 2 }, throwFileSizeLimit: true });
  app.setErrorHandler((error: any, request, reply) => {
    const status = error.statusCode ?? error.status ?? (String(error.code).startsWith('FST_') ? 400 : 503);
    const oracle = String(error.code).startsWith('ORACLE_');
    if (status >= 500 && !oracle) request.log.error({ err: error }, 'platform request failed');
    const authorityUnavailable = status >= 500 && error.code === 'account_authority_unavailable';
    if (oracle && error.retryAfter) reply.header('Retry-After', String(error.retryAfter));
    reply.code(status).send({ status: status >= 500 || status === 429 ? 'retryable' : 'error', code: oracle ? error.code : authorityUnavailable ? 'account_authority_unavailable' : status >= 500 ? 'platform_temporarily_unavailable' : error.code ?? 'invalid_request', error: oracle ? error.message : authorityUnavailable ? '网站账号服务未连接，请启动网站或稍后重试' : status >= 500 ? '平台暂时不可用，请保留本地数据并重试' : error.message, ...(oracle && error.oracle ? { oracle: error.oracle } : {}), ...(oracle && error.retryAfter ? { retryAfter: error.retryAfter } : {}), serverRecoveryEpoch: store.epoch, ...(Number.isInteger(error.observationIndex) ? { observationIndex: error.observationIndex } : {}) });
  });
  const attempts = new Map<string, { count: number, until: number }>();
  const loginAttempts = new Map<string, { count: number, until: number }>();
  let activeLogins = 0;
  function limitLogin(key: string, limit: number) {
    const now = Date.now(); for (const [saved, entry] of loginAttempts) if (entry.until <= now) loginAttempts.delete(saved);
    const entry = loginAttempts.get(key) ?? { count: 0, until: now + 60000 };
    if (++entry.count > limit || loginAttempts.size > 10000) fail(429, 'native_login_rate_limit');
    loginAttempts.set(key, entry);
  }
  let active = 0;
  app.addHook('onRequest', async (request: any, reply) => {
    request.platformReceivedAt = new Date().toISOString();
    request.platformSlot = false;
    if (active >= (options.maxConcurrentRequests ?? 64)) fail(429, 'request_concurrency_limit');
    active++; request.platformSlot = true;
    const isPair = request.url.startsWith('/collector/v1/pairings');
    if (isPair) {
      const now = Date.now(); for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
      const key = request.ip, entry = attempts.get(key) ?? { count: 0, until: now + 60000 };
      if (++entry.count > 120 || attempts.size > 10000) fail(429, 'pairing_rate_limit'); attempts.set(key, entry);
    }
    reply.header('cache-control', 'no-store');
  });
  app.addHook('onResponse', async (request: any) => { if (request.platformSlot) active--; });
  const legacyOrigin = options.legacyOrigin ?? process.env.PLATFORM_LEGACY_ORIGIN ?? 'http://127.0.0.1:4173';
  async function bridge(action: string, body: any, headers: any = {}) {
    if (options.bridge) return options.bridge(action, body, headers);
    let response;
    try { response = await fetch(new URL('/internal/platform/v1/' + action, legacyOrigin), { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': internalToken, ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) }); }
    catch { fail(503, 'legacy_authority_unavailable'); }
    const result = await response!.json();
    if (!response!.ok) {
      if (typeof result.code === 'string' && result.code.startsWith('ORACLE_')) throw Object.assign(new Error(result.error || '请在网页登录验证后通过采集器配对连接'), { statusCode: response!.status, code: result.code, ...(result.oracle ? { oracle: result.oracle } : {}), ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}) });
      fail(response!.status, result.code ?? result.error ?? 'legacy_authority_rejected');
    }
    return result;
  }
  async function webPrincipal(request: any, roomId?: string, authorityAction = 'principal') {
    if (request.headers['sec-fetch-site'] === 'cross-site') fail(403, 'same_origin_required');
    if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) fail(403, 'same_origin_required');
    const principal = await bridge(authorityAction, roomId ? { roomId } : {}, { 'x-platform-cookie': request.headers.cookie ?? '', 'x-platform-authorization': request.headers.authorization ?? '' });
    return principal;
  }
  function nativeAuthorizationIp(request: any, body: any) {
    const forwarded = request.headers['x-platform-authorization-source'];
    if (forwarded === undefined) return request.ip;
    const source = readNativeWebAuthorizationSource(forwarded, { secret: internalToken, body,
      method: request.method, path: request.url.split('?')[0] });
    if (!source) fail(400, 'native_authorization_source_invalid');
    return source.clientIp;
  }
  function scopedCompanionContext(principal: any, validation: any) {
    const context = validation.companionContext;
    return context && typeof context === 'object' && !Array.isArray(context)
      && context.accountId === principal.accountId && context.roomId === principal.roomId && context.playerId === principal.playerId
      ? context : undefined;
  }
  async function principal(request: any, roomId?: string) {
    const auth = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (auth?.startsWith('zdev_')) {
      const p = await store.device(auth); if (roomId && p.roomId !== roomId) fail(403, 'room_scope_forbidden');
      const validation = await bridge('validate', p); return { ...p, legacyTasks: validation.tasks ?? [], matchSummary: validation.matchSummary, capturePlan: validation.capturePlan, companionContext: scopedCompanionContext(p, validation) };
    }
    const p = await webPrincipal(request, roomId);
    if (!p.roomId) fail(409, 'choose_room_required');
    const validation = await bridge('validate', p); return { ...p, legacyTasks: validation.tasks ?? [], matchSummary: validation.matchSummary, capturePlan: validation.capturePlan, companionContext: scopedCompanionContext(p, validation) };
  }
  async function capturePrincipal(request: any) {
    const auth = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (!auth?.startsWith('zdev_')) fail(401, 'device_token_required');
    const p = await principal(request);
    if (p.captureId !== request.params.captureId) fail(403, 'capture_scope_forbidden');
    const epoch = request.headers['x-server-recovery-epoch']; if (epoch && epoch !== store.epoch) fail(409, 'server_recovery_required');
    return p;
  }
  function internal(request: any) {
    if (!equalSecret(request.headers.authorization ?? '', 'Bearer ' + internalToken)) fail(401, 'internal_authorization_required');
  }
  app.get('/healthz', async () => { await store.pool.query('SELECT 1');
    const parser = store.parserHealth ? await store.parserHealth() : undefined;
    return { status: parser?.incompatibleRuns ? 'degraded' : 'ok', version: '0.1.0', role, database: 'postgresql', serverRecoveryEpoch: store.epoch,
      ...(parser ? { parser } : {}) }; });
  if (options.webOrigin) app.get('/live-test.html', async (_request, reply) => reply.redirect(new URL('/live-test.html', options.webOrigin).href));
  if (role !== 'api') {
    app.post('/collector/v1/authorizations', { bodyLimit: 4096 }, async (request: any, reply) => {
      const body = object(request.body);
      await store.limitNativeAuthorization('create', nativeAuthorizationIp(request, body));
      if (Object.keys(body).some(key => !['deviceName', 'clientVersion', 'privacyVersion', 'name', 'resumeDeviceToken'].includes(key))) fail(400, 'native_authorization_field_not_allowed');
      if (body.privacyVersion !== PRIVACY_VERSION) fail(400, 'privacy_consent_required');
      const bearer = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (request.headers.authorization && !bearer?.startsWith('zsession_')) fail(400, 'native_authorization_bearer_invalid');
      const authorization = await store.newNativeAuthorization(text(body.deviceName, 'deviceName', 100), text(body.clientVersion, 'clientVersion', 80), PRIVACY_VERSION,
        body.name === undefined ? undefined : text(body.name, 'name', 100), bearer,
        body.resumeDeviceToken === undefined ? undefined : text(body.resumeDeviceToken, 'resumeDeviceToken', 100));
      const publicOrigin = options.publicOrigin ?? process.env.PLATFORM_PUBLIC_ORIGIN ?? legacyOrigin;
      reply.code(201);
      return { ...authorization, verificationUri: new URL('/companion-authorize.html?code=' + encodeURIComponent(authorization.userCode), publicOrigin).href };
    });
    app.post('/collector/v1/authorizations/:id/token', { bodyLimit: 1024 }, async (request: any, reply) => {
      const body = object(request.body);
      await store.limitNativeAuthorization('poll', nativeAuthorizationIp(request, body));
      if (Object.keys(body).some(key => key !== 'pollToken')) fail(400, 'native_authorization_field_not_allowed');
      const result = await store.pollNativeAuthorization(text(request.params.id, 'authorizationId', 100), text(body.pollToken, 'pollToken', 100));
      if (result.status === 'pending') reply.code(202);
      return result;
    });
    app.post('/collector/v1/sessions/login', { bodyLimit: 16384 }, async (request: any) => {
      const body = object(request.body);
      if (Object.keys(body).some(key => !['name', 'password', 'deviceName', 'clientVersion', 'privacyVersion', 'resumeDeviceToken'].includes(key))) fail(400, 'native_login_field_not_allowed');
      if (body.privacyVersion !== PRIVACY_VERSION) fail(400, 'privacy_consent_required');
      const name = text(body.name, 'name', 100), deviceName = text(body.deviceName, 'deviceName', 100), clientVersion = body.clientVersion === undefined ? 'native/1' : text(body.clientVersion, 'clientVersion', 80);
      if (typeof body.password !== 'string' || !body.password.length || body.password.length > 1024) fail(400, 'invalid_password');
      const credentials = { name, password: body.password };
      const forwarded = request.headers['x-platform-native-context'];
      const client = forwarded === undefined ? null : readOracleNativeContext(forwarded, { credentials, audience: 'proxy', secret: internalToken });
      if (forwarded !== undefined && !client) fail(400, 'native_login_context_invalid');
      // Fastify has trustProxy disabled: direct callers use the socket IP.
      // Only the website proxy's credential-bound signed context overrides it.
      const clientIp = client?.ip ?? request.ip;
      limitLogin('ip:' + sha(clientIp), options.nativeLoginIpLimit ?? 20);
      const suppliedBearer = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      const previousToken = suppliedBearer?.startsWith('zsession_') ? suppliedBearer : undefined;
      const resumeDeviceToken = body.resumeDeviceToken === undefined ? undefined : text(body.resumeDeviceToken, 'resumeDeviceToken', 100);
      if (previousToken !== undefined && resumeDeviceToken !== undefined) fail(400, 'native_resume_credential_conflict');
      limitLogin('account:' + sha(name.trim().normalize('NFC').toLowerCase()), options.nativeLoginAccountLimit ?? 10);
      if (activeLogins >= (options.nativeLoginConcurrency ?? 4)) fail(429, 'native_login_concurrency_limit');
      activeLogins++;
      try {
        const context = createOracleNativeContext({ ip: clientIp, ...(client ? { userAgentHash: client.userAgentHash } : { userAgent: request.headers['user-agent'] ?? '' }), credentials, audience: 'authority' }, internalToken);
        const identity = await bridge('native-login', credentials, { 'x-platform-native-context': context });
        return await store.newNativeSession(identity, deviceName, clientVersion, PRIVACY_VERSION, previousToken, resumeDeviceToken);
      } finally { activeLogins--; }
    });
    app.post('/collector/v1/sessions/update-access', { bodyLimit: 1024 }, async (request: any) => {
      if (Object.keys(object(request.body)).length) fail(400, 'native_update_access_field_not_allowed');
      const auth = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (!auth?.startsWith('zsession_')) fail(401, 'native_session_required');
      const identity = await store.nativeSessionIdentity(auth);
      const validation = await bridge('native-update-access', identity);
      if (validation.valid !== true || validation.accountId !== identity.accountId) fail(403, 'account_authorization_revoked');
      return issueCompanionUpdateAccess({ secret: internalToken, accountId: identity.accountId });
    });
    app.post('/collector/v1/sessions/handshake', { bodyLimit: 8192 }, async (request: any) => {
      const body = object(request.body);
      if (Object.keys(body).some(key => !['accountId', 'gameSessionId', 'gameActive', 'gameStartedAt', 'restoredGameSnapshot', 'joinedInProgress', 'previousGameSessionId', 'gameUuid', 'gameConnectionKey', 'simulation', 'captureId', 'matchmaking'].includes(key))) fail(400, 'native_handshake_field_not_allowed');
      if (body.gameConnectionKey !== undefined && (typeof body.gameConnectionKey !== 'string'
          || !/^[0-9a-f]{64}$/.test(body.gameConnectionKey) || body.gameSessionId === undefined || body.simulation !== undefined)) fail(400, 'invalid_game_connection_key');
      const auth = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (!auth?.startsWith('zsession_')) fail(401, 'native_session_required');
      if (body.matchmaking !== undefined && (!validMatchmaking(body.matchmaking) || body.simulation !== undefined)) fail(400, 'invalid_matchmaking');
      if (body.restoredGameSnapshot !== undefined && typeof body.restoredGameSnapshot !== 'boolean') fail(400, 'invalid_restoredGameSnapshot');
      if (body.joinedInProgress !== undefined && typeof body.joinedInProgress !== 'boolean') fail(400, 'invalid_joinedInProgress');
      if (body.joinedInProgress === true && body.gameSessionId === undefined) fail(400, 'joined_game_session_required');
      if (body.joinedInProgress === true && body.simulation !== undefined) fail(400, 'joined_game_simulation_conflict');
      if (body.gameActive !== undefined && typeof body.gameActive !== 'boolean') fail(400, 'invalid_gameActive');
      if (body.gameActive === true && body.gameSessionId === undefined) fail(400, 'active_game_session_required');
      if (body.gameStartedAt !== undefined && (typeof body.gameStartedAt !== 'string' || body.gameStartedAt.length > 64
          || !Number.isFinite(Date.parse(body.gameStartedAt)) || body.gameSessionId === undefined)) fail(400, 'invalid_gameStartedAt');
      let simulation;
      if (body.simulation !== undefined) {
        const value = object(body.simulation);
        if (Object.keys(value).some(key => !['runId', 'setupOnly'].includes(key)) || typeof value.runId !== 'string'
            || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.runId)) fail(400, 'invalid_simulation');
        if (value.setupOnly !== undefined && value.setupOnly !== true) fail(400, 'invalid_simulation');
        if (value.setupOnly === true && options.workspaceOnly !== true) fail(403, 'simulation_workspace_only');
        if (value.setupOnly === true && (body.gameSessionId !== undefined || body.previousGameSessionId !== undefined || body.restoredGameSnapshot === true || body.gameActive === true)) fail(400, 'simulation_setup_game_conflict');
        if (body.gameSessionId === undefined && value.setupOnly !== true) fail(400, 'simulation_game_session_required');
        simulation = { runId: value.runId.toLowerCase(), ...(value.setupOnly === true ? { setupOnly: true } : {}) };
      }
      const gameContext = { ...(body.restoredGameSnapshot !== undefined ? { restoredGameSnapshot: body.restoredGameSnapshot } : {}),
        ...(body.gameConnectionKey !== undefined ? { gameConnectionKey: body.gameConnectionKey } : {}),
        ...(body.matchmaking !== undefined ? { matchmaking: body.matchmaking } : {}),
        ...(body.captureId !== undefined ? { captureId: text(body.captureId, 'captureId', 240) } : {}),
        ...(body.gameStartedAt !== undefined ? { gameStartedAt: text(body.gameStartedAt, 'gameStartedAt', 64) } : {}),
        ...(body.joinedInProgress !== undefined ? { joinedInProgress: body.joinedInProgress } : {}),
        ...(body.gameActive !== undefined ? { gameActive: body.gameActive } : {}),
        ...(body.previousGameSessionId !== undefined ? { previousGameSessionId: text(body.previousGameSessionId, 'previousGameSessionId', 240) } : {}),
        ...(body.gameUuid !== undefined ? { gameUuid: text(body.gameUuid, 'gameUuid', 240) } : {}),
        ...(simulation ? { simulation } : {}) };
      const result = await store.nativeHandshake(auth, text(body.accountId, 'accountId'), body.gameSessionId === undefined ? undefined : text(body.gameSessionId, 'gameSessionId', 240), bridge, gameContext);
      return { ...result, eventWireVersion: COMPACT_EVENT_WIRE_VERSION };
    });
    app.post('/collector/v1/sessions/logout', { bodyLimit: 1024 }, async (request: any) => {
      if (Object.keys(object(request.body)).length) fail(400, 'native_logout_field_not_allowed');
      const auth = /^Bearer\s+(\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      if (!auth?.startsWith('zsession_')) fail(401, 'native_session_required');
      return store.logoutNativeSession(auth, (identity: any) => bridge('native-logout', identity));
    });
    app.post('/collector/v1/pairings', async (request: any, reply) => {
      const body = object(request.body); const pairing = await store.newPairing(text(body.deviceName, 'deviceName', 100), text(body.clientVersion, 'clientVersion', 80));
      const publicOrigin = options.publicOrigin ?? process.env.PLATFORM_PUBLIC_ORIGIN ?? legacyOrigin;
      reply.code(201); return { ...pairing, verificationUri: new URL((options.pairingVerificationPath ?? '/collector-pairing.html') + '?code=' + encodeURIComponent(pairing.userCode), publicOrigin).href };
    });
    app.post('/collector/v1/pairings/:id/token', async (request: any, reply) => {
      const result = await store.poll(text(request.params.id, 'pairingId'), text(object(request.body).pollToken, 'pollToken', 100));
      if (result.status === 'pending') reply.code(202);
      return result.status === 'approved' ? { ...result, profile: { ...PROFILE, digest: PROFILE_DIGEST } } : result;
    });
    app.post('/collector/v1/captures/:captureId/frames', async (request: any, reply) => {
      const p = await capturePrincipal(request);
      if (!request.isMultipart()) fail(415, 'multipart_required');
      let metadata: any, compressed: Buffer | undefined;
      for await (const part of request.parts()) {
        if (part.fieldname === 'metadata' && part.type === 'field' && metadata === undefined) { try { metadata = typeof part.value === 'string' ? JSON.parse(part.value) : object(part.value); } catch { fail(400, 'invalid_metadata_json'); } }
        else if (part.fieldname === 'payload' && part.type === 'file' && compressed === undefined) { if (!['application/gzip', 'application/octet-stream', 'application/x-gzip'].includes(part.mimetype)) fail(415, 'gzip_part_required'); compressed = await part.toBuffer(); }
        else fail(400, 'unexpected_multipart_part');
      }
      if (!metadata || !compressed) fail(400, 'metadata_and_payload_required');
      validateFrame(metadata, request.params.captureId, store.limits);
      if (compressed.length > store.limits.maxCompressedFrameBytes) fail(413, 'compressed_frame_limit');
      let raw;
      try { raw = await unzip(compressed, { maxOutputLength: store.limits.maxRawFrameBytes }); } catch { fail(400, 'gzip_invalid_or_expansion_limit'); }
      if (raw!.length !== metadata.rawByteCount || sha(raw!) !== metadata.rawSha256) fail(400, 'raw_hash_or_length_mismatch');
      const result = await store.acceptFrame(request.params.captureId, p, metadata, compressed); reply.code(result.status === 'accepted' ? 201 : 200); return result;
    });
    app.post('/collector/v1/captures/:captureId/observations', async (request: any, reply) => {
      const p = await capturePrincipal(request), observation = validateObservation(request.body, store.limits);
      const result = await store.acceptObservation(request.params.captureId, p, observation); reply.code(result.status === 'accepted' ? 201 : 200); return result;
    });
    app.post('/collector/v1/captures/:captureId/observations/batch', { bodyLimit: store.limits.maxObservationBatchBytes }, async (request: any, reply) => {
      const p = await capturePrincipal(request), observations = validateObservationBatch(request.body, store.limits);
      const result = await store.acceptObservations(request.params.captureId, p, observations); reply.code(201); return result;
    });
    app.post('/collector/v1/captures/:captureId/events', { bodyLimit: store.limits.maxObservationBatchBytes }, async (request: any, reply) => {
      const p = await capturePrincipal(request), observations = validateObservationBatch(decodeCompactEvents(request.body, store.limits), store.limits);
      const result = await store.acceptObservations(request.params.captureId, p, observations); reply.code(201); return result;
    });
  }
  if (role !== 'ingest') {
    app.get('/internal/v1/dev/rooms/:id', async (request: any) => { internal(request); return store.liveDev(text(request.params.id, 'roomId')); });
    app.get('/api/v1/collector/context', async (request: any) => { const p = await webPrincipal(request); const { accountProof, ...safe } = p; return safe; });
    app.post('/api/v1/collector/authorizations/approve', { bodyLimit: 1024 }, async (request: any) => {
      const body = object(request.body);
      await store.limitNativeAuthorization('approve', nativeAuthorizationIp(request, body));
      if (Object.keys(body).some(key => key !== 'userCode')) fail(400, 'native_authorization_field_not_allowed');
      const context = readNativeWebAuthorizationContext(request.headers['x-platform-authorization-context'], {
        secret: internalToken, body, cookie: request.headers.cookie ?? '', authorization: request.headers.authorization ?? '' });
      if (!context) fail(403, 'native_authorization_context_required');
      const p = await webPrincipal(request, undefined, 'native-web-principal');
      return store.approveNativeAuthorization(text(body.userCode, 'userCode', 30), p);
    });
    app.post('/api/v1/collector/pairings/approve', async (request: any) => { const body = object(request.body); if ('userId' in body || 'accountId' in body || 'playerId' in body) fail(400, 'client_identity_not_allowed'); const p = await webPrincipal(request, text(body.roomId, 'roomId')); return store.approve(text(body.userCode, 'userCode', 30), p); });
    app.post('/api/v1/collector/devices/:id/revoke', async (request: any) => { const p = await webPrincipal(request); return store.revoke(request.params.id, p.accountId); });
    app.get('/api/v1/me/tasks', async (request: any) => {
      const p = await principal(request, request.query.roomId); await store.autoCollectorReady?.(p); await store.syncLegacyTasks(p, p.legacyTasks);
      const snapshot = await store.tasks(p);
      const workspaceWebPath = options.workspaceOnly === true && options.webOrigin && p.matchSummary?.roomId === p.roomId
        ? '/live-test.html?roomId=' + encodeURIComponent(p.roomId) : null;
      const companionContext = p.companionContext && workspaceWebPath ? { ...p.companionContext, webPath: workspaceWebPath,
        ...(Array.isArray(p.companionContext.receivedNotifications) ? { receivedNotifications: p.companionContext.receivedNotifications.map((task: any) => ({ ...task, webPath: workspaceWebPath })) } : {}) } : p.companionContext;
      if (options.workspaceOnly === true && options.webOrigin) snapshot.tasks = snapshot.tasks.map((task: any) => ({ ...task, webPath: workspaceWebPath ?? '/live-test.html',
        fields: task.fields.map((field: any) => field.key === 'confirmed' && field.widget === 'confirmation'
          ? { ...field, label: field.label ?? '准备确认' } : field) }));
      return { ...snapshot, ...(p.matchSummary ? { matchSummary: p.matchSummary } : {}), ...(p.capturePlan ? { capturePlan: p.capturePlan } : {}),
        ...(companionContext ? { companionContext } : {}) };
    });
    app.post('/api/v1/rooms/:id/commands', async (request: any) => { const p = await principal(request, request.params.id); await store.syncLegacyTasks(p, p.legacyTasks); return store.command(request.params.id, p, object(request.body), (body: any) => bridge('command', body), request.platformReceivedAt); });
    app.get('/api/v1/commands/:id', async (request: any) => { const p = await principal(request, request.query.roomId); return store.commandResult(request.params.id, p); });
    app.get('/api/v1/rulesets/current', async (request: any) => { await principal(request, request.query.roomId); return store.ruleset; });
    app.post('/internal/v1/parser/claim', async (request: any, reply) => { internal(request); const result = await store.claim(object(request.body)); if (!result) { reply.code(204); return null; } return result; });
    app.post('/internal/v1/parser/runs/:id/renew', async (request: any) => { internal(request); return store.renew(request.params.id, object(request.body)); });
    app.post('/internal/v1/parser/runs/:id/release', async (request: any) => { internal(request); return store.release(request.params.id, object(request.body)); });
    app.get('/internal/v1/parser/runs/:id/inputs', async (request: any) => { internal(request); return store.inputs(request.params.id, request.headers['x-worker-id'], request.headers['x-fencing-token'], request.query.after ?? '0', Number(request.query.limit ?? 128)); });
    app.post('/internal/v1/parser/runs/:id/commit', { bodyLimit: 8 * 1048576 }, async (request: any) => { internal(request); return store.commit(request.params.id, object(request.body)); });
  }
  await app.ready(); return app;
}
