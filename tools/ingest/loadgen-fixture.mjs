import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workPath } from '../maintenance/work-root.mjs';

export const retainedKinds = new Set(('session_context role_changed perspective_changed game_state identity_observed '
  + 'player_registered player_name_observed player_names_restored game_started game_ended round_changed coverage_gap '
  + 'session_interrupted spectator_ended player_snapshot player_changed player_outcome combat_pairing combat_result '
  + 'public_combat_history public_combat_memory board_snapshot combat_start_protection recruitment_snapshot '
  + 'tavern_upgraded player_activity tavern_upgrade_affordability selection_snapshot selection_picked game_build_observed').split(' '));
const privateKinds = new Set(['selection_snapshot', 'selection_picked', 'tavern_upgrade_affordability', 'recruitment_snapshot']);
const contextKinds = new Set(['session_context', 'role_changed', 'perspective_changed']);
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const collectorProject = resolve(repoRoot, 'tools/battle-collector/src/Zoo.Collector.Replay/Zoo.Collector.Replay.csproj');

function run(command, argv, { cwd = repoRoot, logPath }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, argv, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.once('error', reject);
    child.once('exit', async code => {
      const output = Buffer.concat(chunks);
      await writeFile(logPath, output);
      if (code !== 0) reject(new Error(`${command} exited ${code}; see ${logPath}`));
      else resolveRun();
    });
  });
}

async function defaultCollectorFactory(outputRoot) {
  const artifacts = join(outputRoot, 'collector-artifacts');
  await mkdir(artifacts, { recursive: true });
  await run('dotnet', ['build', collectorProject, '-c', 'Release', '--artifacts-path', artifacts],
    { logPath: join(outputRoot, 'collector-build.log') });
  const dll = join(artifacts, 'bin', 'Zoo.Collector.Replay', 'release', 'Zoo.Collector.Replay.dll');
  return async ({ source, outputDir }) => {
    await mkdir(outputDir, { recursive: true });
    await run('dotnet', [dll, source.input.powerPath, '--out', outputDir],
      { logPath: join(outputDir, 'collector.log') });
    const text = await readFile(join(outputDir, 'events.jsonl'), 'utf8');
    return text.split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
  };
}

export function adaptCollectorEvents(rows, { captureId, source, gameUuid }) {
  const override = source.input.identityOverride;
  const retainPrivate = source.input.originalPerspectiveOwner != null
    && source.input.originalPerspectiveOwner === override.perspectiveOwner;
  let privateEventsRedacted = 0;
  const events = rows.filter(event => retainedKinds.has(event.kind)).map(event => ({
    seq: 0,
    kind: event.kind,
    gameRound: Number.isInteger(event.gameRound) && event.gameRound >= 1 ? event.gameRound : null,
    phase: ['hero_select', 'recruit', 'combat', 'complete'].includes(event.phase) ? event.phase : 'unknown',
    observedAt: event.observedAt,
    payload: structuredClone(event.data ?? {}),
    visibility: privateKinds.has(event.kind) ? 'owner_private' : 'public',
    subjectPlayerId: event.data?.playerId ?? event.data?.localPlayerId ?? null,
    evidence: { eventId: '', collectorEventId: event.eventId,
      collectorSequence: event.sequence, sourceOffset: event.offset ?? null, sourceId: event.sourceId,
      sourceLogTime: event.logTime ?? null,
      quality: event.data?.quality ?? 'current-core-observation',
      ownerPlayerId: event.data?.perspective?.localPlayerId ?? event.data?.localPlayerId ?? null },
  }));
  const visible = [];
  for (const event of events) {
    if (contextKinds.has(event.kind)) {
      Object.assign(event.payload, { gameUuid, localRole: override.role, role: override.role,
        localPlayerId: override.localPlayerId, perspectiveOwner: override.perspectiveOwner,
        isSpectating: override.role === 'spectator' });
      if (event.kind === 'role_changed') event.payload.after = override.role;
      if (event.kind === 'perspective_changed') {
        event.payload.after = override.perspectiveOwner;
        event.payload.watchedPlayerId = override.role === 'spectator' ? override.perspectiveOwner : null;
      }
    }
    if (event.kind === 'player_outcome' && event.payload.placementStatus === 'final'
        && !Object.hasOwn(event.payload, 'terminalEvidence') && !Object.hasOwn(event.payload, 'playState'))
      event.payload.playState = null;
    if (!retainPrivate) {
      if (privateKinds.has(event.kind) || event.visibility === 'owner_private') {
        privateEventsRedacted++;
        continue;
      } else {
        for (const field of ['friendlyBoard', 'opponentBoard', 'board', 'offered', 'selected']) delete event.payload[field];
      }
    }
    if (event.visibility === 'owner_private' && event.evidence.ownerPlayerId == null)
      event.evidence.ownerPlayerId = override.perspectiveOwner;
    visible.push(event);
  }
  visible.forEach((event, index) => {
    event.seq = index + 1;
    event.evidence.eventId = `${captureId}:${event.seq}`;
  });
  return { events: visible, retainPrivate, privateEventsRedacted };
}

function timeOfDayMillis(value) {
  const match = typeof value === 'string' && value.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|[+-]\d\d:\d\d)?$/u);
  if (!match) return null;
  const fraction = (match[4] ?? '').padEnd(3, '0').slice(0, 3);
  return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(fraction || 0);
}

export function eventTimeline(events) {
  const day = 24 * 60 * 60 * 1000;
  let first = null, previous = null, dayOffset = 0;
  return events.map(event => {
    const clock = event.evidence?.sourceLogTime ?? event.observedAt;
    const timeOnly = timeOfDayMillis(clock);
    let absolute = timeOnly;
    if (timeOnly != null) {
      absolute += dayOffset;
      if (previous != null && absolute < previous && previous - absolute > day / 2) {
        dayOffset += day; absolute += day;
      }
    } else {
      const parsed = Date.parse(clock);
      absolute = Number.isFinite(parsed) ? parsed : previous ?? first ?? 0;
    }
    if (previous != null && absolute < previous) absolute = previous;
    first ??= absolute; previous = absolute;
    return { offsetMs: absolute - first, event };
  });
}

export function batchTimeline(timeline, { maximumEvents = 64, maximumBytes = 512 * 1024, windowMs = 250 } = {}) {
  const batches = [];
  let current = [], bytes = 0, startedAt = 0;
  for (const item of timeline) {
    const size = Buffer.byteLength(JSON.stringify(item.event));
    if (current.length && (current.length >= maximumEvents || bytes + size > maximumBytes
      || item.offsetMs - startedAt > windowMs)) {
      batches.push({ offsetMs: current.at(-1).offsetMs, events: current.map(entry => entry.event) });
      current = []; bytes = 0;
    }
    if (!current.length) startedAt = item.offsetMs;
    current.push(item); bytes += size;
  }
  if (current.length) batches.push({ offsetMs: current.at(-1).offsetMs, events: current.map(entry => entry.event) });
  return batches;
}

function checkedScenario(manifest, scenarioId) {
  if (!Array.isArray(manifest?.rooms)) throw new Error('fixture manifest rooms are required');
  const scenario = manifest.rooms.find(room => room?.id === scenarioId);
  if (!scenario) throw new Error(`fixture scenario not found: ${scenarioId}`);
  if (!Array.isArray(scenario.sources) || !scenario.sources.length) throw new Error('fixture scenario sources are required');
  const sources = scenario.sources.map(value => {
    const source = { sourceId: value?.sourceId, seat: value?.seat, role: value?.role,
      perspectiveOwner: value?.perspectiveOwner, availability: structuredClone(value?.availability ?? []),
      input: { powerPath: value?.input?.powerPath, originalPerspectiveOwner: value?.input?.originalPerspectiveOwner,
        identityOverride: structuredClone(value?.input?.identityOverride) } };
    if (!source.sourceId || !source.input.powerPath || !source.input.identityOverride) throw new Error('fixture source input is incomplete');
    return source;
  });
  return { id: scenario.id, sources };
}

export async function prepareFixture({ manifestPath, scenarioId = 'standard-8-sources', outputRoot,
  collectorRunner } = {}) {
  if (!manifestPath) throw new Error('manifestPath is required');
  const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
  const scenario = checkedScenario(manifest, scenarioId);
  const root = resolve(outputRoot ?? workPath('runs', 'loadgen-fixtures', `${Date.now()}-${process.pid}`));
  await mkdir(root, { recursive: true });
  const collect = collectorRunner ?? await defaultCollectorFactory(root);
  const sources = [];
  for (const source of scenario.sources) {
    const outputDir = join(root, source.sourceId);
    const rows = await collect({ source, outputDir });
    const adapted = adaptCollectorEvents(rows, { captureId: source.sourceId, source,
      gameUuid: `simulation-${manifest.inputGame ?? scenario.id}` });
    const timeline = eventTimeline(adapted.events);
    sources.push({ sourceId: source.sourceId, seat: source.seat, role: source.role,
      perspectiveOwner: source.perspectiveOwner, availability: source.availability,
      retainPrivate: adapted.retainPrivate, privateEventsRedacted: adapted.privateEventsRedacted,
      events: timeline });
  }
  return { schema: 1, scenarioId: scenario.id, inputGame: manifest.inputGame ?? null, outputRoot: root,
    durationMs: Math.max(0, ...sources.map(source => source.events.at(-1)?.offsetMs ?? 0)), sources };
}
