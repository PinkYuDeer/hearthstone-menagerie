#!/usr/bin/env node
/** Read-only raw-log replay inspection. Runtime outputs remain private and ignored. */
import { resolve, relative, isAbsolute, join } from 'node:path';
import { readFile, writeFile, readdir, mkdir, realpath, open, mkdtemp } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { indexLog, renderLines, lobbyFromPower } from '#scripts/dev/log-feeder/log-source.mjs';
import { startAgent, authorizeAgent, agentRequest } from '#scripts/dev/log-feeder/agent.mjs';
import * as layout from '#server/paths.mjs';
import { canonicalJson } from '#server/protocol/documents.mjs';
import { createServer } from '#server/server.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { snapshotClockPatch } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { normalizeGameType } from '#server/ingest/service/classification.mjs';
import { productionAnimalKeys } from '#server/engine/rules/bootstrap.mjs';
import { rounds as roundWindow } from '#server/engine/rules/shared/windows.mjs';
// This developer replay owns a disposable synthetic room, not an animal registry.
import { orderedReplayAnimals, replayGodAnimal } from '#test/server/replay/fixtures/animal-scenarios.mjs';

const outputRoot = layout.logPath('rules/replay');
const inside = (root, path) => {
  const child = relative(resolve(root), resolve(path));
  return child === '' || !isAbsolute(child) && child !== '..' && !child.startsWith('../') && !child.startsWith('..\\');
};
export function parseReplayArguments(argv) {
  const options = { limit: null, discover: false, out: resolve(outputRoot, 'current'),
    input: layout.dataPath('raw/raw-logs'), repeat: 2, game: null, jobs: 1, latency: false, restartAgent: false,
    agent: layout.buildPath('bin/Agent/Release/net10.0/Zoo.Agent.exe'),
    bridge: layout.buildPath('bin/ReplayIdentityBridge/Release/net10.0/ReplayIdentityBridge.exe') };
  const names = { '--limit': 'limit', '--out': 'out', '--input': 'input', '--repeat': 'repeat', '--jobs': 'jobs',
    '--game': 'game', '--agent': 'agent', '--bridge': 'bridge' };
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--discover') { options.discover = true; continue; }
    if (argv[index] === '--latency') { options.latency = true; continue; }
    if (argv[index] === '--restart-agent') { options.restartAgent = true; continue; }
    const name = names[argv[index]];
    if (!name || argv[index + 1] === undefined) throw new Error(`未知或缺值参数：${argv[index]}`);
    const raw = argv[++index];
    options[name] = ['limit', 'repeat', 'jobs'].includes(name) ? Number(raw) : name === 'game' ? raw : resolve(raw);
  }
  if (options.limit !== null && (!Number.isSafeInteger(options.limit) || options.limit < 1)) throw new Error('--limit 必须为正整数');
  if (![1, 2].includes(options.repeat)) throw new Error('--repeat 必须为 1 或 2');
  if (!Number.isSafeInteger(options.jobs) || options.jobs < 1 || options.jobs > 16) throw new Error('--jobs 必须为 1–16');
  if (!inside(outputRoot, options.out)) throw new Error('--out 必须位于 logs/rules/replay 内');
  if (!inside(layout.dataPath('raw/raw-logs'), options.input)) throw new Error('--input 必须位于 data/raw/raw-logs 内');
  if (![options.agent, options.bridge].every(path => inside(layout.repositoryRoot, path)))
    throw new Error('回放可执行文件必须位于 beta 内');
  return options;
}

export function scanPowerGames(buffer) {
  const games = [];
  let start = 0, pending = [], current = null;
  while (start < buffer.length) {
    const newline = buffer.indexOf(10, start), end = newline < 0 ? buffer.length : newline + 1;
    const text = buffer.toString('utf8', start, end);
    if (!current && text.includes('GameState.DebugPrintGame()')) pending.push(buffer.subarray(start, end));
    if (/GameState\.DebugPrintPower\(\).*\bCREATE_GAME\b/.test(text)) {
      if (current) { current.end = start; games.push(current); }
      current = { start, end: buffer.length, header: Buffer.concat(pending) };
      pending = [];
    }
    start = end;
  }
  if (current) games.push(current);
  return games;
}

const stableSort = rows => rows.toSorted((a, b) => {
  const left = canonicalJson(a), right = canonicalJson(b);
  return left < right ? -1 : left > right ? 1 : 0;
});
function summaryRow(kind, key, outcome) {
  let value = outcome.state === 'known' ? outcome.value : null;
  // The production clock includes the witnessing transport event id. Retain
  // round/phase as its semantic value; provenance remains in private snapshots.
  if ((kind === 'game.clock' || kind === 'game.terminal' && key.kind === 'clock') && value)
    value = { gameRound: value.gameRound, phase: value.phase };
  return { kind, key, state: outcome.state, value, ...(outcome.reason ? { reason: outcome.reason } : {}) };
}
function coordinateValues(spec, name, players, rounds) {
  if (spec.type === 'player') return players;
  if (name === 'gameRound') return rounds;
  if (spec.type === 'enum') return spec.options;
  if (spec.type === 'array' && spec.items?.type === 'enum') return spec.items.options.map(value => [value]);
  return null;
}
export function summarizeFacts(facts, { players, rounds }) {
  players = [...players].sort();
  rounds = [...new Set(rounds)].sort((a, b) => a - b);
  const rows = [];
  for (const fact of facts.definitions) {
    const fields = fact.manual?.fields.key;
    const coordinates = fields ? Object.entries(fields).map(([name, spec]) =>
      [name, coordinateValues(spec, name, players, rounds)]) : null;
    if (coordinates?.every(([, values]) => values !== null)) {
      let keys = [{}];
      for (const [name, values] of coordinates) keys = keys.flatMap(key => values.map(value => ({ ...key, [name]: value })));
      for (const key of keys) rows.push(summaryRow(fact.kind, key, facts.get(fact.kind, key)));
      continue;
    }
    if (!fields && fact.scope === 'player') {
      for (const playerId of players) rows.push(summaryRow(fact.kind, { playerId }, facts.get(fact.kind, { playerId })));
      continue;
    }
    if (!fields && fact.scope === 'turnPlayer') {
      for (const playerId of players) for (const gameRound of rounds) {
        const key = { playerId, gameRound };
        rows.push(summaryRow(fact.kind, key, facts.get(fact.kind, key)));
      }
      continue;
    }
    for (const gameRound of rounds) {
      const outcome = facts.observe(fact.kind, roundWindow([gameRound]), {});
      if (!outcome.items?.length) {
        for (const playerId of players) rows.push(summaryRow(fact.kind, { playerId, gameRound }, outcome));
      } else for (const item of outcome.items) {
        rows.push(summaryRow(fact.kind, item.refs?.[0]?.key ?? { gameRound }, item));
      }
    }
  }
  return stableSort([...new Map(rows.map(row => [canonicalJson(row), row])).values()]);
}

const uniqueKnownValues = (rows, kind) => {
  const values = new Map();
  for (const row of rows) {
    if (row.kind !== kind || row.state !== 'known' || typeof row.key.playerId !== 'string') continue;
    const previous = values.get(row.key.playerId);
    values.set(row.key.playerId, previous === undefined || previous === row.value ? row.value : null);
  }
  return values;
};
const rowPlayers = key => [key.playerId, key.victimId].filter(id => typeof id === 'string');

/**
 * A cell is not applicable only when independent evidence proves it cannot exist:
 * a fact with no ingest source, a seat with no bound player, a round after the player's
 * known elimination, or a kill cell before the victim's known elimination round. Unproven
 * cells stay missing, so a broken elimination reader moves cells into "missing" instead of hiding them.
 */
function notApplicableReason(row, { manualOnly, unbound, eliminated, placements }) {
  if (row.state !== 'unknown') return null;
  if (manualOnly.has(row.kind)) return 'manual_only';
  const players = rowPlayers(row.key);
  if (players.some(id => unbound.has(id))) return 'unbound_seat';
  if (row.kind === 'eliminationRound' && placements.get(row.key.playerId) === 1) return 'survivor';
  const round = row.key.gameRound;
  if (!Number.isSafeInteger(round)) return null;
  if (players.some(id => Number.isSafeInteger(eliminated.get(id)) && round > eliminated.get(id))) return 'after_elimination';
  const victim = row.key.victimId;
  if (typeof victim !== 'string') return null;
  if (placements.get(victim) === 1) return 'survivor';
  if (Number.isSafeInteger(eliminated.get(victim)) && round < eliminated.get(victim)) return 'before_elimination';
  return null;
}

export function classifyApplicability(rows, { unboundPlayers = [], manualOnlyKinds = [] } = {}) {
  const context = { manualOnly: new Set(manualOnlyKinds), unbound: new Set(unboundPlayers),
    eliminated: uniqueKnownValues(rows, 'eliminationRound'), placements: uniqueKnownValues(rows, 'placement.final') };
  return rows.map(row => {
    const reason = notApplicableReason(row, context);
    return reason ? { ...row, notApplicable: reason } : row;
  });
}

const emptyCounts = () => ({ known: 0, notApplicable: 0, missing: 0, conflict: 0 });
export const factBucket = row => {
  if (row.state === 'known' || row.state === 'conflict') return row.state;
  return row.notApplicable ? 'notApplicable' : 'missing';
};
export function countFacts(rows) {
  const total = emptyCounts(), byKind = {};
  for (const row of rows) {
    const bucket = factBucket(row);
    total[bucket]++;
    byKind[row.kind] ??= emptyCounts();
    byKind[row.kind][bucket]++;
  }
  const kinds = Object.keys(byKind).sort();
  return { total, byKind: Object.fromEntries(kinds.map(kind => [kind, byKind[kind]])) };
}
export function addCounts(target, counts) {
  for (const [bucket, value] of Object.entries(counts)) target[bucket] = (target[bucket] ?? 0) + value;
  return target;
}

export function canonicalSummary(value) {
  const normalize = (child, field) => {
    if (Array.isArray(child)) {
      const rows = child.map(entry => {
        if (field === 'games') {
          const { ack: _ack, ...semantic } = entry;
          return normalize(semantic, null);
        }
        return normalize(entry, null);
      });
      return ['facts', 'games'].includes(field) ? stableSort(rows) : rows;
    }
    if (!child || typeof child !== 'object') return child;
    return Object.fromEntries(Object.entries(child).map(([key, entry]) => [key, normalize(entry, key)]));
  };
  return canonicalJson(normalize(value, null)) + '\n';
}

export function summarizeRoundCoverage(rounds, completeMarker) {
  const observedRounds = [...new Set(rounds)].filter(round => Number.isSafeInteger(round) && round >= 1).sort((a, b) => a - b);
  const fromRound = observedRounds[0] ?? null, throughRound = observedRounds.at(-1) ?? null;
  const missingRounds = throughRound === null ? [] : Array.from({ length: throughRound }, (_, index) => index + 1)
    .filter(round => !observedRounds.includes(round));
  return { observedRounds, fromRound, throughRound, missingRounds,
    missing: [...(!observedRounds.length || missingRounds.length ? ['fragment_round_coverage'] : []),
      ...(!completeMarker ? ['complete_marker_missing'] : [])] };
}

export function replayGameTypeReasons(raw) {
  const kind = normalizeGameType(raw);
  return kind === 'unknown' ? ['game_type_missing'] : ['normal', 'friendly'].includes(kind) ? [] : [kind];
}

export function replayInputComplete(status, { path, bytes }) {
  return !status.lastError && status.pendingFrames === 0 && status.ingestV2Ack > 0
    && status.sources?.some(row => row.sourceKind === 'semantic-power-log'
      && resolve(row.path).toLowerCase() === resolve(path).toLowerCase() && Number(row.spooledOffset) === bytes);
}
export function replaySealComplete(snapshot, captures, ack) {
  if (!snapshot?.sources?.length || !captures.length || !captures.some(capture => capture.ack === ack)) return false;
  return captures.every(capture => snapshot.sourceWatermarks[capture.captureId] === capture.ack
    && snapshot.sources.some(source => source.sourceId === capture.captureId && source.throughSeq === capture.ack));
}

export function projectReplaySnapshot(input, snapshot, repository = createObservationRepository()) {
  const room = structuredClone(input), sources = repository.begin();
  const apply = patch => {
    for (const [path, value] of Object.entries(patch)) {
      const parts = path.split('.'), leaf = parts.pop();
      const target = parts.reduce((parent, key) => parent[key] ??= {}, room);
      target[leaf] = value;
    }
  };
  apply(acceptIngestSnapshot(room, snapshot, { at: '2026-11-11T00:00:00.000Z',
    id: () => 'replay-admission', observationSources: sources }).patch);
  apply(snapshotClockPatch(room, snapshot).patch);
  apply(finalizeSnapshotSourceInputs(room, sources));
  room.observationInputs = resolveObservationInputs(room, room.current, room.meta?.gameNumber, sources);
  sources.commit();
  return room;
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function privateDirectory(path) {
  if (!inside(outputRoot, path)) throw new Error('output_outside_replay');
  await mkdir(path, { recursive: true });
  if (!inside(await realpath(outputRoot), await realpath(path))) throw new Error('output_link_outside_replay');
  return path;
}
async function discoverGames(options) {
  const games = [], sources = [];
  const root = await realpath(options.input);
  if (!inside(await realpath(layout.dataPath('raw/raw-logs')), root)) throw new Error('input_link_outside_raw_logs');
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !/-power(?:_old|\.dedup)?\.log$/i.test(entry.name)) continue;
    const file = join(root, entry.name), bytes = await readFile(file), sourceHash = digest(bytes);
    const discovered = scanPowerGames(bytes);
    sources.push({ hash: sourceHash, bytes: bytes.length, games: discovered.length,
      ...(!discovered.length ? { reason: 'authoritative_create_game_missing' } : {}) });
    for (const game of discovered) {
      const body = bytes.subarray(game.start, game.end), text = body.toString('utf8');
      const tag = /PlayerName=(.{1,40}#[0-9]{4,10})\r?$/mu.exec(text)?.[1] ?? null;
      const headerText = game.header.toString('utf8');
      const log = indexLog(Buffer.concat([game.header, body]));
      const lobby = lobbyFromPower(log, tag);
      // Metadata before the first CREATE_GAME belongs only to that first game;
      // never let a previous game's header classify a later physical game.
      const type = /GameState\.DebugPrintGame\(\) - GameType=([^\r\n]+)/.exec(text)?.[1]
        ?? /GameState\.DebugPrintGame\(\) - GameType=([^\r\n]+)/.exec(headerText)?.[1] ?? null;
      const reasons = [!tag && 'local_battletag_missing', !lobby && 'local_account_anchor_missing',
        ...replayGameTypeReasons(type)].filter(Boolean);
      games.push({ key: `${sourceHash}:${game.start}`, sourceHash, file, start: game.start, end: game.end,
        header: game.header, bytes: body.length, gameType: type, tag, lobby, reasons,
        completeMarker: /tag=STATE value=COMPLETE/.test(text) });
    }
  }
  let selected = games;
  if (options.game) selected = games.filter(game => game.key === options.game);
  if (options.game && !selected.length) throw new Error('requested_game_missing');
  if (options.limit) selected = selected.slice(0, options.limit);
  return { sources, games: selected };
}
const publicGame = game => ({ key: game.key, sourceHash: game.sourceHash, offset: game.start, end: game.end,
  bytes: game.bytes, gameType: game.gameType, completeMarker: game.completeMarker, missing: game.reasons });

function prepareReplayRoom(engine, game) {
  const judge = engine.createSession({ name: 'ReplayJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'private raw-log replay', plannedRounds: 1 });
  const identity = game.lobby.observation;
  const own = identity.players.find(player => player.account?.hi === identity.account.hi
    && player.account?.lo === identity.account.lo);
  if (!own || own.name !== identity.battleTag) throw new Error('local_account_anchor_disagrees');
  const ownId = own.playerId;
  const names = identity.players.toSorted((a, b) => a.playerId - b.playerId).map(player => player.name);
  for (let seat = 1; seat <= 8; seat++) {
    const actor = engine.createSession({ name: names[seat - 1] ?? `ReplayUnknown${seat}#1001`, role: 'player' });
    engine.action(room.id, actor.token, { type: 'join', seat, revision: engine.roomRevision(room.id) });
  }
  const act = (type, fields = {}) => engine.action(room.id, judge.token,
    { type, ...fields, revision: engine.roomRevision(room.id) });
  act('start_beta_test');
  act('draw');
  act('advance');
  act('choose_god_role', { animalKey: replayGodAnimal });
  act('start_game', { skipPregamePlayerIds: engine.getPrivateRoom(room.id).current.preparation.waitingIds });
  return { id: room.id, ownId, knownPlayers: identity.players.length, judge };
}

async function closeHttp(server) {
  if (!server) return;
  server.closeEventStreams?.();
  server.closeAllConnections();
  await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
}
async function waitFor(load, valid, label, milliseconds = 90_000) {
  const end = Date.now() + milliseconds;
  for (;;) {
    const value = await load();
    if (valid(value)) return value;
    if (Date.now() >= end) throw Object.assign(new Error(label), { replayCode: label });
    await delay(100);
  }
}
const orderedAnimals = orderedReplayAnimals(productionAnimalKeys());

/** `--latency`: while the companion uploads, a judge page read every 250 ms (more than real viewers ask for), how long
 * each read takes and how long the shared event loop was blocked. Written to each game's transport diagnostic. */
function measurePageLatency(read) {
  const loop = monitorEventLoopDelay({ resolution: 10 }), samples = [];
  loop.enable();
  const timer = setInterval(() => { const started = performance.now(); read(); samples.push(performance.now() - started); }, 250);
  return { stop() {
    clearInterval(timer); loop.disable();
    if (!samples.length) return null;
    const sorted = samples.toSorted((a, b) => a - b), at = q => Math.round(sorted[Math.floor(q * (sorted.length - 1))] ?? 0);
    return { reads: sorted.length, readP50Ms: at(0.5), readP90Ms: at(0.9), readMaxMs: at(1),
      loopDelayP99Ms: Math.round(loop.percentile(99) / 1e6), loopDelayMaxMs: Math.round(loop.max / 1e6) };
  } };
}

async function replayGame(game, options, root) {
  if (game.reasons.length) return { ...publicGame(game), status: 'unreplayable', facts: [] };
  const work = await mkdtemp(join(await privateDirectory(join(root, 'work')), 'game-'));
  const logs = await privateDirectory(join(work, 'Logs'));
  const session = await privateDirectory(join(logs, 'Hearthstone_replay'));
  const identity = await privateDirectory(join(work, 'identity'));
  const dataDirectory = join(work, 'agent');
  const handle = await open(join(session, 'Power.log'), 'wx');
  let website, child, engine, context, latency;
  const token = randomBytes(32).toString('hex');
  try {
    const source = await readFile(game.file);
    if (digest(source) !== game.sourceHash) throw new Error('raw_input_changed');
    const bytes = Buffer.concat([game.header, source.subarray(game.start, game.end)]);
    game = { ...game, text: bytes.toString('utf8') };
    let counter = 0;
    website = await createServer({ dataFile: join(work, 'rooms.json'), mengConfig: null, authEnabled: false,
      betaTestRooms: true, presenceGraceMs: 0, ingestDatabase: join(work, 'ingest.sqlite'), feederToken: token,
      ingestCatalogRefreshMs: 0,
      pagesFromDist: true, ingestCompanionPollMs: 0,
      engineOptions: { randomInt: n => n - 1, allowedAnimalKeys: orderedAnimals,
        id: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` },
      extension(api) { engine = api.engine; context = prepareReplayRoom(engine, game); return () => false; } });
    website.listen(0, '127.0.0.1');
    await once(website, 'listening');
    const site = `http://127.0.0.1:${website.address().port}`;
    await writeFile(join(identity, 'replay-identity.json'), JSON.stringify(game.lobby.observation));
    const launch = () => startAgent({ executable: options.agent, dataDirectory, logDirectory: logs,
      site, identityBridge: options.bridge, identityDirectory: identity });
    child = (await launch()).child;
    // A restart keeps the room only for a remembered login, as on a player's machine.
    await authorizeAgent({ dataDirectory, rememberMe: options.restartAgent, approve: async code => {
      const reply = await fetch(site + '/internal/feeder/pairings', { method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ roomId: context.id, battleTag: game.tag, code }), redirect: 'error' });
      if (!reply.ok) throw new Error(`pairing_${reply.status}`);
    } });
    await waitFor(() => agentRequest(dataDirectory, 'getStatus'), status => status.captureEnabled && status.webState === 'in_room',
      'agent_room_not_authorized');
    const log = indexLog(bytes), anchor = Date.now(), first = log.times[0] ?? 0;
    // Preserve the physical order and original clock deltas; move only the calendar clock.
    const lines = log.times.length, half = options.restartAgent ? lines >> 1 : lines;
    const mapTime = time => anchor + time - first, head = renderLines(log, 0, half, mapTime);
    const rendered = half === lines ? head : Buffer.concat([head, renderLines(log, half, lines, mapTime)]);
    await handle.write(head);
    await handle.sync();
    const sourcePath = join(session, 'Power.log');
    if (options.latency) latency = measurePageLatency(() => engine.getRoomPage(context.id, context.judge.token));
    // A busy machine slows a game down but does not stop it: give up only when parsing and upload stop advancing.
    let progress = null, progressAt = Date.now();
    // `--restart-agent`: the game is half written when the companion stops; it starts again on the same data
    // before the rest of the game reaches the log, as when a player restarts it mid-game.
    let restart = options.restartAgent ? { ack: null } : null;
    const status = await waitFor(async () => {
      const value = await agentRequest(dataDirectory, 'getStatus');
      const spooled = Number(value.sources?.find(row => row.sourceKind === 'semantic-power-log')?.spooledOffset ?? 0);
      if (restart && restart.ack === null && value.ingestV2Ack > 0 && value.pendingFrames === 0 && spooled >= head.length) {
        restart.ack = value.ingestV2Ack;
        const exit = once(child, 'exit'); child.kill(); await exit;
        child = (await launch()).child;
        await waitFor(() => agentRequest(dataDirectory, 'getStatus'), next => next.captureEnabled && next.webState === 'in_room',
          'agent_room_not_restored');
        await handle.write(rendered.subarray(head.length));
        await handle.sync();
        return agentRequest(dataDirectory, 'getStatus');
      }
      return value;
    }, value => {
      if (child.exitCode !== null) throw new Error('agent_exited');
      const now = JSON.stringify([value.ingestV2Ack, value.pendingFrames, value.sources?.map(row => row.spooledOffset)]);
      if (now !== progress) { progress = now; progressAt = Date.now(); }
      else if (Date.now() - progressAt > 60_000)
        throw Object.assign(new Error('agent_input_or_upload_stalled'), { replayCode: 'agent_input_or_upload_stalled', status: value });
      return replayInputComplete(value, { path: sourcePath, bytes: rendered.length });
    }, 'agent_input_or_upload_incomplete', 30 * 60_000);
    const uploadLatency = latency?.stop() ?? null;
    if (restart && !(restart.ack !== null && status.ingestV2Ack > restart.ack))
      throw Object.assign(new Error('agent_restart_not_resumed'),
        { replayCode: 'agent_restart_not_resumed', status: { ...status, restartedAtAck: restart.ack } });
    const ingest = website.ingest;
    ingest.refresh(context.id);
    const reference = ingest.store.getLatestRuleSnapshotRef(context.id);
    if (!reference) throw Object.assign(new Error('rule_snapshot_missing'), { replayCode: 'rule_snapshot_missing' });
    const snapshot = ingest.store.getRuleSnapshot(reference.snapshotId);
    const captures = ingest.store.listRoomCaptures(context.id);
    if (!replaySealComplete(snapshot, captures, status.ingestV2Ack))
      throw Object.assign(new Error('snapshot_watermark_incomplete'), { replayCode: 'snapshot_watermark_incomplete' });
    // The website has admitted earlier seals into this room; their originals live in its observation repository.
    const room = projectReplaySnapshot(engine.storedRoom(context.id), snapshot, engine.options.observationRepository);
    const facts = createRoomFacts(room);
    const rounds = [...new Set(snapshot.sources.flatMap(source => source.rounds.map(row => row.round)))].filter(round => round >= 1);
    const aliases = Object.fromEntries(room.roster.players.map(player => [player.id, `p${player.seat}`]));
    const sanitize = value => {
      if (typeof value === 'string') return aliases[value] ?? value;
      if (Array.isArray(value)) return value.map(sanitize);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [aliases[key] ?? key, sanitize(child)]));
    };
    const players = room.roster.players.map(player => ({ id: aliases[player.id],
      identityState: player.seat <= context.knownPlayers ? 'observed' : 'unknown' }));
    const unboundPlayers = players.filter(player => player.identityState === 'unknown').map(player => player.id);
    const summarized = sanitize(summarizeFacts(facts, { players: room.roster.players.map(player => player.id), rounds }));
    const manualOnlyKinds = facts.definitions.filter(fact => !fact.sources?.ingest).map(fact => fact.kind);
    const rows = classifyApplicability(summarized, { unboundPlayers, manualOnlyKinds });
    const coverage = summarizeRoundCoverage(rounds, game.completeMarker);
    await writeFile(join(work, 'transport-diagnostic.json'), JSON.stringify({ ack: status.ingestV2Ack,
      pendingFrames: status.pendingFrames, pendingBytes: status.pendingBytes, sourceBytes: bytes.length,
      renderedBytes: rendered.length, consumedBytes: Number(status.sources.find(row => row.sourceKind === 'semantic-power-log'
        && resolve(row.path).toLowerCase() === resolve(sourcePath).toLowerCase()).spooledOffset),
      pathMatched: true, error: status.lastError ?? null, captureAcks: captures.map(capture => capture.ack),
      sourceWatermarks: Object.values(snapshot.sourceWatermarks), snapshotThroughSeq: snapshot.sources.map(source => source.throughSeq),
      endedObservations: snapshot.sources.flatMap(source => source.rounds.flatMap(round => round.sections.boundaries ?? []))
        .filter(record => record.value.kind === 'game_ended').length,
      rounds: snapshot.sources.flatMap(source => source.rounds.map(round => round.round)), uploadLatency, restartedAtAck: restart?.ack ?? null }, null, 2));
    return { ...publicGame(game), status: 'replayed', rounds: coverage.observedRounds, roundCoverage: coverage,
      players, facts: rows, factCounts: countFacts(rows), missing: [...game.reasons, ...coverage.missing] };
  } catch (error) {
    await writeFile(join(work, 'failure.json'), JSON.stringify({ code: error.replayCode ?? error.code ?? error.name,
      message: error.message, status: error.status }, null, 2));
    return { ...publicGame(game), status: 'failed', reason: error.replayCode ?? error.code ?? error.name, facts: [] };
  } finally {
    latency?.stop();
    if (child?.exitCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await Promise.race([exit, delay(5000)]);
    }
    await handle.close();
    await closeHttp(website);
  }
}

export async function runReplayCheck(options) {
  await privateDirectory(options.out);
  const discovery = await discoverGames(options);
  await writeFile(join(options.out, 'discovery.json'), canonicalSummary({ sources: discovery.sources,
    games: discovery.games.map(publicGame) }));
  if (options.discover) return { discovered: discovery.games.length, sources: discovery.sources.length };
  for (const file of [options.agent, options.bridge]) {
    if (!inside(await realpath(layout.repositoryRoot), await realpath(file))) throw new Error('executable_link_outside_beta');
  }
  let previous = null, final;
  for (let pass = 1; pass <= options.repeat; pass++) {
    const passRoot = await privateDirectory(join(options.out, `pass-${pass}`)), games = [];
    // Each game owns its website, capture store, Agent data directory and pipe. `--jobs` replays that many at once,
    // each in its own worker thread so one game's server work never delays another game's uploads.
    let next = 0, done = 0;
    const replayOne = game => options.jobs === 1 ? replayGame(game, options, passRoot)
      : new Promise((accept, reject) => {
        const thread = new Worker(new URL(import.meta.url), { workerData: { replayGame: game, options, passRoot } });
        thread.once('message', accept);
        thread.once('error', reject);
        thread.once('exit', code => { if (code !== 0) reject(new Error(`replay_worker_exit_${code}`)); });
      });
    const worker = async () => {
      while (next < discovery.games.length) {
        const index = next++;
        games[index] = await replayOne(discovery.games[index]);
        console.log(`REPLAY_GAME ${pass} ${++done}/${discovery.games.length} ${games[index].status}`);
      }
    };
    await Promise.all(Array.from({ length: options.jobs }, worker));
    await writeFile(join(passRoot, 'summary.json'), canonicalSummary({ sources: discovery.sources, games }));
    const text = canonicalSummary({ sources: discovery.sources, games });
    if (previous !== null && previous !== text) throw new Error('replay_nondeterministic');
    previous = text;
    const facts = games.reduce((total, row) => addCounts(total, countFacts(row.facts).total), emptyCounts());
    final = { games: games.length, replayed: games.filter(row => row.status === 'replayed').length,
      unreplayable: games.filter(row => row.status === 'unreplayable').length,
      failed: games.filter(row => row.status === 'failed').length, facts, digest: digest(text), passes: pass };
  }
  await writeFile(join(options.out, 'summary.json'), previous);
  await writeFile(join(options.out, 'result.json'), canonicalSummary(final));
  return final;
}

if (!isMainThread && workerData?.replayGame) {
  const { replayGame: game, options, passRoot } = workerData;
  parentPort.postMessage(await replayGame(game, options, passRoot));
} else if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runReplayCheck(parseReplayArguments(process.argv.slice(2))).then(result => console.log('REPLAY_CHECK ' + JSON.stringify(result)))
    .catch(error => { console.error('REPLAY_CHECK_FAILED ' + (error.code ?? error.message)); process.exitCode = 1; });
}
