#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { workPath } from '../maintenance/work-root.mjs';

const DEFAULT_PUBLIC_ORIGIN = 'https://test.pinkyudeer.asia';
const DEFAULT_INGEST_ORIGIN = 'http://127.0.0.1:4182';

function positiveInteger(value, fallback, name, maximum = 10_000) {
  if (value == null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) throw new Error(`${name} must be an integer from 1 to ${maximum}`);
  return parsed;
}

function origin(value, fallback, name) {
  const parsed = new URL(value || fallback);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/')
    throw new Error(`${name} must be an HTTP origin without credentials or a path`);
  return parsed.origin;
}

function parseIdentities(value, count) {
  let identities;
  try { identities = JSON.parse(value || 'null'); } catch { throw new Error('ZOO_C8B_PLAYER_IDENTITIES must be valid JSON'); }
  if (!Array.isArray(identities) || identities.length < count) throw new Error(`ZOO_C8B_PLAYER_IDENTITIES must contain at least ${count} identities`);
  const seenAccounts = new Set(), seenNames = new Set();
  return identities.slice(0, count).map((identity, index) => {
    const accountId = identity?.accountId, name = identity?.name, accountCookie = identity?.accountCookie;
    if (typeof accountId !== 'string' || !accountId || accountId.length > 128 || typeof name !== 'string' || !/^.+#[0-9]{4,10}$/.test(name))
      throw new Error(`invalid player identity at index ${index}`);
    if (typeof accountCookie !== 'string' || !accountCookie.startsWith('zoo_account=') || accountCookie.includes('\n'))
      throw new Error(`player identity at index ${index} requires its real account cookie`);
    if (seenAccounts.has(accountId) || seenNames.has(name)) throw new Error('C8b player identities must be unique across simultaneous rooms');
    seenAccounts.add(accountId); seenNames.add(name);
    return { accountId, name, accountCookie };
  });
}

export function optionsFromEnvironment(env = process.env) {
  const rooms = positiveInteger(env.ZOO_C8B_ROOMS, 10, 'ZOO_C8B_ROOMS', 100);
  const sourcesPerRoom = positiveInteger(env.ZOO_C8B_SOURCES_PER_ROOM, 8, 'ZOO_C8B_SOURCES_PER_ROOM', 8);
  const viewersPerRoom = positiveInteger(env.ZOO_C8B_VIEWERS_PER_ROOM, 5, 'ZOO_C8B_VIEWERS_PER_ROOM', 32);
  const internalToken = env.ZOO_C8B_INTERNAL_TOKEN;
  if (typeof internalToken !== 'string' || internalToken.length < 24) throw new Error('ZOO_C8B_INTERNAL_TOKEN must contain at least 24 characters');
  const manifestPath = env.ZOO_C8B_FIXTURE_MANIFEST;
  if (typeof manifestPath !== 'string' || !manifestPath) throw new Error('ZOO_C8B_FIXTURE_MANIFEST is required');
  return {
    publicOrigin: origin(env.ZOO_C8B_PUBLIC_ORIGIN, DEFAULT_PUBLIC_ORIGIN, 'ZOO_C8B_PUBLIC_ORIGIN'),
    ingestOrigin: origin(env.ZOO_C8B_INGEST_ORIGIN, DEFAULT_INGEST_ORIGIN, 'ZOO_C8B_INGEST_ORIGIN'),
    internalToken, manifestPath: resolve(manifestPath), rooms, sourcesPerRoom, viewersPerRoom,
    identities: parseIdentities(env.ZOO_C8B_PLAYER_IDENTITIES, rooms * sourcesPerRoom),
    judgeToken: env.ZOO_C8B_JUDGE_TOKEN || null,
    accountCookie: env.ZOO_C8B_ACCOUNT_COOKIE || null,
    settleMs: positiveInteger(env.ZOO_C8B_SETTLE_MS, 5_000, 'ZOO_C8B_SETTLE_MS', 60_000),
    output: resolve(env.ZOO_C8B_OUTPUT || workPath('logs', 'optimization', 'round-20261026e', 'c8b-public-full-e2e.json')),
  };
}

function appendBytes(left, right) {
  if (!left.length) return right.slice();
  const combined = new Uint8Array(left.length + right.length);
  combined.set(left); combined.set(right, left.length);
  return combined;
}

function recordBoundary(bytes) {
  for (let index = 0; index < bytes.length - 1; index++) {
    if (bytes[index] === 10 && bytes[index + 1] === 10) return index + 2;
    if (index + 3 < bytes.length && bytes[index] === 13 && bytes[index + 1] === 10
        && bytes[index + 2] === 13 && bytes[index + 3] === 10) return index + 4;
  }
  return -1;
}

function classifyRecord(metrics, bytes) {
  const text = new TextDecoder().decode(bytes);
  const data = text.split(/\r?\n/).some(line => line === 'data' || line.startsWith('data:'));
  const comment = text.split(/\r?\n/).some(line => line.startsWith(':'));
  const id = text.split(/\r?\n/).find(line => line === 'id' || line.startsWith('id:'));
  if (id) metrics.revisionIds.push(id.slice(3).trim());
  if (data) {
    metrics.eventCount += 1;
    if (metrics.eventCount === 1) metrics.initialSnapshotBytes += bytes.length;
    else metrics.ongoingUpdateBytes += bytes.length;
  } else if (comment) metrics.heartbeatBytes += bytes.length;
  else metrics.otherBytes += bytes.length;
}

/** Opens one real HTTP SSE response. Byte metrics refer to the decoded HTTP
 * body because the request explicitly disables content compression. */
export async function openSseViewer({ origin: base, roomId, token, cookie, viewerId, signal, fetchImpl = fetch }) {
  const controller = new AbortController();
  let closeRequested = false;
  const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const url = new URL(`/api/rooms/${encodeURIComponent(roomId)}/events`, base);
  if (viewerId) url.searchParams.set('viewer', viewerId);
  else if (token) url.searchParams.set('token', token);
  const response = await fetchImpl(url, { headers: {
    accept: 'text/event-stream', 'accept-encoding': 'identity', ...(cookie ? { cookie } : {}),
  }, signal: combinedSignal, redirect: 'error' });
  if (!response.ok || !response.body) {
    controller.abort();
    throw new Error(`SSE ${url.pathname} returned HTTP ${response.status}`);
  }
  const metrics = { initialSnapshotBytes: 0, ongoingUpdateBytes: 0, heartbeatBytes: 0,
    otherBytes: 0, totalBytes: 0, eventCount: 0, revisionIds: [], reconnects: 0,
    failures: 0, disconnected: false };
  let readyAccept, readyReject;
  const ready = new Promise((accept, reject) => { readyAccept = accept; readyReject = reject; });
  const reader = response.body.getReader();
  const completion = (async () => {
    let pending = new Uint8Array();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        metrics.totalBytes += next.value.length;
        pending = appendBytes(pending, next.value);
        for (let boundary = recordBoundary(pending); boundary >= 0; boundary = recordBoundary(pending)) {
          const record = pending.slice(0, boundary);
          pending = pending.slice(boundary);
          const before = metrics.eventCount;
          classifyRecord(metrics, record);
          if (before === 0 && metrics.eventCount === 1) readyAccept(metrics);
        }
      }
      if (pending.length) metrics.otherBytes += pending.length;
      if (!metrics.eventCount) readyReject(new Error('SSE closed before its initial snapshot'));
      if (!closeRequested && !combinedSignal.aborted) metrics.failures += 1;
    } catch (error) {
      if (!combinedSignal.aborted) {
        metrics.failures += 1;
        if (!metrics.eventCount) readyReject(error);
      }
    } finally {
      metrics.disconnected = true;
      try { reader.releaseLock(); } catch {}
    }
    return metrics;
  })();
  return { metrics, ready, completion, close: () => { closeRequested = true; controller.abort(); } };
}

function responseCookies(headers) {
  const values = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie')].filter(Boolean);
  return values.map(value => value.split(';', 1)[0]).filter(Boolean);
}

export async function bootstrapSseViewer({ publicOrigin, roomId, token, accountCookie, signal, fetchImpl = fetch }) {
  const url = new URL(`/api/rooms/${encodeURIComponent(roomId)}`, publicOrigin);
  url.searchParams.set('token', token);
  const response = await fetchImpl(url, { headers: { ...(accountCookie ? { cookie: accountCookie } : {}) }, signal, redirect: 'error' });
  if (!response.ok) throw new Error(`SSE bootstrap returned HTTP ${response.status}`);
  const payload = await response.json();
  const scoped = responseCookies(response.headers);
  const cookie = [accountCookie, ...scoped].filter(Boolean).join('; ');
  return { viewerId: payload.streamId || null, cookie: cookie || null };
}

async function jsonRequest(base, path, { method = 'POST', token, internalToken, cookie, body, signal } = {}) {
  const response = await fetch(new URL(path, base), { method, redirect: 'error', signal, headers: {
    accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(internalToken ? { authorization: `Bearer ${internalToken}` } : {}), ...(cookie ? { cookie } : {}),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  let value; try { value = text ? JSON.parse(text) : {}; } catch { value = {}; }
  if (!response.ok) throw new Error(`${method} ${new URL(path, base).pathname} returned HTTP ${response.status}: ${text.slice(0, 160)}`);
  return value;
}

export async function preflightAuthoritativeAccounts({ publicOrigin, accountCookie, identities, signal }) {
  if (!accountCookie) throw new Error('ZOO_C8B_ACCOUNT_COOKIE is required for the authoritative judge account');
  const judge = await jsonRequest(publicOrigin, '/api/auth/me', { method: 'GET', cookie: accountCookie, signal });
  if (judge.enabled !== true || !judge.account?.id || judge.account.canJudge !== true)
    throw new Error('public deployment must enable account auth and the judge cookie must have judge certification');
  await Promise.all(identities.map(async (identity, index) => {
    const result = await jsonRequest(publicOrigin, '/api/auth/me', {
      method: 'GET', cookie: identity.accountCookie, signal,
    });
    if (result.enabled !== true || result.account?.id !== identity.accountId || result.account?.name !== identity.name)
      throw new Error(`player identity ${index} did not authenticate as its authoritative accountId and name`);
  }));
  return { judgeAccountId: judge.account.id, playerCount: identities.length };
}

export async function advanceRoomToPlaying({ publicOrigin, room, judgeToken, judgeCookie, playerSessionsByName, signal }) {
  const action = async (body, session = { token: judgeToken, cookie: judgeCookie }) =>
    (await jsonRequest(publicOrigin, `/api/rooms/${room.id}/actions`, {
      token: session.token, cookie: session.cookie, body: { ...body, revision: room.revision }, signal,
  })).room;
  room = await action({ type: 'draw' });
  room = await action({ type: 'choose_god_role', roleId: 12 });
  room = await action({ type: 'advance' });
  // Entry notices notify the field on declaration; an engine that keeps judge
  // approval waits for the judge to acknowledge them first.
  for (const entry of room.current.skills.filter(item => item.automaticReason === 'entry_execution' && ['pending', 'approved'].includes(item.status))) {
    if (entry.status === 'pending') room = await action({ type: 'acknowledge_skill', requestId: entry.id });
    const request = room.current.skills.find(item => item.id === entry.id);
    if (request.collaboration?.mode === 'two_step') for (const playerId of request.collaboration.playerIds) {
      if (request.collaboration.acknowledgedPlayerIds?.includes(playerId)) continue;
      const player = room.players.find(item => item.id === playerId);
      const session = player && playerSessionsByName?.get(player.name);
      if (!session) throw new Error(`entry notice target ${playerId} has no real website session`);
      room = await action({ type: 'acknowledge_skill_collaboration', requestId: request.id }, session);
    }
  }
  room = await action({ type: 'start_game' });
  for (const request of room.current.skills.filter(item => item.automaticReason === 'entry_execution'
      && item.status === 'approved' && item.collaboration && !item.collaboration.completedAt)) {
    room = await action({ type: 'complete_skill_collaboration', requestId: request.id });
  }
  if (room.phase !== 'playing') throw new Error(`room ${room.id} did not enter playing phase`);
  return room;
}

async function createWebsiteRooms(options, signal) {
  let judgeToken = options.judgeToken;
  if (!judgeToken) judgeToken = (await jsonRequest(options.publicOrigin, '/api/session', {
    cookie: options.accountCookie, body: { role: 'judge' }, signal,
  })).token;
  const rooms = [];
  for (let roomIndex = 0; roomIndex < options.rooms; roomIndex++) {
    let room = (await jsonRequest(options.publicOrigin, '/api/rooms', {
      token: judgeToken, cookie: options.accountCookie, body: { title: `C8b public ${roomIndex + 1}` }, signal,
    })).room;
    const players = [], playerSessionsByName = new Map();
    for (let seat = 1; seat <= options.sourcesPerRoom; seat++) {
      const identity = options.identities[roomIndex * options.sourcesPerRoom + seat - 1];
      const player = await jsonRequest(options.publicOrigin, '/api/session', {
        cookie: identity.accountCookie, body: { role: 'player' }, signal,
      });
      room = (await jsonRequest(options.publicOrigin, `/api/rooms/${room.id}/actions`, {
        token: player.token, cookie: identity.accountCookie, body: { type: 'join', seat, revision: room.revision }, signal,
      })).room;
      playerSessionsByName.set(identity.name, { token: player.token, cookie: identity.accountCookie });
      players.push({ ...identity, seat });
    }
    room = await advanceRoomToPlaying({ publicOrigin: options.publicOrigin, room, judgeToken,
      judgeCookie: options.accountCookie, playerSessionsByName, signal });
    rooms.push({ id: room.id, judgeToken, players });
  }
  return rooms;
}

async function openRoomViewers(options, rooms, signal) {
  const viewers = [];
  try {
    for (const room of rooms) for (let index = 0; index < options.viewersPerRoom; index++) {
      const auth = await bootstrapSseViewer({ publicOrigin: options.publicOrigin, roomId: room.id,
        token: room.judgeToken, accountCookie: options.accountCookie, signal });
      viewers.push({ roomId: room.id, viewerIndex: index, viewer: await openSseViewer({ origin: options.publicOrigin,
        roomId: room.id, token: room.judgeToken, cookie: auth.cookie, viewerId: auth.viewerId, signal }) });
    }
    await Promise.all(viewers.map(item => item.viewer.ready));
    return viewers;
  } catch (error) {
    viewers.forEach(item => item.viewer.close());
    await Promise.allSettled(viewers.map(item => item.viewer.completion));
    throw error;
  }
}

async function pairSource(options, room, source, identity, signal) {
  const pairing = await jsonRequest(options.publicOrigin, '/ingest/v2/pairings', { body: {}, signal });
  await jsonRequest(options.ingestOrigin, '/internal/v2/pairings/confirm', {
    internalToken: options.internalToken, body: { code: pairing.code, accountId: identity.accountId }, signal,
  });
  const session = await jsonRequest(options.publicOrigin, '/ingest/v2/sessions', { body: { deviceToken: pairing.deviceToken }, signal });
  const captureId = `c8b-${room.id.slice(0, 8)}-${identity.seat}-${Date.now().toString(36)}`;
  const context = { roomId: room.id, gameUuid: `c8b-${room.id}`, gameType: 'GT_BATTLEGROUNDS_FRIENDLY',
    localRole: source.role, localPlayerId: source.perspectiveOwner, perspectiveOwner: source.perspectiveOwner };
  const capture = await jsonRequest(options.publicOrigin, '/ingest/v2/captures', {
    token: session.sessionToken, body: { captureId, gameUuid: context.gameUuid, context }, signal,
  });
  if (capture.webState?.state !== 'in_room' || capture.webState.roomId !== room.id || capture.classification === 'unknown')
    throw new Error(`pre-provisioned account for room ${room.id} seat ${identity.seat} did not resolve to that website room`);
  return { captureId, sessionToken: session.sessionToken, source };
}

function delay(milliseconds, signal) {
  if (!milliseconds) return Promise.resolve();
  return new Promise((accept, reject) => {
    const aborted = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', aborted); accept(); }, milliseconds);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

async function replaySource(options, paired, createIngestStreamEncoder, batchTimeline, signal) {
  const stream = createIngestStreamEncoder({ baselinePlayers: [] });
  let requestBodyBytes = 0, acknowledgedEvents = 0, requests = 0, previousOffset = 0;
  const ackLatenciesMs = [];
  try {
    for (const batch of batchTimeline(paired.source.events)) {
      await delay(Math.max(0, batch.offsetMs - previousOffset), signal); previousOffset = batch.offsetMs;
      const firstSeq = batch.events[0].seq;
      const encoded = await stream.encode({ captureId: paired.captureId, firstSeq, events: batch.events });
      const sentAt = performance.now();
      const response = await fetch(new URL(`/ingest/v2/captures/${paired.captureId}/frames`, options.publicOrigin), {
        method: 'POST', signal, redirect: 'error', headers: { authorization: `Bearer ${paired.sessionToken}`,
          'content-type': 'application/octet-stream', 'content-length': String(encoded.body.byteLength),
          'x-ingest-codec': 'br-stream-v1', 'x-ingest-epoch': encoded.epoch, 'x-ingest-chunk': String(encoded.chunk),
          'x-ingest-reset': encoded.reset ? '1' : '0' }, body: encoded.body,
      });
      const result = await response.json().catch(() => ({}));
      ackLatenciesMs.push(performance.now() - sentAt);
      const expectedAck = firstSeq + batch.events.length - 1;
      if (!response.ok || result.ack !== expectedAck) throw new Error(`fixture upload returned HTTP ${response.status} or mismatched ACK`);
      requestBodyBytes += encoded.body.byteLength; acknowledgedEvents = result.ack; requests++;
    }
  } finally { stream.close(); }
  return { requestBodyBytes, acknowledgedEvents, eventCount: paired.source.events.length, requests, ackLatenciesMs };
}

function sum(items, key) { return items.reduce((total, item) => total + item[key], 0); }
function latencySummary(values) {
  const sorted = [...values].sort((a, b) => a - b), at = q => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)];
  return sorted.length ? { count: sorted.length, p50Ms: +at(0.5).toFixed(1), p99Ms: +at(0.99).toFixed(1), maxMs: +sorted.at(-1).toFixed(1) } : null;
}

export function bandwidthProjections({ measuredRooms, durationMs, upstreamBytes, downstreamBytes }, roomCounts = [10, 100, 1000]) {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || !Number.isSafeInteger(measuredRooms) || measuredRooms < 1)
    throw new Error('positive fixture duration and measured room count are required for bandwidth projections');
  const seconds = durationMs / 1000;
  return roomCounts.map(roomCount => ({ roomCount,
    upstreamBitsPerSecond: upstreamBytes / measuredRooms * roomCount * 8 / seconds,
    downstreamBitsPerSecond: downstreamBytes / measuredRooms * roomCount * 8 / seconds }));
}

export async function runPublicC8b(options = optionsFromEnvironment()) {
  const startedAt = new Date().toISOString(), started = performance.now();
  const controller = new AbortController();
  let viewers = [];
  try {
    await preflightAuthoritativeAccounts(options);
    const [{ prepareFixture, batchTimeline }, { createIngestStreamEncoder }] = await Promise.all([
      import('./loadgen-fixture.mjs'), import('./loadgen-stream.mjs'),
    ]);
    const fixture = await prepareFixture({ manifestPath: options.manifestPath, scenarioId: 'standard-8-sources' });
    if (fixture.sources.length !== options.sourcesPerRoom) throw new Error(`fixture has ${fixture.sources.length} sources, expected ${options.sourcesPerRoom}`);
    const seats = fixture.sources.map(source => source.seat ?? source.perspectiveOwner);
    if (new Set(seats).size !== options.sourcesPerRoom || seats.some(seat => !Number.isInteger(seat) || seat < 1 || seat > options.sourcesPerRoom))
      throw new Error('fixture sources must map one-to-one to room seats');
    const rooms = await createWebsiteRooms(options, controller.signal);
    viewers = await openRoomViewers(options, rooms, controller.signal);
    const paired = await Promise.all(rooms.flatMap(room => fixture.sources.map(source =>
      pairSource(options, room, source, room.players.find(player => player.seat === (source.seat ?? source.perspectiveOwner)), controller.signal))));
    const uploads = await Promise.all(paired.map(source => replaySource(options, source,
      createIngestStreamEncoder, batchTimeline, controller.signal)));
    await new Promise(accept => setTimeout(accept, options.settleMs));
    viewers.forEach(item => item.viewer.close());
    await Promise.all(viewers.map(item => item.viewer.completion));
    const viewerMetrics = viewers.map(({ roomId, viewerIndex, viewer }) => ({ roomId, viewerIndex, ...viewer.metrics }));
    if (viewerMetrics.some(item => item.failures || item.eventCount < 2))
      throw new Error('one or more SSE viewers failed or received no post-snapshot update');
    const initialSnapshotBytes = sum(viewerMetrics, 'initialSnapshotBytes');
    const ongoingUpdateBytes = sum(viewerMetrics, 'ongoingUpdateBytes');
    const heartbeatBytes = sum(viewerMetrics, 'heartbeatBytes');
    const totalSseBytes = sum(viewerMetrics, 'totalBytes');
    const upstreamBytes = sum(uploads, 'requestBodyBytes');
    const report = { schema: 1, scenario: 'C8b-public-real-SSE', startedAt, endedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - started), endpoint: options.publicOrigin,
      configuration: { rooms: options.rooms, sourcesPerRoom: options.sourcesPerRoom, viewersPerRoom: options.viewersPerRoom,
        fixtureScenario: fixture.scenarioId, fixtureDurationMs: fixture.durationMs, settleMs: options.settleMs },
      transport: { codec: 'br-stream-v1', stateEncoding: 'state-delta-v1', requestBodyBytes: upstreamBytes,
        acknowledgedEvents: sum(uploads, 'acknowledgedEvents'), eventCount: sum(uploads, 'eventCount'), requests: sum(uploads, 'requests'),
        ackLatency: latencySummary(uploads.flatMap(item => item.ackLatenciesMs)) },
      sse: { connectionCount: viewerMetrics.length, initialSnapshotBytes, ongoingUpdateBytes, heartbeatBytes, totalSseBytes,
        averageInitialSnapshotBytes: initialSnapshotBytes / viewerMetrics.length,
        averageOngoingBytesPerViewer: ongoingUpdateBytes / viewerMetrics.length,
        reconnects: sum(viewerMetrics, 'reconnects'), failures: sum(viewerMetrics, 'failures'), viewers: viewerMetrics },
      bandwidthProjections: bandwidthProjections({ measuredRooms: options.rooms, durationMs: fixture.durationMs,
        upstreamBytes, downstreamBytes: totalSseBytes }),
      result: 'passed' };
    await mkdir(dirname(options.output), { recursive: true });
    await writeFile(options.output, JSON.stringify(report, null, 2) + '\n');
    return report;
  } finally {
    viewers.forEach(item => item.viewer.close());
    controller.abort();
    await Promise.allSettled(viewers.map(item => item.viewer.completion));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const options = optionsFromEnvironment();
  runPublicC8b(options).then(report => console.log(JSON.stringify({ result: report.result, output: options.output,
    rooms: report.configuration.rooms, sseBytes: report.sse.totalSseBytes }))).catch(error => {
    console.error(error?.stack || error); process.exitCode = 1;
  });
}
