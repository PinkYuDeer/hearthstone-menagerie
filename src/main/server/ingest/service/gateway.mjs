import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createDeviceAuth, secureEqual } from "./auth.mjs";
import { createFrameDecoder, IngestHttpError, parseJson, readBody } from "./codec.mjs";
import { issueCompanionUpdateAccess } from "#server/engine/companion-update-access.mjs";
import { validNativeWarbandPayload, nativeTimestamp } from "./native-warband.mjs";

const PREFIX = '/ingest/v2';
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const loopback = address => address === '127.0.0.1' || address === '::1' || address?.startsWith('::ffff:127.');
const kinds = new Set(('session_context role_changed perspective_changed game_state identity_observed player_registered '
  + 'player_name_observed player_names_restored game_started game_ended round_changed coverage_gap session_interrupted '
  + 'spectator_ended player_snapshot player_changed player_outcome combat_pairing combat_result public_combat_history '
  + 'public_combat_memory native_warband_summary coin_cap_snapshot board_snapshot combat_start_protection recruitment_snapshot tavern_upgraded player_activity '
  + 'tavern_upgrade_affordability selection_snapshot selection_picked game_build_observed combat_started recruitment_counters '
  + 'combat_trace shop_snapshot shop_action recruitment_trace dark_gift_opportunity economy_snapshot economy_changed').split(' '));
const controlKinds = new Set(['session_context', 'role_changed', 'perspective_changed', 'game_state']);
function validTree(value, depth = 0) {
  if (depth > 32) return false;
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 262144;
  if (Array.isArray(value)) return value.length <= 4096 && value.every(x => validTree(x, depth + 1));
  return typeof value === 'object' && Object.keys(value).length <= 256
    && Object.entries(value).every(([k, v]) => !['__proto__', 'constructor', 'prototype'].includes(k) && validTree(v, depth + 1));
}
function validateFrame(frame, captureId, maximum) {
  if (!frame || frame.schema !== 2 || frame.captureId !== captureId || !Array.isArray(frame.events)
      || Object.hasOwn(frame, 'stateEncoding') || Object.hasOwn(frame, 'stateBaselines')
      || frame.events.length < 1 || frame.events.length > maximum || !validTree(frame)) throw new IngestHttpError(422, 'invalid_frame');
  if (!Number.isSafeInteger(frame.firstSeq) || frame.firstSeq < 1 || frame.lastSeq !== frame.firstSeq + frame.events.length - 1) throw new IngestHttpError(422, 'invalid_sequence');
  for (const [i, event] of frame.events.entries()) {
    if (event.seq !== frame.firstSeq + i || !kinds.has(event.kind)
        || !['public', 'owner_private'].includes(event.visibility)
        || !['unknown', 'hero_select', 'recruit', 'combat', 'complete'].includes(event.phase)
        || !(event.gameRound === null || Number.isInteger(event.gameRound) && event.gameRound >= 1 && event.gameRound <= 100)
        || !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)
        || !event.evidence || typeof event.evidence !== 'object' || event.evidence.eventId !== `${captureId}:${event.seq}`
        || (event.visibility === 'owner_private' && event.evidence.ownerPlayerId == null)) throw new IngestHttpError(422, 'invalid_event');
    if (event.kind === 'native_warband_summary' && (event.visibility !== 'public'
        || event.evidence.ownerPlayerId != null || !nativeTimestamp(event.observedAt) || !validNativeWarbandPayload(event.payload)))
      throw new IngestHttpError(422, 'invalid_native_warband_summary');
  }
}
function respond(response, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.length, 'cache-control': 'no-store' });
  response.end(bytes);
}
export function createIngestGateway({ store, config, resolveCapture, roomStatus, onContext, onFrameAccepted, onCaptureSeen,
  now = Date.now, scheduleBatch = callback => setTimeout(callback, 25) }) {
  if (!store || !config || typeof resolveCapture !== 'function') throw new Error('Ingest gateway requires store, config and website resolver');
  const auth = createDeviceAuth({ store, config, now });
  const decoder = createFrameDecoder(config), locks = new Map();
  const resolutions = new Map(), resolveCacheMs = config.resolveCacheMs ?? 0;
  let scheduled = null, pending = [];
  function append(captureId, frame) {
    return new Promise((accept, reject) => {
      pending.push({ captureId, frame, receivedAt: now(), accept, reject });
      scheduled ??= scheduleBatch(() => {
        scheduled = null; const batch = pending; pending = [];
        try {
          const results = store.appendFramesBatch(batch.map(({ captureId, frame, receivedAt }) => ({ captureId, frame, receivedAt })));
          for (const [index, item] of batch.entries()) {
            if (results[index].error) item.reject(results[index].error); else item.accept(results[index].result);
          }
        } catch (error) { for (const item of batch) item.reject(error); }
      });
    });
  }
  async function locked(id, operation) {
    const prior = locks.get(id) || Promise.resolve();
    const current = prior.catch(() => {}).then(operation); locks.set(id, current);
    try { return await current; } finally { if (locks.get(id) === current) locks.delete(id); }
  }
  // Only the per-frame upload path uses the short cache; status, capture
  // creation and archive requests always ask the website.
  async function resolve(identity, capture = null, { cached: useCache = false, ...reports } = {}) {
    const cacheKey = useCache && resolveCacheMs > 0 && capture?.captureId ? `${identity.deviceId}|${identity.accountId}|${capture.captureId}` : null;
    const cached = cacheKey && resolutions.get(cacheKey);
    if (cached && cached.expiresAt > now()) return cached.value;
    const value = await resolveUncached(identity, capture, reports);
    if (capture?.captureId && value.webState.uploadRequired === false) resolutions.delete(`${identity.deviceId}|${identity.accountId}|${capture.captureId}`);
    // Only an active membership is reused; idle or failed lookups always
    // re-ask the website so leaving a room or an outage fails closed.
    if (cacheKey && value.webState.state === 'in_room' && value.webState.uploadRequired !== false) {
      if (resolutions.size >= 65536) resolutions.clear();
      resolutions.set(cacheKey, { value, expiresAt: now() + resolveCacheMs });
    }
    return value;
  }
  async function resolveUncached(identity, capture = null, reports = {}) {
    // The website validates the companion's party, choices and matchmaking reports;
    // the gateway only relays fields present in the heartbeat.
    const result = await resolveCapture({ deviceAccount: identity.accountId, deviceId: identity.deviceId,
      captureId: capture?.captureId ?? null, context: capture?.sourceContext ?? capture?.context ?? null,
      ...reports });
    if (!result || !result.webState || !['unpaired', 'paired_idle', 'ambiguous_room', 'in_room'].includes(result.webState.state)) throw new IngestHttpError(503, 'website_state_unavailable');
    // The website is authoritative for membership, but the ingest store keeps
    // the latest room projection locally so room_events can be consumed after
    // a restart without asking the client to resend its binding.
    // A device-only status probe has no source binding yet. Persisting its
    // empty binding at a website revision would reject the first real capture
    // at that same revision as a conflicting room context.
    if (capture?.captureId && result.context?.roomId && Number.isSafeInteger(result.context.revision)) {
      const current = store.putResolvedRoomContext(result.context.roomId, result.context, {
        captureId: capture.captureId, accountId: identity.accountId,
      });
      if (result.context.revision >= current.revision) store.putRoomWebState?.(result.context.roomId, result.webState);
      if (capture?.captureId) store.bindCaptureContext?.(capture.captureId, result.context, result.classification || 'unknown');
      await onContext?.(result.context.roomId, current);
    }
    const archive = result.context?.roomId ? store.getRoomArchive(result.context.roomId) : { enabled: false, updatedAt: null };
    return { ...result, webState: result.webState, classification: result.classification || 'unknown', archive };
  }
  function captureFor(identity, captureId) {
    const capture = store.getCapture(captureId);
    if (!capture || capture.accountId !== identity.accountId || capture.deviceId !== identity.deviceId) throw new IngestHttpError(404, 'capture_not_found');
    return capture;
  }
  function optionalCapture(id) {
    try { return store.getCapture(id); } catch (error) { if (error.status === 404) return null; throw error; }
  }
  function seen(captureId) {
    if (onCaptureSeen) return onCaptureSeen(captureId, now());
    const capture = store.getCapture(captureId);
    return store.updateCaptureStatus(captureId, { lastSeenAt: Math.max(capture.status?.lastSeenAt ?? 0, now()) });
  }
  const server = createServer(async (request, response) => {
    let resetCapture = null;
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      const method = request.method;
      if (path.startsWith('/internal/')) {
        if (!loopback(request.socket.remoteAddress) || !secureEqual(request.headers.authorization, `Bearer ${config.internalToken}`)) throw new IngestHttpError(403, 'internal_forbidden');
        if (method === 'POST' && path === '/internal/v2/pairings/confirm') return respond(response, 200, auth.confirm(parseJson(await readBody(request, 16384))));
        const pairingStatus = path.match(/^\/internal\/v2\/pairings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/status$/);
        if (method === 'POST' && pairingStatus) return respond(response, 200,
          auth.pairingConnection(pairingStatus[1], parseJson(await readBody(request, 4096))));
        const match = path.match(/^\/internal\/v2\/rooms\/([A-Za-z0-9_-]+)\/(context|status)$/);
        if (match && method === 'PUT' && match[2] === 'context') {
          const context = parseJson(await readBody(request, config.maxBodyBytes));
          if (!validTree(context)) throw new IngestHttpError(422, 'invalid_context');
          const result = store.putRoomContext(match[1], context);
          resolutions.clear();
          await onContext?.(match[1], context); return respond(response, 200, result);
        }
        if (match && method === 'GET' && match[2] === 'status') return respond(response, 200, roomStatus ? await roomStatus(match[1]) : store.getRoomStatus(match[1]));
        const archive = path.match(/^\/internal\/v2\/rooms\/([A-Za-z0-9_-]+)\/archive$/);
        if (archive && method === 'POST') {
          const body = parseJson(await readBody(request, 16384));
          resolutions.clear();
          return respond(response, 200, store.setRoomArchive(archive[1], body.enabled === true));
        }
        if (path === '/internal/v2/events' && method === 'GET') {
          const cursor = Number(url.searchParams.get('cursor') || 0), limit = Number(url.searchParams.get('limit') || 1000);
          if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new IngestHttpError(422, 'invalid_cursor');
          return respond(response, 200, store.readRoomEvents({ cursor, limit }));
        }
        const ruleSnapshot = path.match(/^\/internal\/v2\/rule-snapshots\/(rules-[a-f0-9]{64})$/);
        if (ruleSnapshot && method === 'GET') return respond(response, 200, store.getRuleSnapshot(ruleSnapshot[1]));
        const ruleManifest = path.match(/^\/internal\/v2\/rule-snapshots\/(rules-[a-f0-9]{64})\/manifest$/);
        if (ruleManifest && method === 'GET') return respond(response, 200, store.getRuleSnapshotManifest(ruleManifest[1]));
        const ruleChunk = path.match(/^\/internal\/v2\/rule-snapshot-chunks\/([a-f0-9]{64})$/);
        if (ruleChunk && method === 'GET') return respond(response, 200, store.getRuleSnapshotChunk(ruleChunk[1]));
        throw new IngestHttpError(404, 'not_found');
      }
      if (method === 'GET' && path === `${PREFIX}/health`) return respond(response, 200, { ready: true });
      if (method === 'POST' && path === `${PREFIX}/pairings`) { await readBody(request, 16384); return respond(response, 201, auth.pairing()); }
      if (method === 'POST' && path === `${PREFIX}/sessions`) return respond(response, 201, auth.login(parseJson(await readBody(request, 16384))));
      if (!path.startsWith(`${PREFIX}/`)) throw new IngestHttpError(404, 'not_found');
      const identity = auth.session(request);
      if (method === 'POST' && path === `${PREFIX}/update-access`) {
        // In-app companion updates: a short-lived, download-only capability for
        // signed update blobs. The website verifies it with the shared secret.
        await readBody(request, 16384);
        return respond(response, 200, issueCompanionUpdateAccess({ secret: config.internalToken, accountId: identity.accountId, now: now() }));
      }
      if (method === 'POST' && path === `${PREFIX}/captures`) {
        const body = parseJson(await readBody(request, config.maxBodyBytes));
        const captureId = body.captureId || randomUUID();
        if (!identifier(captureId) || !body.context || !validTree(body.context) || !identifier(body.gameUuid)) throw new IngestHttpError(422, 'invalid_capture');
        const prior = optionalCapture(captureId);
        if (prior) {
          const capture = captureFor(identity, captureId);
          if (capture.gameUuid !== body.gameUuid) throw new IngestHttpError(409, 'capture_identity_conflict');
          return await locked(captureId, async () => {
            decoder.reset(captureId);
            await seen(captureId);
            return respond(response, 200, { captureId, ack: store.getCapture(captureId).ack,
              ...await resolve(identity, capture), codecs: ['br-stream-v1', 'br', 'gzip', 'json'] });
          });
        }
        const resolution = await resolve(identity, { captureId, deviceId: identity.deviceId,
          sourceContext: body.context });
        const capture = store.createCapture({ captureId, sessionId: identity.sessionId, deviceId: identity.deviceId,
          accountId: identity.accountId, gameUuid: body.gameUuid, context: resolution.context ?? body.context,
          sourceContext: body.context, classification: resolution.classification });
        await seen(captureId);
        return respond(response, 201, { captureId, ack: capture.ack, ...resolution, codecs: ['br-stream-v1', 'br', 'gzip', 'json'] });
      }
      if (method === 'POST' && path === `${PREFIX}/status`) {
        // Up to 16 relayed choices carry complete card snapshots, which in a
        // late game exceed 64 KiB; a rejected status also stalled uploads.
        const body = parseJson(await readBody(request, config.maxBodyBytes));
        if (!validTree(body)) throw new IngestHttpError(422, 'invalid_status');
        const capture = body.captureId ? captureFor(identity, body.captureId) : null;
        if (capture) {
          await seen(capture.captureId);
          if (Object.hasOwn(body, 'gameState')) store.updateCaptureStatus(capture.captureId, { gameState: body.gameState });
        }
        return respond(response, 200, { ...(capture ? { ack: capture.ack } : {}),
          ...await resolve(identity, capture, Object.fromEntries(['party', 'selections', 'matchmaking']
            .filter(name => Object.hasOwn(body, name)).map(name => [name, body[name]]))) });
      }
      const archiveCreate = path.match(/^\/ingest\/v2\/archives$/);
      if (method === 'POST' && archiveCreate) {
        const body = parseJson(await readBody(request, 65536));
        if (!body || !identifier(body.roomId) || !identifier(body.sourceId) || !identifier(body.archiveId)
          || !Number.isSafeInteger(body.roomRound) || !body.manifest) throw new IngestHttpError(422, 'invalid_archive_manifest');
        const status = await resolve(identity, null);
        if (status.webState.state !== 'in_room') throw new IngestHttpError(409, 'not_in_active_room');
        const result = store.createArchive({ ...body, manifest: body.manifest,
          rawBytes: body.rawBytes ?? body.manifest.rawBytes, compressedBytes: body.compressedBytes ?? body.manifest.compressedBytes });
        return respond(response, 201, result);
      }
      const archiveChunk = path.match(/^\/ingest\/v2\/archives\/([A-Za-z0-9_-]+)\/chunks$/);
      if (method === 'PUT' && archiveChunk) {
        const archive = store.getArchive(archiveChunk[1]);
        if (archive.manifest.deviceAccount && archive.manifest.deviceAccount !== identity.accountId) throw new IngestHttpError(403, 'archive_forbidden');
        const offset = Number(url.searchParams.get('offset'));
        const body = await readBody(request, 262144);
        const result = store.appendArchiveChunk(archiveChunk[1], { offset, bytes: body, sha256: request.headers['x-archive-sha256'] });
        return respond(response, 200, result);
      }
      const archiveComplete = path.match(/^\/ingest\/v2\/archives\/([A-Za-z0-9_-]+)\/complete$/);
      if (method === 'POST' && archiveComplete) {
        const archive = store.getArchive(archiveComplete[1]);
        if (archive.manifest.deviceAccount && archive.manifest.deviceAccount !== identity.accountId) throw new IngestHttpError(403, 'archive_forbidden');
        const body = parseJson(await readBody(request, 16384));
        return respond(response, 200, store.completeArchive(archiveComplete[1], body || {}));
      }
      const upload = path.match(/^\/ingest\/v2\/captures\/([A-Za-z0-9_-]+)\/frames$/);
      if (method === 'POST' && upload) {
        const captureId = upload[1]; captureFor(identity, captureId);
        const body = await readBody(request, config.maxBodyBytes);
        resetCapture = captureId;
        const result = await locked(captureId, async () => {
          try {
            const capture = captureFor(identity, captureId), resolution = await resolve(identity, capture, { cached: true });
            const frame = await decoder.decode(captureId, body, request.headers);
            validateFrame(frame, captureId, config.maxEvents);
            if (resolution.webState.state !== 'in_room' && frame.events.some(event => !controlKinds.has(event.kind))) throw new IngestHttpError(409, 'not_in_active_room');
            // The stop flag controls new capture work. An already authorized
            // queue may still contain a late correction to this same blast;
            // accept it so the sealed evidence can reopen the required window.
            if (resolution.webState.uploadRequired === false && resolution.webState.uploadReason !== 'pufferfish_finished')
              throw new IngestHttpError(409, 'upload_not_required');
            const committed = await append(captureId, frame);
            if (committed.gap) decoder.reset(captureId);
            if (!committed.gap) await onFrameAccepted?.(captureId);
            return { ...committed, ...(committed.gap ? { resetRequired: true } : {}), ...resolution };
          } catch (error) { decoder.reset(captureId); throw error; }
        });
        return respond(response, 200, result);
      }
      throw new IngestHttpError(404, 'not_found');
    } catch (error) {
      if (!response.headersSent) respond(response, error.status || 500, { error: error.status ? error.code || 'request_rejected' : 'internal_error', resetRequired: resetCapture != null });
      else response.destroy();
    }
  });
  server.on('close', () => decoder.close());
  return server;
}
