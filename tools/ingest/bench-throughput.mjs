#!/usr/bin/env node
/**
 * In-process ingest throughput benchmark. Feeds one or more rooms of a
 * prepared real-derived fixture straight into store + SourceReducer +
 * RoomConsumer (no HTTP) in fixture timeline order, and reports per-frame
 * CPU by phase. Used to decide whether a C9 tier can run in real time.
 *
 *   node tools/ingest/bench-throughput.mjs --fixture <prepared.json> [--rooms 1]
 *     [--db <path|:memory:>] [--output <report.json>]
 */
import { readFileSync, writeFileSync, rmSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { createOracleRoomContext } from './c9-oracle.mjs';
import { batchTimeline } from './loadgen-fixture.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]?.startsWith('--') ? true : all[index + 1] ?? true]);
  return pairs;
}, []));
if (!args.fixture) { console.error('--fixture is required'); process.exit(2); }
const rooms = Number(args.rooms ?? 1), dbPath = args.db ?? ':memory:';
if (dbPath !== ':memory:') { mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix); }

const prepared = JSON.parse(readFileSync(args.fixture, "utf8"));
globalThis.gc?.();
const heapFixtureMB = Math.round(process.memoryUsage().heapUsed / 1048576);
const phases = { sourceReducer: [], appendTotal: [], roomUpdate: [], roomSeal: [], roomCommit: [], acceptTotal: [] };
const now = () => performance.now();

let sourceTime = 0;
const sourceFactory = options => {
  const reducer = createSourceReducer(options);
  const applyBatch = reducer.applyBatch;
  reducer.applyBatch = (...input) => { const t = now(); try { return applyBatch(...input); } finally { sourceTime += now() - t; } };
  return reducer;
};
const store = createIngestStore({ path: dbPath, sourceFactory, reducerVersion: 'bench' });
let commitTime = 0;
const commitRoomSeal = store.commitRoomSeal;
store.commitRoomSeal = input => { const t = now(); try { return commitRoomSeal(input); } finally { commitTime += now() - t; } };
const consumer = createRoomConsumer(store);

const timeline = [];
for (let room = 0; room < rooms; room++) {
  const roomId = `bench-room-${room}`, gameUuid = `bench-game-${room}`;
  const captureId = (_s, index) => `bench-r${room}-s${index}`;
  const context = createOracleRoomContext({ roomId, gameUuid, sources: prepared.sources,
    captureIdForSource: captureId, accountIdForSource: (_s, index) => `bench-a${room}-${index}` });
  store.putRoomContext(roomId, context);
  prepared.sources.forEach((source, index) => {
    const seat = source.seat ?? index + 1, id = captureId(source, index);
    store.createCapture({ captureId: id, accountId: `bench-a${room}-${index}`, gameUuid, context,
      sourceContext: { gameUuid, gameType: 'normal', localRole: source.role ?? 'player', localPlayerId: seat,
        perspectiveOwner: source.perspectiveOwner ?? seat }, classification: 'player_primary' });
    let seq = 1;
    for (const batch of batchTimeline(source.events, { maximumEvents: 64, windowMs: 250 })) {
      const events = batch.events.map(original => {
        // Rebind context events to this bench room's game, as the C9 driver
        // does; otherwise every source is isolated for game_uuid_mismatch and
        // RoomAggregator does almost no work.
        const contextual = ['session_context', 'role_changed', 'perspective_changed'].includes(original.kind);
        const payload = contextual ? { ...original.payload, gameUuid, gameType: 'normal', localRole: source.role ?? 'player',
          localPlayerId: seat, perspectiveOwner: source.perspectiveOwner ?? seat } : original.payload;
        const event = { ...original, payload, seq: seq++, evidence: { ...(original.evidence ?? {}), eventId: `${id}:${seq - 1}` } };
        if (event.visibility === 'owner_private') event.evidence.ownerPlayerId ??= seat;
        return event;
      });
      timeline.push({ offsetMs: batch.offsetMs, captureId: id,
        frame: { firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } });
    }
  });
}
timeline.sort((a, b) => a.offsetMs - b.offsetMs || a.captureId.localeCompare(b.captureId));

globalThis.gc?.();
const heapBeforeMB = Math.round(process.memoryUsage().heapUsed / 1048576);
const started = now(), cpu0 = process.cpuUsage();
let events = 0;
// --batch N commits N frames per transaction, like the gateway's 25 ms group
// commit under load (1000 real-time rooms ≈ 27 frames per 25 ms window).
const frameLimit = Number(args.frames ?? Infinity), batchSize = Math.max(1, Number(args.batch ?? 1));
const selected = timeline.slice(0, frameLimit), selectedCount = selected.length;
const framesPerRoom = timeline.length / rooms;
timeline.length = 0;
for (let index = 0; index < selected.length; index += batchSize) {
  const group = selected.slice(index, index + batchSize);
  sourceTime = 0; commitTime = 0;
  let t = now();
  const results = store.appendFramesBatch(group.map(item => ({ captureId: item.captureId, frame: item.frame })));
  for (const result of results) if (result.error) throw result.error;
  phases.appendTotal.push((now() - t) / group.length); phases.sourceReducer.push(sourceTime / group.length);
  t = now();
  for (const item of group) { consumer.accept(item.captureId); events += item.frame.events.length; }
  // Drop processed frames so retained memory reflects ingest state only.
  for (let i = index; i < index + group.length; i++) selected[i] = null;
  phases.acceptTotal.push((now() - t) / group.length); phases.roomCommit.push(commitTime / group.length);
}
const wallMs = now() - started, cpu = process.cpuUsage(cpu0);
const stats = values => { const s = [...values].sort((a, b) => a - b), sum = s.reduce((a, b) => a + b, 0);
  const at = q => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  return { mean: +(sum / s.length).toFixed(3), p50: +at(0.5).toFixed(3), p99: +at(0.99).toFixed(3),
    max: +(s.at(-1) ?? 0).toFixed(3), totalMs: +sum.toFixed(1) }; };
const report = { fixture: args.fixture, rooms, batchSize, frames: selectedCount, events, wallMs: +wallMs.toFixed(1),
  cpuMs: +((cpu.user + cpu.system) / 1000).toFixed(1), framesPerSecond: +(selectedCount / wallMs * 1000).toFixed(1),
  eventsPerSecond: +(events / wallMs * 1000).toFixed(1),
  realtimeRoomsSupported: +((selectedCount / wallMs * 1000) / (framesPerRoom / (prepared.durationMs / 1000))).toFixed(1),
  phases: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, stats(v)])),
  databaseBytes: dbPath === ':memory:' ? null : ['', '-wal'].reduce((n, s) => n + (existsSync(dbPath + s) ? statSync(dbPath + s).size : 0), 0),
  roomEvents: store.readRoomEvents({ cursor: 0, limit: 1000 }).length,
  memory: (() => { globalThis.gc?.(); const m = process.memoryUsage(); return { rssMB: Math.round(m.rss / 1048576), heapUsedMB: Math.round(m.heapUsed / 1048576), heapFixtureMB, heapBeforeMB }; })() };
store.close();
const text = JSON.stringify(report, null, 2);
if (args.output) { mkdirSync(dirname(resolve(args.output)), { recursive: true }); writeFileSync(args.output, text); }
console.log(text);
