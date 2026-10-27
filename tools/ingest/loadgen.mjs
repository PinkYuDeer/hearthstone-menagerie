#!/usr/bin/env node
/*
 * Small, repeatable ingest-v2 load generator.  The parent owns one isolated
 * ingest service and forks workers that behave like independent Agent
 * processes.  It intentionally uses synthetic public events unless --fixture
 * points at an anonymous JSON event list.
 */
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { randomBytes } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../maintenance/work-root.mjs';

const here = fileURLToPath(import.meta.url);
const integer = (value, fallback, min, max) => {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`invalid integer: ${value}`);
  return parsed;
};
function args(argv) {
  const out = { rooms: 10, sources: 8, viewers: 5, events: 8, workers: Math.min(4, cpus().length),
    mode: 'burst', spacingMs: 0, fixture: null, out: workPath('logs', 'optimization', 'round-20261026e', 'c9', `loadgen-${Date.now()}.json`) };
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
    else if (key === '--mode' && ['burst', 'staggered'].includes(value)) out.mode = value;
    else if (key === '--fixture') out.fixture = resolve(value);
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
function syntheticEvents(captureId, count, templates) {
  return Array.from({ length: count }, (_, index) => {
    const seq = index + 1, template = templates[index % templates.length] ?? {};
    return { seq, kind: 'player_snapshot', gameRound: template.gameRound ?? seq, phase: 'recruit', visibility: 'public',
      observedAt: new Date().toISOString(), subjectPlayerId: 1,
      payload: { roomLoadgen: true, value: template.payload?.value ?? seq },
      evidence: { eventId: `${captureId}:${seq}`, source: 'loadgen' } };
  });
}
async function loadTemplates(path) {
  if (!path) return [{}];
  const value = JSON.parse(await readFile(path, 'utf8'));
  const events = Array.isArray(value) ? value : value?.events;
  if (!Array.isArray(events) || !events.length) throw new Error('fixture must contain a non-empty events array');
  return events;
}
async function worker(config) {
  const metrics = { bytesUp: 0, bytesDown: 0, latencies: [], requests: 0, failures: 0, uploadedEvents: 0, rooms: 0 };
  const templates = await loadTemplates(config.fixture);
  for (const roomNumber of config.roomIds) {
    metrics.rooms++;
    const roomId = `load-room-${roomNumber}`;
    const sourceTasks = [];
    for (let source = 0; source < config.sources; source++) sourceTasks.push((async () => {
      const pairing = await request(config.origin, '/ingest/v2/pairings', {}, null, 'POST', metrics);
      await request(config.origin, '/internal/v2/pairings/confirm', { code: pairing.code, accountId: `load-${roomNumber}-${source}` }, config.internalToken, 'POST', metrics);
      const session = await request(config.origin, '/ingest/v2/sessions', { deviceToken: pairing.deviceToken }, null, 'POST', metrics);
      const captureId = `load-${roomNumber}-${source}`;
      await request(config.origin, '/ingest/v2/captures', { captureId, gameUuid: `game-${roomNumber}`, context: { roomId, gameType: 'normal', localRole: 'player' } }, session.sessionToken, 'POST', metrics);
      const events = syntheticEvents(captureId, config.events, templates);
      const frame = { schema: 2, captureId, firstSeq: 1, lastSeq: events.length, events };
      const result = await request(config.origin, `/ingest/v2/captures/${captureId}/frames`, frame, session.sessionToken, 'POST', metrics);
      if (result.ack !== events.length) throw new Error(`ack mismatch ${captureId}: ${result.ack}`);
      metrics.uploadedEvents += events.length;
      for (let viewer = 0; viewer < config.viewers; viewer++) await request(config.origin, '/ingest/v2/status', { captureId }, session.sessionToken, 'POST', metrics);
    })());
    await Promise.all(sourceTasks);
    if (config.mode === 'staggered' && config.spacingMs) await new Promise(done => setTimeout(done, config.spacingMs));
  }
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
      [`load-${roomNumber}-${source}`, { 1: player.id }]));
    return { webState: { state: 'in_room', roomId }, classification: 'player_primary',
      context: { roomId, roomRound: 1, gameUuid: `game-${roomNumber}`, revision: 1, active: true, players,
        bindings } };
  } });
  const origin = `http://127.0.0.1:${ingest.server.address().port}`;
  const startedAt = new Date().toISOString(), started = performance.now();
  const workers = Array.from({ length: Math.min(options.workers, options.rooms) }, (_, index) =>
    options.roomIds = Array.from({ length: options.rooms }, (_, room) => room).filter(room => room % Math.min(options.workers, options.rooms) === index));
  let results;
  try {
    results = await Promise.all(workers.map(roomIds => new Promise((resolveResult, reject) => {
      const child = fork(here, ['--worker'], { env: { ...process.env, ZOO_LOADGEN_CONFIG: JSON.stringify({ ...options, origin, internalToken, roomIds }) }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
      let stderr = ''; child.stderr?.on('data', chunk => { stderr += chunk; });
      child.once('message', message => resolveResult(message.metrics));
      child.once('error', reject); child.once('exit', code => { if (code && !child.killed) reject(new Error(`worker exited ${code}: ${stderr}`)); });
    })));
  } finally { await ingest.close(); }
  const aggregate = results.reduce((all, item) => { for (const key of ['bytesUp', 'bytesDown', 'requests', 'failures', 'uploadedEvents', 'rooms']) all[key] += item[key]; all.latencies.push(...item.latencies); return all; }, { bytesUp: 0, bytesDown: 0, requests: 0, failures: 0, uploadedEvents: 0, rooms: 0, latencies: [] });
  const { roomIds: _roomIds, worker: _worker, out: _out, ...reportOptions } = options;
  const report = { schema: 1, startedAt, endedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), options: reportOptions, metrics: { ...aggregate, latencyP50Ms: percentile(aggregate.latencies, .5), latencyP99Ms: percentile(aggregate.latencies, .99), latencyMaxMs: Number(Math.max(...aggregate.latencies, 0).toFixed(3)) } };
  await mkdir(dirname(options.out), { recursive: true }); await writeFile(options.out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
