import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { batchTimeline } from './loadgen-fixture.mjs';
import { createIngestStreamEncoder, streamHeaders } from './loadgen-stream.mjs';
import { canonicalRoomEvent } from './c9-oracle.mjs';
import { ChildRpc } from './c9-child-rpc.mjs';
import { workPath } from '../maintenance/work-root.mjs';

const HOST = '127.0.0.1';
const RESERVED = new Set([4173, 4175, 4176, 4177, 4182, 4183]);
const script = fileURLToPath(import.meta.url);
const wait = milliseconds => new Promise(accept => setTimeout(accept, milliseconds));
const PARENT_HEAP_MIB = 32_768;
const PARENT_HEAP_MINIMUM_BYTES = 24 * 1024 ** 3;

export const CAPACITY_PROFILES = Object.freeze({
  '100-burst': { rooms: 100, launchWindowMs: 0, gameDurationMs: 15 * 60_000, forceRestart: false },
  '1000-staggered': { rooms: 1000, launchWindowMs: 10 * 60_000, gameDurationMs: 15 * 60_000, forceRestart: true, killAtFraction: 0.5 },
  '1000-burst': { rooms: 1000, launchWindowMs: 0, gameDurationMs: 15 * 60_000, forceRestart: false },
});

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] : null;
}

function distribution(values) {
  return { samples: values.length, p50Ms: percentile(values, 0.5), p99Ms: percentile(values, 0.99),
    minMs: values.length ? Math.min(...values) : null, maxMs: values.length ? Math.max(...values) : null };
}

function resourceSampler(component) {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  const startedCpu = process.cpuUsage(), startedAt = performance.now();
  let peakRssBytes = process.memoryUsage().rss;
  histogram.enable();
  const timer = setInterval(() => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); }, 20);
  timer.unref();
  return () => {
    clearInterval(timer); histogram.disable();
    const cpu = process.cpuUsage(startedCpu), wallMs = performance.now() - startedAt;
    return { component, pid: process.pid, wallMs, cpuUserMs: cpu.user / 1000,
      cpuSystemMs: cpu.system / 1000, cpuTotalMs: (cpu.user + cpu.system) / 1000,
      cpuCorePercent: wallMs ? (cpu.user + cpu.system) / 1000 / wallMs * 100 : 0,
      rssPeakBytes: peakRssBytes, rssFinalBytes: process.memoryUsage().rss,
      eventLoopP99Ms: histogram.percentile(99) / 1e6 };
  };
}

async function listen(server, port) {
  server.listen(port, HOST); await once(server, 'listening');
}

async function websiteChild(options) {
  let metrics = resourceSampler('website');
  const server = await createServer({ authEnabled: false, mengConfig: null,
    dataFile: join(options.directory, 'rooms.json'), sqliteFile: join(options.directory, 'website.sqlite'),
    joinOrigin: `http://${HOST}:${options.port}`, platformInternalToken: options.token,
    ingestOrigin: `http://${HOST}:${options.ingestPort}`, ingestRoomEventPollMs: 20,
    ssePublishIntervalMs: 0, legacyPlatformBridge: false });
  await listen(server, options.port);
  process.on('message', async message => {
    const answer = (ok, value) => process.send?.({ replyTo: message.id, ok, ...(ok ? { value } : { error: value.message }) });
    try {
      if (message.command === 'setup') {
        const contexts = [];
        for (let roomIndex = 0; roomIndex < message.rooms; roomIndex++) {
          const judge = server.tournamentEngine.createSession({ name: `CapacityJudge${roomIndex}#2026`, role: 'judge' });
          const created = server.tournamentEngine.createRoom(judge.token, { title: `Capacity ${roomIndex + 1}` });
          for (let seat = 1; seat <= 8; seat++) {
            const player = server.tournamentEngine.createSession({ name: `Capacity${roomIndex}_${seat}#${1000 + seat}`, role: 'player' });
            server.tournamentEngine.action(created.id, player.token, { type: 'join', seat,
              revision: server.tournamentEngine.getPrivateRoom(created.id).revision });
          }
          const room = server.tournamentEngine.getPrivateRoom(created.id); room.phase = 'playing';
          const sources = Array.from({ length: message.sources }, (_, sourceIndex) => {
            const seat = sourceIndex + 1, captureId = `c9-r${roomIndex}-s${sourceIndex}`;
            return { sourceIndex, seat, captureId, accountId: `c9-account-r${roomIndex}-s${sourceIndex}` };
          });
          const context = { roomId: room.id, roomRound: room.roundNumber, gameUuid: `c9-game-${roomIndex}`,
            revision: room.revision, active: true,
            players: room.players.map(player => ({ playerId: player.id, gamePlayerId: player.seat,
              accountId: sources.find(source => source.seat === player.seat)?.accountId ?? `unused-${roomIndex}-${player.seat}`,
              fullBattleTag: player.name })),
            bindings: Object.fromEntries(sources.map(source => [source.captureId,
              { [source.seat]: room.players.find(player => player.seat === source.seat).id }])) };
          contexts.push({ roomIndex, context, sources });
        }
        answer(true, contexts);
      } else if (message.command === 'drain') answer(true, await server.drainIngestRoomEvents());
      else if (message.command === 'projection') {
        const db = new DatabaseSync(join(options.directory, 'website.sqlite'), { readOnly: true });
        try {
          const consumer = db.prepare('SELECT cursor FROM ingest_room_event_consumers WHERE name=?')
            .get('website-room-projection-v1');
          const applications = db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get();
          answer(true, { cursor: consumer?.cursor ?? 0, applicationCount: applications.count });
        } finally { db.close(); }
      }
      else if (message.command === 'startMetrics') { metrics(); metrics = resourceSampler('website'); answer(true, true); }
      else if (message.command === 'metrics') answer(true, metrics());
      else if (message.command === 'close') {
        server.closeAllConnections(); await new Promise(done => server.close(done)); answer(true, true);
        process.disconnect();
      } else throw new Error(`unknown website command: ${message.command}`);
    } catch (error) { answer(false, error); }
  });
  process.send?.({ ready: true });
}

async function ingestChild(options) {
  const contexts = new Map(); let metrics = resourceSampler('ingest');
  const config = loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: options.token,
    ZOO_INGEST_DATABASE: join(options.directory, 'ingest.sqlite'), ZOO_INGEST_PORT: String(options.port),
    ZOO_INGEST_HOST: HOST, ZOO_INGEST_WEBSITE_URL: `http://${HOST}:${options.websitePort}` });
  const ingest = await startIngest({ config, resolveCapture: async input => {
    const value = contexts.get(input.captureId);
    if (!value) return { webState: { state: 'paired_idle' }, classification: 'unknown' };
    return { webState: { state: 'in_room', roomId: value.context.roomId,
      playerId: value.context.bindings[input.captureId]?.[value.seat], accountId: value.accountId },
      classification: 'player_primary', context: value.context };
  } });
  // Seals commit inside the frame group transaction: durable time is that COMMIT;
  // frameAcceptedAt is when the server began the group.
  const durableTimings = [];
  let pendingSeals = null;
  const appendFramesBatch = ingest.store.appendFramesBatch.bind(ingest.store);
  ingest.store.appendFramesBatch = items => {
    const startedAt = performance.timeOrigin + performance.now(); pendingSeals = [];
    try {
      const results = appendFramesBatch(items), committedAt = performance.timeOrigin + performance.now();
      for (const seal of pendingSeals) for (const eventId of seal) durableTimings.push({ eventId, committedAt, frameAcceptedAt: startedAt });
      return results;
    } finally { pendingSeals = null; }
  };
  const commitRoomSeal = ingest.store.commitRoomSeal.bind(ingest.store);
  ingest.store.commitRoomSeal = input => {
    const result = commitRoomSeal(input);
    pendingSeals?.push(input.events.map(event => event.eventId));
    return result;
  };
  process.on('message', async message => {
    const answer = (ok, value) => process.send?.({ replyTo: message.id, ok, ...(ok ? { value } : { error: value.message }) });
    try {
      if (message.command === 'contexts') {
        for (const room of message.contexts) for (const source of room.sources)
          contexts.set(source.captureId, { context: room.context, ...source });
        answer(true, contexts.size);
      } else if (message.command === 'controls') {
        answer(true, message.roomIds.map(roomId => ({ roomId, records: ingest.store.readControlRecords(roomId) })));
      } else if (message.command === 'timings') {
        const offset = message.offset ?? 0, limit = message.limit ?? 50_000;
        answer(true, { values: durableTimings.slice(offset, offset + limit), total: durableTimings.length });
      } else if (message.command === 'startMetrics') { metrics(); metrics = resourceSampler('ingest'); answer(true, true); }
      else if (message.command === 'metrics') answer(true, metrics());
      else if (message.command === 'close') { await ingest.close(); answer(true, true); process.disconnect(); }
      else throw new Error(`unknown ingest command: ${message.command}`);
    } catch (error) { answer(false, error); }
  });
  process.send?.({ ready: true });
}

async function freePort() {
  while (true) {
    const server = createNetServer(); server.listen(0, HOST); await once(server, 'listening');
    const port = server.address().port; await new Promise(done => server.close(done));
    if (!RESERVED.has(port)) return port;
  }
}

async function jsonRequest(origin, path, { method = 'POST', token, body, headers = {} } = {}) {
  const response = await fetch(new URL(path, origin), { method, headers: { ...headers,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
  const text = await response.text(), value = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return value;
}

export function createSharedBatchPlan({ prepared, captures, maximumEvents = 64 } = {}) {
  if (!prepared?.sources?.length || !Array.isArray(captures)) throw new Error('prepared sources and captures are required');
  const templates = prepared.sources.map(source => {
    let nextSeq = 1;
    return batchTimeline(source.events, { maximumEvents, windowMs: 250 }).map((batch, index) => {
      const firstSeq = nextSeq, eventCount = batch.events.length; nextSeq += eventCount;
      return Object.freeze({ offsetMs: batch.offsetMs, events: batch.events,
        firstSeq, lastSeq: firstSeq + eventCount - 1, eventCount, index });
    });
  });
  const batchIndexByAck = templates.map(values => new Map(values.map((batch, index) => [batch.lastSeq, index])));
  const plans = captures.map(capture => {
    const templateIndex = capture.sourceIndex % prepared.sources.length;
    return { ...capture, templateIndex, batches: templates[templateIndex], batchIndexByAck: batchIndexByAck[templateIndex],
      sentAtByBatch: new Float64Array(templates[templateIndex].length) };
  });
  return { templates, captures: plans, statistics: {
    fixtureSources: templates.length,
    uniqueBatchTemplates: templates.reduce((sum, values) => sum + values.length, 0),
    plannedCaptureBatches: plans.reduce((sum, value) => sum + value.batches.length, 0),
    sharedTemplateReferences: plans.length,
  } };
}

function materializeBatch(template, state, fixture) {
  const events = template.events.map((original, index) => {
    const seq = template.firstSeq + index;
    const evidence = { ...(original.evidence ?? {}), eventId: `${state.captureId}:${seq}` };
    if (original.visibility === 'owner_private') evidence.ownerPlayerId ??= state.seat;
    const contextual = ['session_context', 'role_changed', 'perspective_changed'].includes(original.kind);
    const payload = contextual ? { ...original.payload, gameUuid: state.gameUuid, gameType: 'normal',
      localRole: fixture.role ?? 'player', localPlayerId: state.seat,
      perspectiveOwner: fixture.perspectiveOwner ?? state.seat } : original.payload;
    const event = { ...original, seq, evidence, payload };
    return event;
  });
  return { ...template, events };
}

async function inGroups(values, concurrency, operation) {
  let next = 0, failure = null;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (!failure && next < values.length) {
      const index = next++;
      try { await operation(values[index], index); }
      catch (error) { failure ??= error; }
    }
  }));
  if (failure) throw failure;
}

/** Copies the frame body so retaining it does not retain the cumulative
 * Buffer assembled inside the streaming Brotli encoder. */
export function detachEncodedFrame(encoded) {
  return { body: Buffer.from(encoded.body), epoch: encoded.epoch, chunk: encoded.chunk, reset: encoded.reset };
}

/** Builds client wire bytes before the server metric window. Each capture is
 * still one genuine continuous br-stream-v1 stream with a natural reset every
 * 64 frames. Only encoder concurrency is bounded; upload concurrency is not. */
export async function preencodeCaptureStates({ states, prepared, recoveryState = null,
  concurrency = 8, encoderFactory = createIngestStreamEncoder } = {}) {
  if (!Array.isArray(states) || !prepared?.sources?.length) throw new Error('states and prepared sources are required');
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error('preencode concurrency must be positive');
  const started = performance.now();
  let active = 0, maximumActiveEncoders = 0, bodies = 0, wireBytes = 0;
  await inGroups(states, concurrency, async state => {
    active++; maximumActiveEncoders = Math.max(maximumActiveEncoders, active);
    let encoder = encoderFactory();
    state.preencodedBatches = new Array(state.batches.length);
    try {
      const fixture = prepared.sources[state.templateIndex];
      for (let batchIndex = 0; batchIndex < state.batches.length; batchIndex++) {
        if (state === recoveryState && batchIndex === 1) {
          const baselinePlayers = encoder.snapshot(); encoder.close();
          encoder = encoderFactory({ baselinePlayers });
        }
        const batch = materializeBatch(state.batches[batchIndex], state, fixture);
        const stored = detachEncodedFrame(await encoder.encode({ captureId: state.captureId,
          firstSeq: batch.firstSeq, events: batch.events }));
        state.preencodedBatches[batchIndex] = stored;
        bodies++; wireBytes += stored.body.length;
      }
    } finally { encoder.close(); active--; }
  });
  return { enabled: true, concurrency, maximumActiveEncoders, bodies, wireBytes,
    wallMs: performance.now() - started, excludedFromMetricWindow: true, detachedFrameBodies: true };
}

async function retryEncoderAtBatch(state, fixture, batchIndex) {
  const tracker = createIngestStreamEncoder();
  try {
    for (let index = 0; index < batchIndex; index++) {
      const batch = materializeBatch(state.batches[index], state, fixture);
      await tracker.encode({ captureId: state.captureId, firstSeq: batch.firstSeq, events: batch.events });
    }
    return createIngestStreamEncoder({ baselinePlayers: tracker.snapshot() });
  } finally { tracker.close(); }
}

async function pairCapture(origin, internalToken, source, context) {
  const pairing = await jsonRequest(origin, '/ingest/v2/pairings', { body: {} });
  await jsonRequest(origin, '/internal/v2/pairings/confirm', { token: internalToken,
    body: { code: pairing.code, accountId: source.accountId } });
  const session = await jsonRequest(origin, '/ingest/v2/sessions', { body: { deviceToken: pairing.deviceToken } });
  const sourceContext = { gameUuid: context.gameUuid, gameType: 'normal', localRole: 'player',
    localPlayerId: source.seat, perspectiveOwner: source.seat };
  const capture = await jsonRequest(origin, '/ingest/v2/captures', { token: session.sessionToken,
    body: { captureId: source.captureId, gameUuid: context.gameUuid, context: sourceContext } });
  return { sessionToken: session.sessionToken, sourceContext, ack: capture.ack };
}

async function durableAck(origin, state) {
  const value = await jsonRequest(origin, '/ingest/v2/status', { token: state.sessionToken,
    body: { captureId: state.captureId } });
  if (!Number.isSafeInteger(value.ack) || value.ack < 0) throw new Error('durable ACK query returned an invalid value');
  return value.ack;
}

const RETRYABLE_NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

export function isRetryableFetchError(error) {
  return ['TimeoutError', 'AbortError'].includes(error?.name)
    || RETRYABLE_NETWORK_CODES.has(error?.code) || RETRYABLE_NETWORK_CODES.has(error?.cause?.code);
}

function retryDelay(state, attempts) {
  const spread = ((state.roomIndex ?? 0) * 17 + (state.sourceIndex ?? 0) * 31) % 251;
  return Math.min(2000, 100 * 2 ** Math.min(attempts - 1, 4)) + spread;
}

async function uploadBatch(origin, state, template, fixture, { fetchImpl = fetch, maximumRetries = 8 } = {}) {
  const batch = materializeBatch(template, state, fixture);
  let retryBaselinePlayers = state.encoder?.snapshot() ?? null;
  const firstSentAt = performance.timeOrigin + performance.now();
  state.sentAtByBatch[template.index] = firstSentAt;
  let attempts = 0, failedAttempts = 0, bytes = 0, lastError, retryEncoded = null;
  while (attempts <= maximumRetries) {
    const preencoded = state.encoder ? null : state.preencodedBatches?.[template.index];
    if (!state.encoder && !preencoded) throw new Error(`capture ${state.captureId} has no encoder for batch ${template.index}`);
    const encoded = retryEncoded ?? preencoded ?? await state.encoder.encode({ captureId: state.captureId,
      firstSeq: batch.firstSeq, events: batch.events });
    retryEncoded = null;
    attempts++; bytes += encoded.body.length;
    try {
      const response = await fetchImpl(new URL(`/ingest/v2/captures/${state.captureId}/frames`, origin), {
        method: 'POST', headers: { authorization: `Bearer ${state.sessionToken}`, ...streamHeaders(encoded) },
        body: encoded.body, signal: AbortSignal.timeout(30_000) });
      const text = await response.text(), value = text ? JSON.parse(text) : {};
      if (response.ok && !value.gap && value.ack >= batch.lastSeq) {
        const returnedAt = performance.timeOrigin + performance.now(); state.ack = value.ack;
        return { ack: value.ack, sentAt: firstSentAt, returnedAt, ackLatencyMs: returnedAt - firstSentAt,
          bytes, events: batch.eventCount, requests: attempts, retries: attempts - 1, failedAttempts,
          epoch: encoded.epoch, reset: encoded.reset };
      }
      // 409 resetRequired (restarted ingest lost the stream decoder): re-sync at the durable ACK like the Agent.
      if (response.status < 500 && !(response.status === 409 && value.resetRequired)) throw Object.assign(
        new Error(`upload ${state.captureId}: ${response.status} ${text}`), { retryable: false });
      lastError = new Error(`upload ${state.captureId}: ${response.status} ${text}`);
    } catch (error) {
      if (error.retryable === false) throw error;
      if (!isRetryableFetchError(error) && !/^upload .*: 5\d\d /u.test(error.message)) throw error;
      lastError = error;
    }
    failedAttempts++;
    let ack;
    for (let query = 0; query < 12; query++) {
      try { ack = await durableAck(origin, state); break; }
      catch (error) {
        lastError = error;
        if (!isRetryableFetchError(error) || query === 11) break;
        await wait(Math.min(2000, 100 * 2 ** Math.min(query, 4)));
      }
    }
    const returnedAt = performance.timeOrigin + performance.now();
    if (ack >= batch.lastSeq) {
      state.ack = ack;
      return { ack, sentAt: firstSentAt, returnedAt, ackLatencyMs: returnedAt - firstSentAt,
        bytes, events: batch.eventCount, requests: attempts, retries: attempts - 1, failedAttempts,
        epoch: encoded.epoch, reset: encoded.reset };
    }
    if (ack == null) {
      if (attempts > maximumRetries) break;
      retryEncoded = encoded;
      await wait(retryDelay(state, attempts));
      continue;
    }
    if (ack !== batch.firstSeq - 1) throw new Error(`durable ACK ${ack} is outside frame ${batch.firstSeq}-${batch.lastSeq}`);
    if (attempts > maximumRetries) break;
    if (preencoded) {
      state.encoder = await retryEncoderAtBatch(state, fixture, template.index);
      state.preencodedBatches = null;
      retryBaselinePlayers = state.encoder.snapshot();
    } else {
      state.encoder.close(); state.encoder = createIngestStreamEncoder({ baselinePlayers: retryBaselinePlayers });
    }
    await wait(retryDelay(state, attempts));
  }
  throw new Error(`upload ${state.captureId} exhausted retries: ${lastError?.message ?? 'unknown failure'}`);
}

function offlineReplay({ room, stateByCapture, prepared, acceptance }) {
  const aggregator = createRoomAggregator({ context: room.context });
  const reducers = room.sources.map((source, index) => createSourceReducer({ captureId: source.captureId,
    sourceContext: { gameUuid: room.context.gameUuid, gameType: 'normal', localRole: 'player',
      localPlayerId: source.seat, perspectiveOwner: source.seat } }));
  const events = [];
  for (let index = 0; index < acceptance.length; index += 2) {
    const sourceIndex = acceptance[index], batchIndex = acceptance[index + 1];
    const source = room.sources[sourceIndex], reducer = reducers[sourceIndex];
    const state = stateByCapture.get(source.captureId);
    const fixture = prepared.sources[state.templateIndex];
    reducer.applyBatch(materializeBatch(state.batches[batchIndex], state, fixture).events);
    const summary = reducer.getSummary();
    aggregator.updateSource({ sourceId: source.captureId, accountId: source.accountId, summary,
      webState: { state: 'in_room', roomId: room.context.roomId }, classification: 'player_primary' });
    const round = Math.max(0, ...Object.keys(summary.rounds ?? {}).map(Number));
    events.push(...aggregator.seal({ sealId: `auto-${source.captureId}-${summary.throughSeq}`,
      gameRound: round || null, final: summary.gameClaims?.some(value => value.kind === 'game.ended') === true }).events);
  }
  return events;
}

async function durableAcceptanceOrder(ingest, roomContexts, stateByCapture) {
  const byRoom = new Map(), summary = []; let total = 0;
  for (let offset = 0; offset < roomContexts.length; offset += 25) {
    const chunk = roomContexts.slice(offset, offset + 25);
    const controls = await ingest.call('controls', { roomIds: chunk.map(room => room.context.roomId) });
    for (const room of chunk) {
      const records = controls.find(value => value.roomId === room.context.roomId)?.records ?? [];
      const pairs = new Uint32Array(records.length * 2), hash = createHash('sha256');
      let first = null, last = null;
      for (const [index, record] of records.entries()) {
        const state = stateByCapture.get(record.payload.captureId);
        const batchIndex = state?.batchIndexByAck.get(record.payload.throughSeq) ?? -1;
        if (!state || batchIndex < 0 || state.roomIndex !== room.roomIndex
            || record.controlId !== `auto-${record.payload.captureId}-${record.payload.throughSeq}`)
          throw new Error(`unmapped durable control record: ${record.controlId}`);
        pairs[index * 2] = state.sourceIndex; pairs[index * 2 + 1] = batchIndex;
        const item = [state.sourceIndex, batchIndex, record.payload.throughSeq, record.controlId];
        hash.update(`${JSON.stringify(item)}\n`); first ??= item; last = item;
      }
      byRoom.set(room.roomIndex, pairs); total += records.length;
      summary.push({ roomIndex: room.roomIndex, count: records.length, sha256: hash.digest('hex'), first, last });
    }
  }
  return { byRoom, summary, total };
}

async function readDurableTimings(ingest) {
  const values = []; let total = Infinity;
  while (values.length < total) {
    const page = await ingest.call('timings', { offset: values.length, limit: 50_000 });
    values.push(...page.values); total = page.total;
  }
  return values;
}

function compareRoomEvents(expected, actual) {
  const expectedHash = createHash('sha256'), actualHash = createHash('sha256');
  let mismatches = 0;
  for (let index = 0; index < Math.max(expected.length, actual.length); index++) {
    const left = expected[index] && canonicalRoomEvent(expected[index]);
    const right = actual[index] && canonicalRoomEvent(actual[index]);
    if (left) expectedHash.update(`${JSON.stringify(left)}\n`);
    if (right) actualHash.update(`${JSON.stringify(right)}\n`);
    if (!isDeepStrictEqual(left, right)) mismatches++;
  }
  return { equal: mismatches === 0, expectedCount: expected.length, actualCount: actual.length,
    expectedSha256: expectedHash.digest('hex'), actualSha256: actualHash.digest('hex'), mismatches };
}

function createReturnOrderRecorder() {
  const byRoom = new Map(), hash = createHash('sha256'); let count = 0;
  return {
    record(value) {
      count++; hash.update(`${JSON.stringify([value.roomIndex, value.sourceIndex, value.batchIndex,
        value.captureId, value.ack, value.returnedAt])}\n`);
      const pairs = byRoom.get(value.roomIndex) ?? [];
      pairs.push(value.sourceIndex, value.batchIndex); byRoom.set(value.roomIndex, pairs);
    },
    summarize(durableByRoom) {
      const rooms = [];
      for (const [roomIndex, durable] of durableByRoom) {
        const observed = byRoom.get(roomIndex) ?? []; let reorderedPositions = 0;
        for (let index = 0; index < Math.max(observed.length, durable.length); index += 2)
          if (observed[index] !== durable[index] || observed[index + 1] !== durable[index + 1]) reorderedPositions++;
        rooms.push({ roomIndex, count: observed.length / 2, durableCount: durable.length / 2,
          reorderedPositions, sameOrder: reorderedPositions === 0 });
      }
      return { count, sha256: hash.digest('hex'), rooms };
    },
  };
}

function aggregateResourceSegments(segments) {
  const total = key => segments.reduce((sum, value) => sum + value[key], 0);
  return { component: 'ingest', pids: segments.map(value => value.pid), wallMs: total('wallMs'), cpuUserMs: total('cpuUserMs'),
    cpuSystemMs: total('cpuSystemMs'), cpuTotalMs: total('cpuTotalMs'), rssPeakBytes: Math.max(...segments.map(value => value.rssPeakBytes)),
    rssFinalBytes: segments.at(-1).rssFinalBytes, eventLoopP99Ms: Math.max(...segments.map(value => value.eventLoopP99Ms)) };
}

async function allRoomEvents(origin, token) {
  const events = []; let cursor = 0;
  while (true) {
    const page = await jsonRequest(origin, `/internal/v2/events?cursor=${cursor}&limit=1000`, { method: 'GET', token });
    events.push(...page); if (page.length) cursor = page.at(-1).cursor;
    if (page.length < 1000) return events;
  }
}

function latencyReport(events, stateByCapture, durableTimings) {
  const byEvent = new Map(durableTimings.map(value => [value.eventId, value]));
  const fromSend = [], fromFrameAcceptance = [];
  for (const event of events) {
    const sent = event.evidence.map(value => {
      const separator = value.eventId?.lastIndexOf(':') ?? -1;
      const state = separator > 0 && stateByCapture.get(value.eventId.slice(0, separator));
      const seq = Number(value.eventId?.slice(separator + 1));
      if (!state || !Number.isSafeInteger(seq)) return null;
      let low = 0, high = state.batches.length - 1, batchIndex = -1;
      while (low <= high) {
        const middle = (low + high) >>> 1, batch = state.batches[middle];
        if (seq < batch.firstSeq) high = middle - 1;
        else if (seq > batch.lastSeq) low = middle + 1;
        else { batchIndex = middle; break; }
      }
      return batchIndex < 0 ? null : state.sentAtByBatch[batchIndex];
    }).filter(Boolean);
    const durable = byEvent.get(event.eventId);
    if (!sent.length || !durable) continue;
    fromSend.push(Math.max(0, durable.committedAt - Math.max(...sent)));
    if (durable.frameAcceptedAt != null)
      fromFrameAcceptance.push(Math.max(0, durable.committedAt - durable.frameAcceptedAt));
  }
  return { method: 'ingest store room_event commit timestamp minus upload send or server durable frame-acceptance timestamp',
    fromUploadSend: distribution(fromSend), fromServerFrameAcceptance: distribution(fromFrameAcceptance) };
}

export async function runCapacityScenario({ prepared, directory, profile = 'test', rooms = 1,
  sourcesPerRoom = prepared?.sources?.length ?? 1, launchWindowMs = 0, gameDurationMs = 15 * 60_000,
  timeScale = 1, maximumEvents = 64, forceRestart = true, killAtFraction = 0, windowMs = 0, uploadFetch = fetch,
  preencode = true, preencodeConcurrency = 8 } = {}) {
  if (!prepared?.sources?.length) throw new Error('prepared fixture with sources is required');
  if (![rooms, sourcesPerRoom, maximumEvents].every(value => Number.isSafeInteger(value) && value > 0))
    throw new Error('rooms, sourcesPerRoom, and maximumEvents must be positive integers');
  if (!(timeScale > 0)) throw new Error('timeScale must be positive');
  await mkdir(directory, { recursive: true });
  const websitePort = await freePort(); let ingestPort = await freePort();
  while (ingestPort === websitePort) ingestPort = await freePort();
  const token = randomBytes(32).toString('hex'), website = new ChildRpc(script, 'website',
    { directory, token, port: websitePort, ingestPort });
  let ingest = new ChildRpc(script, 'ingest', { directory, token, port: ingestPort, websitePort });
  const startedAt = new Date().toISOString(), observedHttpReturnOrder = createReturnOrderRecorder();
  const states = [];
  let recovery = null, ingestMetrics, preRestartMetrics = null, preRestartDurableTimings = [], loadGenerator;
  let midRunRestart = null; const midRunSegments = [], midRunDurableTimings = [];
  try {
    await Promise.all([website.ready, ingest.ready]);
    const roomContexts = await website.call('setup', { rooms, sources: sourcesPerRoom });
    await ingest.call('contexts', { contexts: roomContexts });
    const origin = `http://${HOST}:${ingestPort}`;
    const captureInputs = roomContexts.flatMap(room => room.sources.map(source => ({ ...source,
      roomIndex: room.roomIndex, gameUuid: room.context.gameUuid })));
    const sharedPlan = createSharedBatchPlan({ prepared, captures: captureInputs, maximumEvents });
    for (const capture of sharedPlan.captures) {
      const room = roomContexts[capture.roomIndex];
      const paired = await pairCapture(origin, token, capture, room.context);
      states.push({ ...capture, ...paired, encoder: null, preencodedBatches: null });
    }
    // windowMs > 0 sends only the first windowMs of the schedule (short estimate), launches in its first half.
    const fixtureDurationMs = Math.max(1, prepared.durationMs ?? Math.max(...prepared.sources.map(source => source.events.at(-1)?.offsetMs ?? 0), 1));
    const launchWallMs = windowMs > 0 ? Math.min(launchWindowMs / timeScale, windowMs / 2) : launchWindowMs / timeScale;
    if (windowMs > 0) for (const state of states) {
      const roomOffset = rooms === 1 ? 0 : state.roomIndex / (rooms - 1) * launchWallMs;
      const kept = state.batches.filter(batch => roomOffset + batch.offsetMs / fixtureDurationMs * gameDurationMs / timeScale <= windowMs);
      state.batches = kept.length ? kept : state.batches.slice(0, 1);
    }
    const stateByCapture = new Map(states.map(state => [state.captureId, state]));
    const expectedEvents = states.reduce((sum, state) => sum
      + state.batches.reduce((batchSum, batch) => batchSum + batch.eventCount, 0), 0);
    const expectedFrames = states.reduce((sum, state) => sum + state.batches.length, 0);
    const ackLatencies = new Float64Array(expectedFrames);
    const uploadStats = { logicalFrames: 0, frameRequests: 0, requestBodyBytes: 0,
      uploadedEvents: 0, failures: 0, retries: 0 };
    const recordUpload = result => {
      ackLatencies[uploadStats.logicalFrames++] = result.ackLatencyMs;
      uploadStats.frameRequests += result.requests; uploadStats.requestBodyBytes += result.bytes;
      uploadStats.uploadedEvents += result.events; uploadStats.failures += result.failedAttempts;
      uploadStats.retries += result.retries;
    };
    const recoveryState = forceRestart ? states.find(value => value.batches.length > 1) : null;
    if (forceRestart && !recoveryState) throw new Error('forced restart requires a capture with at least two batches');
    if (preencode) loadGenerator = await preencodeCaptureStates({ states, prepared, recoveryState,
      concurrency: preencodeConcurrency });
    else {
      for (const state of states) state.encoder = createIngestStreamEncoder();
      loadGenerator = { enabled: false, concurrency: null, maximumActiveEncoders: states.length,
        bodies: 0, wireBytes: 0, wallMs: 0, excludedFromMetricWindow: true, detachedFrameBodies: false };
    }
    Object.assign(loadGenerator, { captureLoops: states.length, uploadConcurrencyLimit: null });
    await Promise.all([website.call('startMetrics'), ingest.call('startMetrics')]);
    const workloadStartedAt = performance.now();
    if (recoveryState) {
      const first = await uploadBatch(origin, recoveryState, recoveryState.batches[0],
        prepared.sources[recoveryState.templateIndex], { fetchImpl: uploadFetch });
      recordUpload(first);
      observedHttpReturnOrder.record({ roomIndex: recoveryState.roomIndex,
        sourceIndex: recoveryState.sourceIndex, batchIndex: 0, captureId: recoveryState.captureId,
        ack: first.ack, returnedAt: new Date(first.returnedAt).toISOString() });
      if (forceRestart) {
        const durableAck = first.ack, baselinePlayers = recoveryState.encoder?.snapshot() ?? null;
        [preRestartMetrics, preRestartDurableTimings] = await Promise.all([
          ingest.call('metrics'), readDurableTimings(ingest)]);
        await ingest.terminate();
        ingest = new ChildRpc(script, 'ingest', { directory, token, port: ingestPort, websitePort }); await ingest.ready;
        await ingest.call('contexts', { contexts: roomContexts });
        await ingest.call('startMetrics');
        const resumed = await jsonRequest(origin, '/ingest/v2/captures', { token: recoveryState.sessionToken,
          body: { captureId: recoveryState.captureId, gameUuid: roomContexts[recoveryState.roomIndex].context.gameUuid,
            context: recoveryState.sourceContext } });
        const next = recoveryState.batches[1].firstSeq;
        if (resumed.ack !== durableAck || next !== durableAck + 1) throw new Error('restart did not resume same capture at durable ACK+1');
        if (recoveryState.encoder) {
          recoveryState.encoder.close(); recoveryState.encoder = createIngestStreamEncoder({ baselinePlayers });
        }
        recovery = { captureId: recoveryState.captureId, durableAck, resumedAck: resumed.ack,
          firstSeqAfterRestart: next, sameCapture: true, exactAckPlusOne: true, ingestProcessRestarted: true,
          oldEpoch: first.epoch, newEpoch: null, newEpochReset: null };
      }
    }
    const fixtureDuration = fixtureDurationMs, wallGameMs = gameDurationMs / timeScale, wallLaunchMs = launchWallMs, scenarioStart = performance.now();
    const work = states.map(async state => {
      const fixture = prepared.sources[state.templateIndex];
      for (let batchIndex = state === recoveryState ? 1 : 0; batchIndex < state.batches.length; batchIndex++) {
        const batch = state.batches[batchIndex];
        const roomOffset = rooms === 1 ? 0 : state.roomIndex / (rooms - 1) * wallLaunchMs;
        const batchOffset = batch.offsetMs / fixtureDuration * wallGameMs;
        const delay = scenarioStart + roomOffset + batchOffset - performance.now(); if (delay > 0) await wait(delay);
        const result = await uploadBatch(origin, state, batch, fixture, { fetchImpl: uploadFetch });
        recordUpload(result);
        if (state === recoveryState && batchIndex === 1) {
          recovery.newEpoch = result.epoch; recovery.newEpochReset = result.reset;
          if (recovery.oldEpoch === result.epoch || result.reset !== true) throw new Error('restart must begin a distinct reset epoch');
        }
        observedHttpReturnOrder.record({ roomIndex: state.roomIndex,
          sourceIndex: state.sourceIndex, batchIndex, captureId: state.captureId, ack: result.ack,
          returnedAt: new Date(result.returnedAt).toISOString() });
      }
    });
    // Optional hard kill of the ingest process while every capture is still
    // uploading: in-flight requests fail, clients re-query the durable ACK and
    // continue the same captures from ACK+1 after the restarted process recovers.
    const killer = killAtFraction > 0 ? (async () => {
      const killAt = scenarioStart + (windowMs > 0 ? windowMs : wallLaunchMs + wallGameMs) * killAtFraction;
      await wait(Math.max(0, killAt - performance.now()));
      const [metricsBefore, timingsBefore] = await Promise.all([ingest.call('metrics'), readDurableTimings(ingest)]);
      midRunSegments.push(metricsBefore); midRunDurableTimings.push(...timingsBefore);
      const acksBefore = states.reduce((sum, state) => sum + (state.ack ?? 0), 0), killedAt = performance.now();
      await ingest.terminate();
      ingest = new ChildRpc(script, 'ingest', { directory, token, port: ingestPort, websitePort }); await ingest.ready;
      const readyAt = performance.now(); await ingest.call('contexts', { contexts: roomContexts }); await ingest.call('startMetrics');
      midRunRestart = { killAtFraction, killedAtScenarioMs: Math.round(killedAt - scenarioStart),
        recoveryToReadyMs: Math.round(readyAt - killedAt), acknowledgedEventsBeforeKill: acksBefore,
        sameCaptures: true, ingestProcessRestarted: true };
    })() : null;
    await Promise.all(work); await killer;
    for (const state of states) {
      state.encoder?.close(); state.encoder = null; state.preencodedBatches = null;
    }
    await wait(30);
    while ((await website.call('drain')).processed > 0) {}
    const onlineEvents = await allRoomEvents(origin, token);
    const websiteProjection = await website.call('projection');
    const ingestLastCursor = onlineEvents.at(-1)?.cursor ?? 0;
    const workloadWallMs = performance.now() - workloadStartedAt;
    const acceptance = await durableAcceptanceOrder(ingest, roomContexts, stateByCapture);
    const [postRestartMetrics, postRestartDurableTimings] = await Promise.all([
      ingest.call('metrics'), readDurableTimings(ingest)]);
    const durableTimings = [...preRestartDurableTimings, ...midRunDurableTimings, ...postRestartDurableTimings];
    const ingestSegments = [...(preRestartMetrics ? [preRestartMetrics] : []), ...midRunSegments, postRestartMetrics];
    ingestMetrics = { segments: ingestSegments, aggregate: aggregateResourceSegments(ingestSegments) };
    const websiteMetrics = await website.call('metrics');
    const onlineByRoom = new Map();
    for (const event of onlineEvents) {
      const values = onlineByRoom.get(event.roomId) ?? [];
      values.push(event); onlineByRoom.set(event.roomId, values);
    }
    const correctness = roomContexts.map(room => {
      const expected = offlineReplay({ room, stateByCapture, prepared,
        acceptance: acceptance.byRoom.get(room.roomIndex) });
      const actual = onlineByRoom.get(room.context.roomId) ?? [];
      const comparison = compareRoomEvents(expected, actual);
      return { roomIndex: room.roomIndex, roomId: room.context.roomId, ...comparison,
        expectedDigest: undefined, actualDigest: undefined };
    });
    const completeCaptures = states.filter(state => state.ack === state.batches.at(-1).lastSeq).length;
    const completeRooms = roomContexts.filter(room => room.sources.every(source => {
      const state = stateByCapture.get(source.captureId);
      return state?.ack === state?.batches.at(-1).lastSeq;
    })).length;
    const uploadedEvents = uploadStats.uploadedEvents;
    const report = { schema: 'c9-capacity-v1', profile, startedAt, finishedAt: new Date().toISOString(),
      configuration: { rooms, sourcesPerRoom, launchWindowMs, gameDurationMs, timeScale,
        accelerated: timeScale !== 1, wallLaunchWindowMs: wallLaunchMs, wallGameDurationMs: wallGameMs,
        maximumEvents, forceRestart, killAtFraction, windowMs }, processes: { ingest: ingestMetrics, website: websiteMetrics },
      planning: { ...sharedPlan.statistics, preencoding: loadGenerator },
      metricWindow: 'after room/capture setup through replay and final website drain',
      load: { scenarioWallMs: workloadWallMs, expectedEvents, uploadedEvents, acknowledgedEvents: uploadedEvents,
        expectedFrameRequests: expectedFrames, logicalFrames: uploadStats.logicalFrames,
        frameRequests: uploadStats.frameRequests, requestBodyBytes: uploadStats.requestBodyBytes,
        ackLatency: distribution(ackLatencies), captures: states.length,
        completeCaptures, rooms, completeRooms,
        failures: uploadStats.failures, retries: uploadStats.retries },
      acceptanceOrderScope: 'durable control_records rowid order within each room',
      acceptanceOrder: { rooms: acceptance.summary, total: acceptance.total },
      observedHttpReturnOrder: observedHttpReturnOrder.summarize(acceptance.byRoom),
      recovery, midRunRestart, roomEventCount: onlineEvents.length,
      websiteProjection: { ...websiteProjection, ingestLastCursor, expectedApplicationCount: onlineEvents.length,
        passed: websiteProjection.cursor === ingestLastCursor && websiteProjection.applicationCount === onlineEvents.length },
      factToDurableRoomEvent: latencyReport(onlineEvents, stateByCapture, durableTimings), correctness,
      passed: correctness.every(value => value.equal) && uploadedEvents === expectedEvents
        && uploadStats.logicalFrames === expectedFrames && completeCaptures === states.length && completeRooms === rooms
        && websiteProjection.cursor === ingestLastCursor && websiteProjection.applicationCount === onlineEvents.length
        && (!forceRestart || recovery?.exactAckPlusOne === true && recovery.newEpochReset === true
          && recovery.oldEpoch !== recovery.newEpoch)
        && (!(killAtFraction > 0) || midRunRestart?.ingestProcessRestarted === true) };
    if (!report.passed) throw Object.assign(new Error('capacity correctness or recovery failed'), { report });
    return report;
  } catch (error) {
    if (error?.cause?.code === 'ECONNREFUSED') await Promise.race([
      Promise.all([ingest.exited, website.exited]), wait(250),
    ]);
    const detail = [ingest, website].filter(child => child.unexpectedExit || child.child.exitCode != null)
      .map(child => child.diagnostic()).join('; ');
    if (detail) error.message += `; ${detail}`;
    throw error;
  } finally {
    for (const state of states) state.encoder?.close();
    for (const child of [ingest, website]) {
      try { await child.close(); } catch { if (child.child.exitCode == null) await child.terminate().catch(() => {}); }
    }
  }
}

function parseArguments(args) {
  const options = { profile: 'all', timeScale: 1, maximumEvents: 64 };
  for (let index = 0; index < args.length; index++) {
    const key = args[index], value = args[++index];
    if (key === '--fixture') options.fixture = resolve(value);
    else if (key === '--output') options.output = resolve(value);
    else if (key === '--profile') options.profile = value;
    else if (key === '--time-scale') options.timeScale = Number(value);
    else if (key === '--maximum-events') options.maximumEvents = Number(value);
    else if (key === '--rooms') options.rooms = Number(value);
    else if (key === '--kill-at') options.killAtFraction = Number(value);
    else if (key === '--window-ms') options.windowMs = Number(value);
    else throw new Error(`unknown argument: ${key}`);
  }
  if (!options.fixture) throw new Error('--fixture is required');
  if (options.profile !== 'all' && !CAPACITY_PROFILES[options.profile]) throw new Error('unknown capacity profile');
  options.output ??= workPath('logs', 'optimization', 'round-20261026e', 'r4', 'capacity-run.json');
  return options;
}

export function requiresParentHeapReexec(heapLimitBytes = getHeapStatistics().heap_size_limit) {
  return heapLimitBytes < PARENT_HEAP_MINIMUM_BYTES;
}

async function runWithParentHeap() {
  const child = spawn(process.execPath, [`--max-old-space-size=${PARENT_HEAP_MIB}`, ...process.argv.slice(1)],
    { windowsHide: true, stdio: 'inherit' });
  const { code, signal } = await new Promise((accept, reject) => {
    child.once('error', reject);
    child.once('exit', (exitCode, exitSignal) => accept({ code: exitCode, signal: exitSignal }));
  });
  if (signal) throw new Error(`capacity parent terminated by ${signal}`);
  process.exitCode = code ?? 1;
}

async function main() {
  const child = process.argv.find(value => value.startsWith('--child='));
  if (child) {
    const encoded = process.argv.find(value => value.startsWith('--options='))?.slice(10);
    const options = JSON.parse(Buffer.from(encoded, 'base64url').toString());
    return child.slice(8) === 'website' ? websiteChild(options) : ingestChild(options);
  }
  if (requiresParentHeapReexec()) return runWithParentHeap();
  const options = parseArguments(process.argv.slice(2)), prepared = JSON.parse(await readFile(options.fixture, 'utf8'));
  const names = options.profile === 'all' ? Object.keys(CAPACITY_PROFILES) : [options.profile], reports = [];
  for (const name of names) reports.push(await runCapacityScenario({ prepared, profile: name, // failed runs still write the report
    ...CAPACITY_PROFILES[name], ...(options.rooms ? { rooms: options.rooms } : {}),
    ...(options.killAtFraction != null ? { killAtFraction: options.killAtFraction } : {}), windowMs: options.windowMs ?? 0,
    timeScale: options.timeScale, maximumEvents: options.maximumEvents,
    directory: join(dirname(options.output), name) }).catch(async error => {
    if (error.report) await mkdir(dirname(options.output), { recursive: true }).then(() => writeFile(options.output,
      JSON.stringify({ schema: 'c9-capacity-suite-v1', reports: [...reports, error.report] }, null, 2)));
    throw error; }));
  await mkdir(dirname(options.output), { recursive: true });
  await writeFile(options.output, JSON.stringify({ schema: 'c9-capacity-suite-v1', reports }, null, 2));
  console.log(JSON.stringify({ output: options.output, reports: reports.map(value => ({ profile: value.profile,
    passed: value.passed, roomEventCount: value.roomEventCount })) }));
}

if (pathToFileURL(resolve(process.argv[1] ?? '')).href === import.meta.url) await main();
