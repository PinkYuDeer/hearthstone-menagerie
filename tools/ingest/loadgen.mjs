#!/usr/bin/env node
/*
 * Small, repeatable ingest-v2 load generator.  The parent owns one isolated
 * ingest service and forks workers that behave like independent Agent
 * processes. Without --fixture it keeps a small synthetic smoke mode. Fixture
 * mode reruns the Collector and sends a paced, Agent-compatible stream.
 */
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../maintenance/work-root.mjs';
import { batchTimeline, prepareFixture } from './loadgen-fixture.mjs';
import { createIngestStreamEncoder, streamHeaders } from './loadgen-stream.mjs';

const here = fileURLToPath(import.meta.url);
const integer = (value, fallback, min, max) => {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`invalid integer: ${value}`);
  return parsed;
};
function args(argv) {
  const out = { rooms: 10, sources: 8, viewers: 5, events: 8, workers: Math.min(4, cpus().length),
    mode: 'burst', spacingMs: 0, speed: 1, scenario: 'standard-8-sources', fixture: null, preparedFixture: null,
    out: workPath('logs', 'optimization', 'round-20261026e', 'c9', `loadgen-${Date.now()}.json`) };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i], value = argv[++i];
    if (key === '--worker') { out.worker = true; i--; continue; }
    if (value === undefined) throw new Error(`missing value for ${key}`);
    if (key === '--rooms') out.rooms = integer(value, out.rooms, 1, 10000);
    else if (key === '--sources') out.sources = integer(value, out.sources, 1, 16);
    else if (key === '--viewers') out.viewers = integer(value, out.viewers, 0, 32);
    else if (key === '--events') out.events = integer(value, out.events, 1, 1000);
    else if (key === '--workers') out.workers = integer(value, out.workers, 1, 64);
    else if (key === '--spacing-ms') out.spacingMs = integer(value, out.spacingMs, 0, 60000);
    else if (key === '--speed') {
      out.speed = Number(value);
      if (!Number.isFinite(out.speed) || out.speed <= 0 || out.speed > 10000) throw new Error(`invalid speed: ${value}`);
    }
    else if (key === '--scenario') out.scenario = value;
    else if (key === '--mode' && ['burst', 'staggered'].includes(value)) out.mode = value;
    else if (key === '--fixture') out.fixture = resolve(value);
    else if (key === '--prepared-fixture') out.preparedFixture = resolve(value);
    else if (key === '--out') out.out = resolve(value);
    else if (key !== '--help') throw new Error(`unknown option: ${key}`);
  }
  return out;
}
const jsonHeaders = { 'content-type': 'application/json' };
async function request(origin, path, body, token, method = 'POST', metrics) {
  metrics.requests++;
  const started = performance.now();
  const response = await fetch(origin + path, { method, headers: { ...jsonHeaders, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) });
  const text = await response.text();
  metrics.bytesUp += body == null || method === 'GET' ? 0 : Buffer.byteLength(JSON.stringify(body));
  metrics.bytesDown += Buffer.byteLength(text);
  metrics.latencies.push(performance.now() - started);
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { /* included in failure count below */ }
  if (!response.ok) throw new Error(`${method} ${path} HTTP ${response.status}: ${text.slice(0, 200)}`);
  return parsed;
}
async function requestBytes(origin, path, body, token, headers, metrics) {
  metrics.requests++;
  const started = performance.now();
  const response = await fetch(origin + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...headers }, body });
  const text = await response.text();
  metrics.bytesUp += body.length; metrics.requestBodyBytes += body.length;
  metrics.bytesDown += Buffer.byteLength(text);
  metrics.latencies.push(performance.now() - started);
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { /* included in failure below */ }
  if (!response.ok) throw new Error(`POST ${path} HTTP ${response.status}: ${text.slice(0, 200)}`);
  return parsed;
}
function syntheticEvents(captureId, count, templates) {
  return Array.from({ length: count }, (_, index) => {
    const seq = index + 1, template = templates[index % templates.length] ?? {};
    return { seq, kind: 'player_snapshot', gameRound: template.gameRound ?? seq, phase: 'recruit', visibility: 'public',
      observedAt: new Date().toISOString(), subjectPlayerId: 1,
      payload: { roomLoadgen: true, value: template.payload?.value ?? seq },
      evidence: { eventId: `${captureId}:${seq}`, source: 'loadgen' } };
  });
}
const delay = milliseconds => milliseconds > 0 ? new Promise(done => setTimeout(done, milliseconds)) : Promise.resolve();
async function worker(config) {
  const metrics = { bytesUp: 0, bytesDown: 0, requestBodyBytes: 0, latencies: [], requests: 0, failures: 0,
    uploadedEvents: 0, acknowledgedEvents: 0, rooms: 0 };
  const prepared = config.fixturePreparedPath ? JSON.parse(await readFile(config.fixturePreparedPath, 'utf8')) : null;
  async function runRoom(roomNumber) {
    if (config.mode === 'staggered' && config.spacingMs) await delay(roomNumber * config.spacingMs);
    metrics.rooms++;
    const roomId = `load-room-${roomNumber}`;
    const sourceTasks = [];
    for (let source = 0; source < config.sources; source++) sourceTasks.push((async () => {
      const fixtureSource = prepared?.sources[source];
      if (prepared && !fixtureSource) throw new Error(`fixture source ${source} is missing`);
      const pairing = await request(config.origin, '/ingest/v2/pairings', {}, null, 'POST', metrics);
      await request(config.origin, '/internal/v2/pairings/confirm', { code: pairing.code, accountId: `load-${roomNumber}-${source}` }, config.internalToken, 'POST', metrics);
      const session = await request(config.origin, '/ingest/v2/sessions', { deviceToken: pairing.deviceToken }, null, 'POST', metrics);
      const captureId = `load-${roomNumber}-${source}`;
      await request(config.origin, '/ingest/v2/captures', { captureId, gameUuid: `game-${roomNumber}`,
        context: { roomId, gameType: 'normal', localRole: fixtureSource?.role ?? 'player' } }, session.sessionToken, 'POST', metrics);
      if (fixtureSource) {
        const timeline = fixtureSource.events.map(({ offsetMs, event }, index) => ({ offsetMs, event: { ...structuredClone(event),
          seq: index + 1, evidence: { ...structuredClone(event.evidence), eventId: `${captureId}:${index + 1}` } } }));
        const batches = batchTimeline(timeline), encoder = createIngestStreamEncoder();
        const started = performance.now();
        try {
          for (const batch of batches) {
            await delay(Math.max(0, batch.offsetMs / config.speed - (performance.now() - started)));
            const encoded = await encoder.encode({ captureId, firstSeq: batch.events[0].seq, events: batch.events });
            const result = await requestBytes(config.origin, `/ingest/v2/captures/${captureId}/frames`, encoded.body,
              session.sessionToken, streamHeaders(encoded), metrics);
            const expected = batch.events.at(-1).seq;
            if (result.ack !== expected) throw new Error(`ack mismatch ${captureId}: expected ${expected}, got ${result.ack}`);
            metrics.acknowledgedEvents += batch.events.length;
          }
        } finally { encoder.close(); }
        metrics.uploadedEvents += timeline.length;
      } else {
        const events = syntheticEvents(captureId, config.events, [{}]);
        const frame = { schema: 2, captureId, firstSeq: 1, lastSeq: events.length, events };
        const result = await request(config.origin, `/ingest/v2/captures/${captureId}/frames`, frame, session.sessionToken, 'POST', metrics);
        if (result.ack !== events.length) throw new Error(`ack mismatch ${captureId}: ${result.ack}`);
        metrics.uploadedEvents += events.length; metrics.acknowledgedEvents += result.ack;
        for (let viewer = 0; viewer < config.viewers; viewer++)
          await request(config.origin, '/ingest/v2/status', { captureId }, session.sessionToken, 'POST', metrics);
      }
    })());
    await Promise.all(sourceTasks);
  }
  await Promise.all(config.roomIds.map(runRoom));
  if (process.send) process.send({ metrics }, () => process.disconnect());
}
function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), index = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1);
  return Number(sorted[index].toFixed(3));
}
async function main() {
  const options = args(process.argv.slice(2));
  if (options.worker) { await worker(JSON.parse(process.env.ZOO_LOADGEN_CONFIG)); return; }
  if (options.fixture && options.preparedFixture) throw new Error('--fixture and --prepared-fixture are mutually exclusive');
  let fixturePreparedPath = null, fixturePreparation = null, fixtureSourceCounts = null;
  if (options.fixture || options.preparedFixture) {
    const outputRoot = join(dirname(options.out), `fixture-${Date.now()}-${process.pid}`);
    const prepared = options.preparedFixture ? JSON.parse(await readFile(options.preparedFixture, 'utf8'))
      : await prepareFixture({ manifestPath: options.fixture, scenarioId: options.scenario, outputRoot });
    fixturePreparedPath = options.preparedFixture ?? join(outputRoot, 'prepared.json');
    if (!options.preparedFixture) await writeFile(fixturePreparedPath, JSON.stringify(prepared));
    fixturePreparation = { scenarioId: prepared.scenarioId, sourceCount: prepared.sources.length,
      eventCount: prepared.sources.reduce((count, source) => count + source.events.length, 0),
      durationMs: prepared.durationMs, outputRoot: prepared.outputRoot };
    fixtureSourceCounts = prepared.sources.map(source => source.events.length);
    if (options.sources > prepared.sources.length)
      throw new Error(`requested ${options.sources} sources but fixture has ${prepared.sources.length}`);
  }
  const internalToken = randomBytes(32).toString('hex');
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: internalToken, ZOO_INGEST_HOST: '127.0.0.1', ZOO_INGEST_PORT: '4191' }), databasePath: ':memory:', port: 0 };
  const ingest = await startIngest({ config, resolveCapture: async input => {
    const roomId = input.context?.roomId ?? 'load-room';
    const roomNumber = Number(roomId.replace(/^load-room-/, '')) || 0;
    const players = Array.from({ length: options.sources }, (_, source) => ({
      id: `load-${roomNumber}-${source}`, gamePlayerId: source + 1,
      accountId: `load-${roomNumber}-${source}`, fullBattleTag: `Load${roomNumber}-${source}#1000`,
    }));
    const bindings = Object.fromEntries(players.map((player, source) =>
      [`load-${roomNumber}-${source}`, { [source + 1]: player.id }]));
    return { webState: { state: 'in_room', roomId }, classification: 'player_primary',
      context: { roomId, roomRound: 1, gameUuid: `game-${roomNumber}`, revision: 1, active: true, players,
        bindings } };
  } });
  const origin = `http://127.0.0.1:${ingest.server.address().port}`;
  const startedAt = new Date().toISOString(), started = performance.now();
  const workers = Array.from({ length: Math.min(options.workers, options.rooms) }, (_, index) =>
    options.roomIds = Array.from({ length: options.rooms }, (_, room) => room).filter(room => room % Math.min(options.workers, options.rooms) === index));
  let results, localProjection;
  try {
    results = await Promise.all(workers.map(roomIds => new Promise((resolveResult, reject) => {
      const child = fork(here, ['--worker'], { env: { ...process.env, ZOO_LOADGEN_CONFIG: JSON.stringify({ ...options,
        fixturePreparedPath, origin, internalToken, roomIds }) }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
      let stderr = ''; child.stderr?.on('data', chunk => { stderr += chunk; });
      child.once('message', message => resolveResult(message.metrics));
      child.once('error', reject); child.once('exit', code => { if (code && !child.killed) reject(new Error(`worker exited ${code}: ${stderr}`)); });
    })));
    const captures = ingest.store.listCaptures();
    const captureAcks = captures.map(capture => {
      const source = Number(capture.captureId.match(/-(\d+)$/u)?.[1]);
      const expected = fixtureSourceCounts?.[source] ?? options.events;
      return { captureId: capture.captureId, ack: capture.ack, expected, complete: capture.ack === expected };
    });
    localProjection = { roomEventCount: ingest.store.readRoomEvents({ limit: 1000 }).length,
      captureCount: captures.length, fullyAcknowledgedCaptures: captureAcks.filter(value => value.complete).length,
      incompleteCaptures: captureAcks.filter(value => !value.complete) };
  } finally { await ingest.close(); }
  const aggregate = results.reduce((all, item) => { for (const key of ['bytesUp', 'bytesDown', 'requestBodyBytes',
    'requests', 'failures', 'uploadedEvents', 'acknowledgedEvents', 'rooms']) all[key] += item[key];
  all.latencies.push(...item.latencies); return all; }, { bytesUp: 0, bytesDown: 0, requestBodyBytes: 0,
    requests: 0, failures: 0, uploadedEvents: 0, acknowledgedEvents: 0, rooms: 0, latencies: [] });
  const { roomIds: _roomIds, worker: _worker, out: _out, ...reportOptions } = options;
  const report = { schema: 1, startedAt, endedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started),
    options: reportOptions, ...(fixturePreparation ? { fixturePreparation } : {}), localProjection,
    transport: { codec: fixturePreparedPath ? 'br-stream-v1' : 'json',
      stateEncoding: fixturePreparedPath ? 'state-delta-v1' : null, requestBodyBytes: aggregate.requestBodyBytes,
      acknowledgedEvents: aggregate.acknowledgedEvents, eventCount: aggregate.uploadedEvents },
    metrics: { ...aggregate, latencyP50Ms: percentile(aggregate.latencies, .5), latencyP99Ms: percentile(aggregate.latencies, .99),
      latencyMaxMs: Number(Math.max(...aggregate.latencies, 0).toFixed(3)) } };
  await mkdir(dirname(options.out), { recursive: true }); await writeFile(options.out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
