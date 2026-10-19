// Opt-in real-log acceptance. Every account, room, service and database is disposable.
// Run with LIVE_TEST_E2E_DATABASE_URL and freshly published Agent/Worker binaries.
import assert from 'node:assert/strict';
import pg from 'pg';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';
import { createNativeAccountAuthority } from '../../lib/native-account-authority.mjs';
import { matchSummary } from '../../lib/live-test-room.mjs';
import { deliverLiveTestFacts } from '../../services/platform/live-test-consumer.ts';

if (process.platform !== 'win32' || !process.env.LIVE_TEST_E2E_DATABASE_URL)
  throw new Error('Windows and an isolated LIVE_TEST_E2E_DATABASE_URL are required');

const execute = promisify(execFile);
// The 32 MiB fixture is parsed and durably committed through the real Agent.
// CPU/disk load can exceed 180s despite continuous input progress; keep a
// bounded five-minute deadline with explicit byte diagnostics on failure.
const timeoutMs = Number(process.env.ZOO_E2E_TIMEOUT_MS ?? 300000);
const holdMs = Number(process.env.ZOO_E2E_HOLD_MS ?? 0);
assert.ok(Number.isFinite(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 600000);
assert.ok(Number.isFinite(holdMs) && holdMs >= 0 && holdMs <= 3600000);
const logPath = resolve(process.env.ZOO_E2E_POWER_LOG
  ?? 'C:/Program Files (x86)/Hearthstone/Logs/Hearthstone_2026_10_16_12_55_00/Power_old.log');
const referencePath = resolve(process.env.ZOO_E2E_REFERENCE_REPORT ?? 'outputs/combat-audit-current/report.json');
const agentExe = resolve(process.env.ZOO_AGENT_EXE ?? 'tools/zoo-platform/artifacts/dist/app/Zoo.Agent.exe');
const workerDll = resolve(process.env.ZOO_PARSER_WORKER_DLL
  ?? 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
await Promise.all([access(agentExe), access(workerDll), access(logPath)]);
const original = await readFile(logPath);
const sourceHash = createHash('sha256').update(original).digest('hex');
const reference = JSON.parse(await readFile(referencePath, 'utf8'));
assert.equal(original.length, reference.sourceBytes, 'The selected log must match the independent combat audit');
assert.equal(reference.results.length, 10, 'This acceptance expects the audited ten-round game');
assert.equal(sourceHash, 'aaeb0dd63dba926d6508b7a5545e2449922f48d3b7a7fe2e572be2c7f62acb23',
  'The original audited log must remain byte-identical');

// Only the initial game declaration identifies the local non-dummy account.
// Associate its explicit PlayerID with DebugPrintGame's complete BattleTag.
const prefix = original.subarray(0, 256 * 1024).toString('utf8');
const localAccounts = [...prefix.matchAll(/GameState\.DebugPrintPower\(\) -\s+Player EntityID=(\d+) PlayerID=(\d+) GameAccountId=\[hi=(\d+) lo=(\d+)\]/g)]
  .filter(row => row[3] !== '0' && row[4] !== '0');
assert.equal(new Set(localAccounts.map(row => `${row[2]}:${row[3]}:${row[4]}`)).size, 1,
  'The initial account declaration must identify exactly one local player');
const localGamePlayerId = Number(localAccounts[0][2]);
const fullNames = [...prefix.matchAll(/GameState\.DebugPrintGame\(\) - PlayerID=(\d+), PlayerName=([^\r\n]+)/g)]
  .filter(row => Number(row[1]) === localGamePlayerId).map(row => row[2].trim());
assert.equal(new Set(fullNames).size, 1);
const accountName = fullNames[0];
assert.match(accountName, /^.+#\d+$/, 'A complete local BattleTag is required');
// Independently audited from this hash-pinned log's GameState channel: signed
// RESOURCES_USED positive changes during odd TURNs, excluding round resets;
// PLAY of the local reroll button (there are no effect-only rerolls in this game).
const expectedRecruitment = [
  [3, 0], [4, 0], [6, 0], [7, 0], [7, 0], [9, 1], [9, 2], [11, 5], [23, 6], [18, 3],
];

const database = 'zoo_real_log_e2e_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString: process.env.LIVE_TEST_E2E_DATABASE_URL });
const dbUrl = new URL(process.env.LIVE_TEST_E2E_DATABASE_URL); dbUrl.pathname = '/' + database;
const outputsDirectory = resolve('outputs');
await mkdir(outputsDirectory, { recursive: true });
const directory = await mkdtemp(join(outputsDirectory, 'real-log-simulation-e2e-'));
const dataDir = join(directory, 'agent');
const secret = randomBytes(32).toString('hex'), password = randomBytes(24).toString('base64url');
const report = { startedAt: new Date().toISOString(), status: 'running', checks: [],
  source: { fileName: basename(logPath), bytes: original.length, sha256: sourceHash, localGamePlayerId }, runs: [] };
const requests = { compact: 0, legacy: 0, raw: 0, observations: 0, compactEvents: 0, compactBytes: 0, equivalentLegacyBytes: 0 };
const compactPending = [];
const progressStates = new Set();
let accountServer, web, platform, agent, webOrigin, platformOrigin, cookie, created = false;
let agentOutput = '', desktopReview;
const delay = ms => new Promise(r => setTimeout(r, ms));
const check = label => { report.checks.push(label); console.log('PASS', label); };

async function ipc(operation, args = {}) {
  try {
    const { stdout } = await execute(agentExe, ['--data-dir', dataDir, '--ipc', operation, '--args-json', JSON.stringify(args)],
      { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (error) {
    // execFile's default error message contains argv, including the login password.
    throw new Error(`Agent IPC ${operation} failed (${error.code ?? 'unknown'}): ${String(error.stderr ?? '').slice(-1500)}`);
  }
}
async function waitFor(label, fn, limit = timeoutMs) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (agent && agent.exitCode !== null) {
      // Process exit can be observed before its redirected stderr is drained.
      await delay(100);
      throw new Error(`Agent exited (${agent.exitCode}); ${agentOutput.slice(-4000)}`);
    }
    const result = await fn(); if (result) return result;
    await delay(250);
  }
  const status = await ipc('getStatus').catch(() => null);
  // Keep only non-secret operational values; IPC status also has account/path
  // fields which are not useful in a public acceptance failure report.
  const progress = status ? { connection: status.connectionState, captureEnabled: status.captureEnabled,
    round: status.gameRound, phase: status.gamePhase, simulation: status.simulation?.state,
    position: status.simulation?.positionBytes, total: status.simulation?.totalBytes,
    elapsed: status.simulation?.elapsedSeconds, duration: status.simulation?.durationSeconds,
    pending: status.pendingFrames, error: status.lastError || status.simulation?.error || null } : null;
  report.timeoutProgress = progress;
  throw new Error(`Timed out: ${label}; progress=${JSON.stringify(progress)}`);
}
async function listen(server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function json(origin, path, body, headers = {}) {
  const response = await fetch(new URL(path, origin), { method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000) });
  const value = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${path}: ${value.error ?? value.code ?? 'request failed'}`);
  return { response, value };
}
const current = async roomId => (await json(webOrigin, '/api/live-test/current'
  + (roomId ? '?roomId=' + encodeURIComponent(roomId) : ''), undefined, { cookie })).value;
const developer = async () => (await json(webOrigin, '/api/live-test/dev', undefined, { cookie })).value;
async function prepareReplay(start) {
  assert.equal(start.isSimulation, true);
  assert.equal(start.simulation.state, 'seating');
  progressStates.add('seating');
  const seating = await waitFor('simulation seated room', async () => {
    const status = await ipc('getStatus');
    if (status.simulation.state === 'failed') throw new Error('Simulation setup failed: ' + status.simulation.error);
    assert.equal(BigInt(status.simulation.positionBytes), 0n, 'the log must remain unread during seating');
    const summary = status.roomId && await current(status.roomId);
    return summary?.simulation?.runId === start.simulation.runId && summary.simulation.setupState === 'seating' ? summary : false;
  }, 30000);
  assert.equal(seating.participants.length, 8);
  assert.ok(seating.participants.every(player => player.roleId == null));
  assert.equal(seating.canAssignSimulationAnimals, true);
  const { value: ready } = await json(webOrigin, '/api/live-test/simulation/assign-owls', { roomId: seating.roomId }, { cookie });
  assert.ok(ready.participants.every(player => player.roleId === 23));
  assert.equal(ready.simulation.setupState, 'ready');
  const assignedAgain = await json(webOrigin, '/api/live-test/simulation/assign-owls', { roomId: seating.roomId }, { cookie });
  assert.equal(assignedAgain.value.revision, ready.revision, 'owl assignment must be idempotent');
  await waitFor('simulation playback after animal assignment', async () => {
    const status = await ipc('getStatus');
    return ['playing', 'completed'].includes(status.simulation.state) ? status : false;
  }, 30000);
  check('Replay begins with eight unassigned seats, consumes no input before one-click owl assignment and keeps the prepared room');
}
async function stopAgent() {
  if (!agent || agent.exitCode !== null) return;
  try { await ipc('shutdown'); await Promise.race([once(agent, 'exit'), delay(3000)]); } catch {}
  if (agent.exitCode === null) { agent.kill(); await once(agent, 'exit').catch(() => {}); }
  agent = null;
}
async function parseAndDeliver() {
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; i < 10; i++) {
    const { stdout, stderr } = await execute('dotnet', [workerDll, '--once'], {
      windowsHide: true, timeout: Math.max(1000, deadline - Date.now()), maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: secret },
    });
    if (stderr.trim()) throw new Error('Worker reported: ' + stderr.slice(-2000));
    assert.ok(!stdout.includes(secret));
    const pending = (await platform.platformStore.pool.query(`SELECT count(*)::int AS n FROM platform_captures c
      LEFT JOIN platform_parser_runs r ON r.capture_id=c.id WHERE c.input_seq>COALESCE(r.committed_seq,0)`)).rows[0].n;
    if (pending === 0) break;
    assert.ok(Date.now() < deadline, 'Parser must catch up before the bounded deadline');
    if (i === 9) assert.fail('Parser left uncommitted capture inputs');
  }
  for (let i = 0; ; i++) {
    if (!await deliverLiveTestFacts(platform.platformStore, { legacyOrigin: webOrigin, internalToken: secret })) break;
    assert.ok(i < 10000 && Date.now() < deadline, 'Fact consumer must drain its durable outbox');
  }
}
const battleValues = summary => summary.battles.map(battle => ({ round: battle.gameRound, outcome: battle.outcome }));
const expectedBattles = reference.results.map(row => ({ round: row.round, outcome: row.outcome }));
async function immutableCapture(captureId) {
  return (await platform.platformStore.pool.query(`SELECT count(*)::int AS count,
    md5(string_agg(event_id || ':' || body::text,'|' ORDER BY event_num)) AS digest
    FROM platform_game_events WHERE capture_id=$1`, [captureId])).rows[0];
}
async function finishRun(start, sequence) {
  const completed = await waitFor(`simulation ${sequence} completed with empty queue`, async () => {
    const status = await ipc('getStatus'), sim = status.simulation;
    progressStates.add(sim.state);
    if (sim.state === 'failed') throw new Error('Simulation failed: ' + (sim.error ?? status.lastError ?? 'unknown'));
    return sim.state === 'completed' && status.pendingFrames === 0 ? status : false;
  });
  assert.equal(completed.simulation.runId, start.simulation.runId);
  assert.equal(completed.simulation.speed, 64);
  assert.equal(completed.simulation.error, null);
  assert.equal(BigInt(completed.simulation.positionBytes), BigInt(original.length));
  assert.equal(BigInt(completed.simulation.totalBytes), BigInt(original.length));
  await parseAndDeliver();
  const summary = await current(), dev = await developer();
  assert.equal(summary.roomId, completed.roomId);
  assert.equal(summary.simulation.runId, start.simulation.runId);
  assert.equal(summary.gameRound, 10);
  assert.equal(summary.phase, 'complete');
  assert.deepEqual(battleValues(summary), expectedBattles,
    'The HTTP Worker/consumer room projection must match the independent ten-round audit');
  const rawResults = (await platform.platformStore.pool.query(`SELECT body->'data' AS data,body->>'gameRound' AS round
    FROM platform_game_events WHERE capture_id=$1 AND body->>'kind'='combat_result' ORDER BY event_num`, [completed.captureId])).rows;
  assert.deepEqual(rawResults.map(row => ({ round: Number(row.round), outcome: row.data.outcome,
    damage: row.data.damageApplied, health: row.data.healthLost, armor: row.data.armorLost, opponent: row.data.opponentPlayerId })),
  reference.results.map(({ round, outcome, damage, health, armor, opponent }) => ({ round, outcome, damage, health, armor, opponent })));
  for (const collection of ['economySnapshots', 'combatStarts', 'actions', 'combatSteps', 'outcomes', 'cardSnapshots'])
    assert.ok(dev[collection]?.length > 0, `Developer projection must retain ${collection}`);
  assert.ok(dev.cardSnapshots.some(row => row.data?.hand?.length > 0), 'Observed hand cards must reach the developer page');
  assert.ok(dev.combatSteps.some(row => row.data.action === 'attack'), 'Compact attacks must reach the developer page');
  assert.ok(dev.combatSteps.some(row => row.data.steps?.some(step => step.kind === 'death')), 'Compact deaths must reach the developer page');
  for (const category of ['identity', 'rounds', 'ranking', 'skills', 'scoring', 'review', 'governance', 'provenance'])
    assert.ok(dev.websiteFacts?.[category]?.length > 0, `Website facts must reach ${category}`);
  const economyRows = (await platform.platformStore.pool.query(`SELECT body->'data' AS data FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind' IN ('economy_snapshot','economy_changed') ORDER BY event_num`, [completed.captureId])).rows
    .map(row => row.data.after ?? row.data).filter(row => row.playerId === localGamePlayerId);
  assert.ok(economyRows.length > 0);
  assert.ok(economyRows.some(row => row.resourceCapRule === 99 && row.coinCap === 10 && row.availableCoins === 15),
    'The real temporary-gold observation must exceed cap10 while generic ceiling99 stays separate');
  assert.ok(economyRows.every(row => row.coinCap == null || row.coinCap === 10 && row.coinCapEvidence === 'battlegrounds_gold_cap:3148'));
  assert.ok(economyRows.every(row => !('altTavernCoins' in row) && !('availableAltTavernCoins' in row)),
    'Temporary-coin spells must not create a separate currency');
  const finalEconomy = economyRows.filter(row => row.trigger === 'game_end').at(-1);
  assert.equal(finalEconomy?.coinCap, 10); assert.equal(finalEconomy?.availableCoins, 0);
  assert.ok(dev.streams.some(stream => stream.gameBuild === '254477'), 'Actual BuildNumber must reach developer streams');
  const entities = dev.cardSnapshots.flatMap(row => ['board','hand','shop','offers','friendlyBoard','opponentBoard']
    .flatMap(key => row.data?.[key] ?? []));
  const keywordEntities = entities.filter(row => row.keywordFlags != null);
  assert.ok(keywordEntities.length > 0, 'Observed keyword bitsets must traverse Agent/HTTP/Worker/developer projection');
  assert.ok(keywordEntities.every(row => typeof row.keywordFlags === 'string'
    && /^[1-9a-f][0-9a-f]{0,3}$/.test(row.keywordFlags) && parseInt(row.keywordFlags, 16) <= 0xffff));
  assert.ok(entities.every(row => Object.keys(row.tags ?? {}).length === 0 && row.effects == null),
    'Compact card snapshots must remove verbose raw keyword tag content and effect descriptions');
  assert.ok(entities.every(row => !('rarity' in (row.metadata ?? {})) && !('raritySource' in (row.metadata ?? {}))),
    'Fixed legendary visuals must not add rarity fields to transmitted card snapshots');
  const matchedMetadata = entities.map(row => row.metadata).filter(row => row?.catalogVersionStatus === 'build_match');
  assert.ok(matchedMetadata.length > 0, 'Cards must resolve against the matching complete offline catalog');
  assert.ok(matchedMetadata.every(row => row.catalogBuild === '254477' && row.gameBuild === '254477'
    && row.catalogSourceSha256 === '7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838'));
  assert.ok(entities.some(row => Array.isArray(row.metadata?.races) && row.metadata.tavernTier > 0),
    'Race arrays and card tiers must reach developer card snapshots');
  const localPlayer = dev.matchPlayers.find(row => row.playerId === localGamePlayerId);
  assert.equal(localPlayer?.observedPeakCoinCap, 10); assert.equal(localPlayer?.finalCoinCap, 10);
  const counterRows = (await platform.platformStore.pool.query(`SELECT body->'data' AS data FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind'='recruitment_counters' ORDER BY event_num`, [completed.captureId])).rows
    .map(row => row.data).filter(row => row.playerId === localGamePlayerId);
  assert.ok(counterRows.length > 0, 'Client-computed recruitment conclusions must reach durable server storage');
  let coins = 0, refreshes = 0;
  for (const [index, [spent, rerolls]] of expectedRecruitment.entries()) {
    coins += spent; refreshes += rerolls;
    const latest = counterRows.filter(row => row.round === index + 1).at(-1);
    assert.ok(latest, `Round ${index + 1} must retain its final client counter conclusion`);
    assert.deepEqual([latest.coinsSpentThisRound, latest.coinsSpentThisGame,
      latest.refreshesThisRound, latest.refreshesThisGame], [spent, coins, rerolls, refreshes],
    `Round ${index + 1} client totals must match the independent real-log audit`);
    assert.ok(latest.playerAccountId?.hi && latest.playerAccountId?.lo, 'Player account scope must survive compact encoding');
  }
  assert.equal(localPlayer?.recruitmentCounters?.mode, 'client');
  assert.equal(localPlayer?.coinsSpentThisGame, 97);
  assert.equal(localPlayer?.refreshesThisGame, 17);
  assert.ok(dev.combatStarts.some(row => row.data.players?.some(player => player.iceBlock == null)), 'Unobserved Ice Block must remain unknown');
  assert.ok(dev.combatSteps.every(row => !('before' in row.data) && !('after' in row.data) && !('effects' in row.data)),
    'Trace transport must omit full boards and replay blocks');
  assert.equal(dev.simulation.runId, start.simulation.runId);
  const scopedFacts = (await platform.platformStore.pool.query(`SELECT count(*)::int AS n,
    count(*) FILTER (WHERE (f.body->'coverage'->>'windowComplete')::boolean IS TRUE)::int AS complete
    FROM platform_facts f JOIN platform_parser_runs r ON r.id=f.run_id WHERE r.capture_id=$1`, [completed.captureId])).rows[0];
  assert.ok(scopedFacts.n > 0); assert.equal(scopedFacts.complete, 0);
  const kinds = (await platform.platformStore.pool.query(`SELECT body->>'kind' AS kind,count(*)::int AS count
    FROM platform_game_events WHERE capture_id=$1 GROUP BY kind ORDER BY kind`, [completed.captureId])).rows;
  const run = { sequence, roomId: completed.roomId, captureId: completed.captureId, runId: completed.simulation.runId,
    state: completed.simulation.state, speed: completed.simulation.speed, positionBytes: completed.simulation.positionBytes,
    durationSeconds: completed.simulation.durationSeconds, pendingFrames: completed.pendingFrames,
    battles: battleValues(summary), eventKinds: kinds, factCount: scopedFacts.n,
    economy: { observations: economyRows.length, maxAvailableCoins: Math.max(...economyRows.map(row => row.availableCoins ?? 0)),
      observedPeakCoinCap: localPlayer.observedPeakCoinCap, finalCoinCap: finalEconomy.coinCap,
      finalAvailableCoins: finalEconomy.availableCoins },
    recruitment: { observations: counterRows.length, coinsSpentThisGame: 97, refreshesThisGame: 17,
      rounds: expectedRecruitment.map(([coinsSpent, refreshes], index) => ({ round: index + 1, coinsSpent, refreshes })) },
    metadata: { gameBuild: '254477', catalogBuild: '254477', matchedObservations: matchedMetadata.length,
      catalogSourceSha256: matchedMetadata[0].catalogSourceSha256 },
    keywordStates: { observations: keywordEntities.length, values: [...new Set(keywordEntities.map(row => row.keywordFlags))].sort() },
    developerCounts: Object.fromEntries(['economySnapshots', 'combatStarts', 'cardSnapshots', 'actions', 'selections', 'combatSteps', 'outcomes']
      .map(key => [key, dev[key]?.length ?? 0])), websiteCounts: Object.fromEntries(Object.entries(dev.websiteFacts).map(([key, rows]) => [key, rows.length])) };
  report.runs.push(run);
  await writeFile(join(directory, `run-${sequence}-developer.json`), JSON.stringify(dev, null, 2));
  check(`Real-log simulation ${sequence}: ten audited outcomes, compact actions/economy/protections/outcomes, hand cards and website facts traverse actual HTTP/Worker/consumer projections`);
  return { completed, summary, run };
}

try {
  await admin.query('CREATE DATABASE ' + database); created = true;
  accountServer = await createServer({ dataFile: join(directory, 'accounts.json'), mengConfig: null });
  const accountOrigin = await listen(accountServer);
  await json(accountOrigin, '/api/auth/register', { name: accountName, password, inviteCode: accountServer.accounts.pendingBootstrapInvite().code });
  const accountLogin = (await json(accountOrigin, '/api/auth/login', { name: accountName, password })).value;
  assert.equal(accountLogin.account.name, accountName);
  const authority = createNativeAccountAuthority(accountOrigin);
  platform = await createPlatformApp({ connectionString: dbUrl.href, internalToken: secret, pairingSecret: secret, workspaceOnly: true,
    bridge: async (action, body, headers) => {
      const response = await fetch(new URL('/internal/platform/v1/' + action, webOrigin), { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret, ...headers }, body: JSON.stringify(body) });
      const value = await response.json();
      if (!response.ok) throw Object.assign(new Error(value.error ?? value.code), { statusCode: response.status, code: value.code });
      return value;
    } });
  platform.server.on('request', request => {
    const path = request.url.split('?')[0];
    if (/\/frames(?:\/|$)/.test(path)) requests.raw++;
    if (/\/observations(?:\/batch)?$/.test(path)) requests.legacy++;
    const compact = /^\/collector\/v1\/captures\/([^/]+)\/events$/.exec(path);
    if (compact) { requests.compact++; compactPending.push({ captureId: decodeURIComponent(compact[1]), bytes: Number(request.headers['content-length']) }); }
  });
  const accept = platform.platformStore.acceptObservations.bind(platform.platformStore);
  platform.platformStore.acceptObservations = async (...args) => {
    requests.observations += args[2].length;
    assert.ok(args[2].every(row => row.kind === 'game_event'), 'Only semantic observations may be uploaded');
    for (const observation of args[2]) {
      const event = observation.payload.event;
      assert.ok(!event.kind.startsWith('replay_'));
      assert.equal('rawLog' in event.data || 'rawBase64' in event.data || 'lines' in event.data, false);
      if (['combat_trace', 'recruitment_trace'].includes(event.kind))
        assert.equal('before' in event.data || 'after' in event.data || 'effects' in event.data, false);
    }
    const pendingIndex = compactPending.findIndex(row => row.captureId === args[0]);
    if (pendingIndex >= 0) {
      const pending = compactPending.splice(pendingIndex, 1)[0];
      assert.ok(Number.isSafeInteger(pending.bytes) && pending.bytes > 0);
      requests.compactBytes += pending.bytes; requests.compactEvents += args[2].length;
      requests.equivalentLegacyBytes += Buffer.byteLength(JSON.stringify({ observations: args[2] }));
    }
    return accept(...args);
  };
  await platform.listen({ port: 0, host: '127.0.0.1' });
  platformOrigin = `http://127.0.0.1:${platform.server.address().port}`;
  web = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
    platformInternalToken: secret, platformApiOrigin: platformOrigin, platformAccountCookieName: 'zoo_live_test',
    platformNativeAccountAuthority: authority, platformMatchSummary: matchSummary,
    extension: context => createLiveTestHttp(context, { internalToken: secret, platformOrigin, nativeAccountAuthority: authority, workspaceOnly: true }) });
  webOrigin = await listen(web);
  const inertInput = join(directory, 'inert.log'); await writeFile(inertInput, 'isolated fixture input; no game\n');
  agent = spawn(agentExe, ['--headless', '--from-now', '--data-dir', dataDir, '--fixed-server', webOrigin,
    '--fixture-input', inertInput], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [agent.stdout, agent.stderr]) stream.on('data', chunk => { agentOutput = (agentOutput + chunk.toString()).slice(-8000); });
  await waitFor('published Agent IPC', () => ipc('getStatus').catch(() => false), 20000);
  const signed = await ipc('login', { name: accountName, password, privacyAccepted: true, privacyVersion: '2026-10-16', rememberMe: false });
  assert.equal(signed.accountId, accountLogin.account.id); assert.equal(signed.accountName, accountName);
  assert.equal(signed.privacyAccepted, true); assert.equal(signed.rememberMe, false);
  const claim = await json(webOrigin, '/api/live-test/claim', {});
  cookie = claim.response.headers.getSetCookie()[0].split(';')[0];
  assert.equal(claim.value.roomId, signed.roomId);
  const liveRoom = await current(signed.roomId);
  check('Published headless Agent authenticates only against the disposable local account identified by the log GameAccountId');

  let status = await ipc('simulationSelect', { path: logPath });
  assert.equal(status.simulation.state, 'ready'); assert.equal(Number(status.simulation.totalBytes), original.length);
  const started = await ipc('simulationStart', { authorized: true, speed: 1 });
  await prepareReplay(started);
  assert.match(started.simulation.runId, /^[a-f0-9-]{36}$/i);
  status = await ipc('simulationPause'); assert.equal(status.simulation.state, 'paused');
  const pausedPosition = status.simulation.positionBytes;
  await delay(500);
  assert.equal((await ipc('getStatus')).simulation.positionBytes, pausedPosition, 'Pause must stop input consumption');
  status = await ipc('simulationSpeed', { speed: 64 });
  assert.equal(status.simulation.state, 'paused'); assert.equal(status.simulation.speed, 64);
  status = await ipc('simulationResume'); assert.equal(status.simulation.state, 'playing');
  check('simulationSelect/Start/Pause/Speed(64)/Resume preserve the paused input cursor and run provenance');
  const first = await finishRun(started, 1);
  assert.notEqual(first.completed.roomId, signed.roomId); assert.notEqual(first.completed.captureId, signed.captureId);
  const firstCapture = await immutableCapture(first.completed.captureId);
  assert.deepEqual((await current(liveRoom.roomId)).battles, liveRoom.battles, 'Replay must preserve the preceding live room');

  const replayed = await ipc('simulationStart', { authorized: true, speed: 64 });
  assert.notEqual(replayed.simulation.runId, started.simulation.runId);
  await prepareReplay(replayed);
  const second = await finishRun(replayed, 2);
  assert.notEqual(second.completed.roomId, first.completed.roomId);
  assert.notEqual(second.completed.captureId, first.completed.captureId);
  assert.deepEqual(await immutableCapture(first.completed.captureId), firstCapture, 'Replay must not append to or rewrite the first capture');
  assert.deepEqual(battleValues(await current(first.completed.roomId)), expectedBattles);
  assert.deepEqual((await current(liveRoom.roomId)).battles, liveRoom.battles);
  assert.ok(second.summary.history.some(row => row.roomId === first.completed.roomId && row.simulation.runId === started.simulation.runId));
  check('Replaying the same file creates a fresh run, room, capture and source; preceding live/replay evidence stays unchanged');

  const metrics = (await platform.platformStore.pool.query(`SELECT COALESCE(sum(raw_bytes),0)::text AS raw,
    COALESCE(sum(event_bytes),0)::text AS events FROM platform_captures`)).rows[0];
  assert.equal(metrics.raw, '0'); assert.ok(BigInt(metrics.events) > 0n);
  assert.equal((await platform.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_frames')).rows[0].n, 0);
  assert.equal(requests.raw, 0); assert.equal(requests.legacy, 0); assert.equal(compactPending.length, 0);
  assert.ok(requests.compact > 0 && requests.compactEvents > 0 && requests.compactBytes < requests.equivalentLegacyBytes);
  const local = new DatabaseSync(join(dataDir, 'spool', 'spool.db'), { readOnly: true });
  try {
    for (const table of ['semantic_journal', 'frames', 'observations'])
      assert.equal(local.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, `${table} must be empty after upload`);
  } finally { local.close(); }
  await assert.rejects(access(join(dataDir, 'account.dpapi')), { code: 'ENOENT' });
  assert.equal(createHash('sha256').update(await readFile(logPath)).digest('hex'), sourceHash);
  assert.equal((await stat(logPath)).size, original.length);
  report.transport = { ...requests, savedFraction: Number((1 - requests.compactBytes / requests.equivalentLegacyBytes).toFixed(4)), rawBytes: metrics.raw };
  report.observedSimulationStates = [...progressStates];
  check('Actual numeric compact HTTP uploads drain completely without raw frames, local raw replay journals or saved account credentials; source file is unchanged');
  report.status = 'passed';

  if (holdMs > 0) {
    const desktopSource = resolve(process.env.ZOO_DESKTOP_EXE ?? join(dirname(agentExe), 'Zoo.Desktop.exe'));
    try {
      await access(desktopSource);
      const desktopDir = join(directory, 'desktop-app');
      await cp(dirname(desktopSource), desktopDir, { recursive: true,
        filter: path => !['deployment.json', 'Zoo.config.json', 'user-data', 'spool'].includes(basename(path)) });
      await writeFile(join(desktopDir, 'deployment.json'), JSON.stringify({ serverUrl: webOrigin }));
      desktopReview = { executable: join(desktopDir, basename(desktopSource)),
        args: ['--connect', '--data-dir', dataDir, '--fixed-server', webOrigin] };
    } catch (error) { report.desktopPreparation = { status: 'unavailable', code: error.code ?? error.name }; }
    const review = { stage: 'review_ready', webOrigin, roomUrl: webOrigin + '/live-test.html',
      developerUrl: webOrigin + '/live-dev.html', desktop: desktopReview ?? null, holdMs };
    await writeFile(join(directory, 'review.json'), JSON.stringify(review, null, 2));
    console.log(JSON.stringify(review));
    // Browser bootstrap uses its own HttpOnly cookie; no credential is printed.
    const deadline = Date.now() + holdMs;
    while (Date.now() < deadline) await delay(Math.min(2000, deadline - Date.now()));
  }
} catch (error) {
  report.status = 'failed'; report.error = error.stack;
  throw error;
} finally {
  await stopAgent();
  await platform?.close();
  for (const server of [web, accountServer]) if (server) {
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
  if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
  await admin.end();
  // The only recursively deleted path is this run's mkdtemp child of outputs.
  assert.equal(dirname(resolve(directory)), outputsDirectory);
  assert.ok(basename(directory).startsWith('real-log-simulation-e2e-'));
  try { await rm(directory, { recursive: true, force: true }); }
  catch (error) { report.cleanup = { temporaryDirectoryRetained: true, code: error.code ?? error.name }; }
  report.finishedAt = new Date().toISOString();
  await writeFile(join(outputsDirectory, 'real-log-simulation-e2e-report.json'), JSON.stringify(report, null, 2));
}
