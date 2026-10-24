// Opt-in Windows acceptance. Uses only disposable accounts, SQLite, PG and random loopback ports.
// Run after building separately with ZOO_AGENT_EXE and LIVE_TEST_E2E_DATABASE_URL supplied.
import assert from 'node:assert/strict';
import pg from 'pg';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';
import { createNativeAccountAuthority } from '../../lib/native-account-authority.mjs';
import { matchSummary } from '../../lib/live-test-room.mjs';
import { deliverLiveTestFacts } from '../../services/platform/live-test-consumer.ts';

if (process.platform !== 'win32' || !process.env.ZOO_AGENT_EXE || !process.env.LIVE_TEST_E2E_DATABASE_URL)
  throw new Error('Windows, an explicitly supplied ZOO_AGENT_EXE and isolated LIVE_TEST_E2E_DATABASE_URL are required.');
const dbUrl = new URL(process.env.LIVE_TEST_E2E_DATABASE_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname), 'The acceptance PG must be local.');
const timeoutMs = Number(process.env.ZOO_E2E_TIMEOUT_MS ?? 300000);
assert.ok(Number.isFinite(timeoutMs) && timeoutMs >= 30000 && timeoutMs <= 600000);
const execute = promisify(execFile), outputsDirectory = resolve('outputs');
const agentExe = resolve(process.env.ZOO_AGENT_EXE);
const workerDll = resolve(process.env.ZOO_PARSER_WORKER_DLL
  ?? 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
const approvedSamples = {
  'baseline-20261016-10-rounds': { sha256: 'aaeb0dd63dba926d6508b7a5545e2449922f48d3b7a7fe2e572be2c7f62acb23', rounds: 10, creates: 1 },
  'reconnect-20261024-13-rounds': { sha256: '99d232d109635c2356bd29dd39c2d0e51ec498e385c9cc9ee8b86a38ab613562', rounds: 13, creates: 8 },
};
const sampleId = process.env.ZOO_E2E_SAMPLE_ID ?? 'baseline-20261016-10-rounds';
const approved = Object.hasOwn(approvedSamples, sampleId) ? approvedSamples[sampleId] : null;
assert.ok(approved, 'Only the two explicitly audited fixed samples are accepted.');
const reconnectDiagnostic = sampleId === 'reconnect-20261024-13-rounds';
const sampleDirectory = resolve('data/live-test/replay-samples');
const catalog = JSON.parse(await readFile(join(sampleDirectory, 'catalog.json'), 'utf8'));
const sample = catalog.samples.find(row => row.id === sampleId);
assert.ok(sample, 'Prepare the fixed local replay samples before this acceptance.');
assert.equal(sample.file, basename(sample.file));
const logPath = join(sampleDirectory, sample.file);
await Promise.all([access(agentExe), access(workerDll), access(logPath)]);
const original = await readFile(logPath), sourceHash = createHash('sha256').update(original).digest('hex');
assert.equal(sourceHash, approved.sha256); assert.equal(sample.sha256, approved.sha256);
assert.equal(original.length, sample.byteLength);
assert.equal(sample.rounds, approved.rounds); assert.equal(sample.audit.createGameCount, approved.creates);
if (reconnectDiagnostic) {
  assert.equal(sample.sampleType, 'single-perspective-reconnect-diagnostic');
  assert.equal(sample.audit.localGameComplete, false); assert.deepEqual(sample.audit.missingTurns, [19, 20, 21, 25]);
  assert.equal(sample.diagnostic.perspectiveCount, 1); assert.equal(sample.diagnostic.fullTableComplete, false);
}
// Explicit transport-only mode also works when a separate manual combat audit
// artifact is unavailable. It never claims independent outcome verification.
const independentCombatAudit = !reconnectDiagnostic && process.env.ZOO_E2E_TRANSPORT_ONLY !== '1';
const reference = independentCombatAudit ? JSON.parse(await readFile(resolve('outputs/combat-audit-current/report.json'), 'utf8')) : null;
if (reference) { assert.equal(reference.sourceBytes, original.length); assert.equal(reference.results.length, 10); }
const expectedBattles = reference?.results.map(({ round, outcome }) => ({ round, outcome }));
// Bind the isolated account to the log's explicit local player, without retaining its name in the report.
const prefix = original.subarray(0, 256 * 1024).toString('utf8');
const accounts = [...prefix.matchAll(/GameState\.DebugPrintPower\(\) -\s+Player EntityID=(\d+) PlayerID=(\d+) GameAccountId=\[hi=(\d+) lo=(\d+)\]/g)]
  .filter(row => row[3] !== '0' && row[4] !== '0');
assert.equal(new Set(accounts.map(row => `${row[2]}:${row[3]}:${row[4]}`)).size, 1);
const localGamePlayerId = Number(accounts[0][2]);
const names = [...prefix.matchAll(/GameState\.DebugPrintGame\(\) - PlayerID=(\d+), PlayerName=([^\r\n]+)/g)]
  .filter(row => Number(row[1]) === localGamePlayerId).map(row => row[2].trim());
assert.equal(new Set(names).size, 1); const accountName = names[0]; assert.match(accountName, /^.+#\d+$/);
const password = randomBytes(24).toString('base64url'), secret = randomBytes(32).toString('hex');
const database = 'zoo_replay_agent_e2e_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString: dbUrl.href }); dbUrl.pathname = '/' + database;
await mkdir(outputsDirectory, { recursive: true });
const outputPrefix = reconnectDiagnostic ? 'current-match-2026-10-24-agent-e2e' : 'replay-agent-e2e';
const directory = await mkdtemp(join(outputsDirectory, outputPrefix + '-')), dataDir = join(directory, 'agent');
const versionResult = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  '$e2eVersionFile = [System.Diagnostics.FileVersionInfo]::GetVersionInfo([IO.Path]::ChangeExtension($env:ZOO_AGENT_EXE, ".dll")); @{ fileVersion = $e2eVersionFile.FileVersion; productVersion = $e2eVersionFile.ProductVersion } | ConvertTo-Json -Compress'],
{ windowsHide: true, timeout: 15000 });
const versionInfo = JSON.parse(versionResult.stdout);
const report = { startedAt: new Date().toISOString(), status: 'running', checks: [],
  agent: { fileName: basename(agentExe), sha256: createHash('sha256').update(await readFile(agentExe)).digest('hex'),
    ...versionInfo,
    dllSha256: createHash('sha256').update(await readFile(join(dirname(agentExe), 'Zoo.Agent.dll'))).digest('hex'),
    collectorSha256: createHash('sha256').update(await readFile(join(dirname(agentExe), 'Zoo.Collector.Core.dll'))).digest('hex') },
  worker: { fileName: basename(workerDll), sha256: createHash('sha256').update(await readFile(workerDll)).digest('hex') },
  sample: { id: sampleId, bytes: original.length, sha256: sourceHash, rounds: approved.rounds,
    createGameCount: approved.creates, localGameComplete: sample.audit.localGameComplete, missingTurns: sample.audit.missingTurns,
    perspectiveCount: reconnectDiagnostic ? 1 : null, fullTableComplete: false },
  independentCombatAudit, runs: [], handshakes: [] };
const transport = { compactRequests: 0, legacyRequests: 0, rawRequests: 0, observations: 0 };
const states = new Set();
let accountServer, web, platform, agent, webOrigin, platformOrigin, cookie, webEngine, created = false;
let agentOutput = '';
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
const check = label => { report.checks.push(label); console.log('PASS', label); };
const scrub = value => [password, secret, decodeURIComponent(dbUrl.password), accountName].filter(Boolean)
  .reduce((text, credential) => text.replaceAll(credential, '[redacted]'), String(value))
  .replace(/z(?:session|dev)_[A-Za-z0-9_-]+/g, '[redacted]');
const battleValues = summary => summary.battles.map(({ gameRound, outcome }) => ({ round: gameRound, outcome }));
function progress(status) {
  return { connection: status?.connectionState, captureEnabled: status?.captureEnabled, round: status?.gameRound,
    phase: status?.gamePhase, state: status?.simulation?.state, position: status?.simulation?.positionBytes,
    total: status?.simulation?.totalBytes, pending: status?.pendingFrames,
    error: scrub(status?.simulation?.error ?? status?.lastError ?? '') };
}
async function ipc(operation, args = {}) {
  try {
    const result = await execute(agentExe, ['--data-dir', dataDir, '--ipc', operation, '--args-json', JSON.stringify(args)],
      { windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    return JSON.parse(result.stdout);
  } catch (error) {
    // Never report execFile's message: it includes the login password in argv.
    throw new Error(`Agent IPC ${operation} failed (${error.code ?? 'unknown'}): ${scrub(error.stderr ?? '').slice(-1500)}`);
  }
}
async function waitFor(label, operation, limit = timeoutMs) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (agent && agent.exitCode !== null) {
      await delay(100); throw new Error(`Agent exited (${agent.exitCode}): ${scrub(agentOutput).slice(-2500)}`);
    }
    const result = await operation(); if (result) return result;
    await delay(250);
  }
  report.timeoutProgress = progress(await ipc('getStatus').catch(() => null));
  throw new Error(`Timed out: ${label}; ${JSON.stringify(report.timeoutProgress)}`);
}
async function listen(server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  assert.notEqual(server.address().port, 4173);
  return `http://127.0.0.1:${server.address().port}`;
}
async function json(origin, path, body, headers = {}) {
  const response = await fetch(new URL(path, origin), { method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...headers }, signal: AbortSignal.timeout(30000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${path}: ${scrub(value.error ?? value.code ?? 'request failed')}`);
  return { response, value };
}
const current = async roomId => (await json(webOrigin, '/api/live-test/current?roomId=' + encodeURIComponent(roomId), undefined, { cookie })).value;
const developer = async () => (await json(webOrigin, '/api/live-test/dev', undefined, { cookie })).value;
async function openObserver(roomId) {
  const response = await fetch(webOrigin + '/live-test.html?roomId=' + encodeURIComponent(roomId),
    { headers: { 'sec-fetch-site': 'none' }, signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200); await response.text();
  const accessCookie = response.headers.getSetCookie().find(value => value.startsWith('zoo_live_test='));
  assert.ok(accessCookie, 'Navigating from the companion must establish the local observer without a second website login.');
  assert.match(accessCookie, /HttpOnly/); assert.match(accessCookie, /SameSite=Strict/);
  cookie = accessCookie.split(';')[0];
}
function assertSeating(summary, runId) {
  assert.equal(summary.simulation.runId, runId); assert.equal(summary.simulation.setupState, 'seating');
  assert.equal(summary.viewState, 'simulation_seating'); assert.equal(summary.tournamentPhase, 'lobby');
  assert.equal(summary.gameSessionId, null); assert.equal(summary.canAssignSimulationAnimals, true);
  assert.equal(summary.participants.length, 8);
  assert.ok(summary.participants.every(player => player.roleId == null));
  assert.equal(Object.keys(webEngine.getPrivateRoom(summary.roomId).current.picks).length, 0);
}
function assignmentEvidence(roomId) {
  const room = webEngine.getPrivateRoom(roomId);
  return { picks: structuredClone(room.current.picks), skills: structuredClone(room.current.skills),
    confirmed: structuredClone(room.current.animalDrawConfirmed), assignedAt: room.liveTest.simulation.assignedAt };
}
async function captureDigest(captureId) {
  return (await platform.platformStore.pool.query(`SELECT count(*)::int AS count,
    md5(string_agg(event_id || ':' || body::text,'|' ORDER BY event_num)) AS digest
    FROM platform_game_events WHERE capture_id=$1`, [captureId])).rows[0];
}
async function parseAndDeliver() {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = await execute('dotnet', [workerDll, '--once'], { windowsHide: true,
      timeout: Math.max(1000, deadline - Date.now()), maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: secret } });
    if (result.stderr.trim()) throw new Error('Worker reported: ' + scrub(result.stderr).slice(-2000));
    const pending = (await platform.platformStore.pool.query(`SELECT count(*)::int AS n FROM platform_captures c
      LEFT JOIN platform_parser_runs r ON r.capture_id=c.id WHERE c.input_seq>COALESCE(r.committed_seq,0)`)).rows[0].n;
    if (!pending) break;
    assert.ok(attempt < 19 && Date.now() < deadline, 'Worker must commit all accepted semantic input.');
  }
  for (let attempt = 0; ; attempt++) {
    if (!await deliverLiveTestFacts(platform.platformStore, { legacyOrigin: webOrigin, internalToken: secret })) break;
    assert.ok(attempt < 10000 && Date.now() < deadline, 'The real fact consumer must drain its outbox.');
  }
}
async function stopAgent() {
  if (!agent || agent.exitCode !== null) return;
  try { await ipc('shutdown'); await Promise.race([once(agent, 'exit'), delay(3000)]); } catch {}
  if (agent.exitCode === null) { agent.kill(); await once(agent, 'exit').catch(() => {}); }
  agent = null;
}

try {
  await admin.query('CREATE DATABASE ' + database); created = true;
  accountServer = await createServer({ dataFile: join(directory, 'accounts.json'), mengConfig: null });
  const accountOrigin = await listen(accountServer);
  await json(accountOrigin, '/api/auth/register', { name: accountName, password, inviteCode: accountServer.accounts.pendingBootstrapInvite().code });
  const accountLogin = (await json(accountOrigin, '/api/auth/login', { name: accountName, password })).value;
  const authority = createNativeAccountAuthority(accountOrigin);
  const platformOptions = { connectionString: dbUrl.href, internalToken: secret, pairingSecret: secret, workspaceOnly: true,
    bridge: async (action, body, headers) => {
      const response = await fetch(new URL('/internal/platform/v1/' + action, webOrigin), { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret, ...headers },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      const value = await response.json();
      if (!response.ok) throw Object.assign(new Error(value.error ?? value.code), { statusCode: response.status, code: value.code });
      return value;
    } };
  platform = await createPlatformApp(platformOptions);
  const handshake = platform.platformStore.nativeHandshake.bind(platform.platformStore);
  platform.platformStore.nativeHandshake = async (...args) => {
    const context = args[4] ?? {};
    const result = await handshake(...args);
    report.handshakes.push({ gameSessionId: args[2] ?? null, gameActive: context.gameActive,
      restoredGameSnapshot: context.restoredGameSnapshot === true, previousGameSessionId: context.previousGameSessionId ?? null,
      simulation: context.simulation ? structuredClone(context.simulation) : null,
      roomId: result.binding?.roomId ?? null, captureId: result.binding?.captureId ?? null,
      status: result.status, simulationReady: result.simulationReady ?? null });
    return result;
  };
  platform.server.on('request', request => {
    const path = request.url.split('?')[0];
    if (/\/frames(?:\/|$)/.test(path)) transport.rawRequests++;
    if (/\/observations(?:\/batch)?$/.test(path)) transport.legacyRequests++;
    if (/\/events$/.test(path)) transport.compactRequests++;
  });
  const accept = platform.platformStore.acceptObservations.bind(platform.platformStore);
  platform.platformStore.acceptObservations = async (...args) => {
    transport.observations += args[2].length;
    assert.ok(args[2].every(row => row.kind === 'game_event'), 'Only parsed semantic events may be sent.');
    assert.ok(args[2].every(row => !['rawLog', 'rawBase64', 'lines'].some(key => key in row.payload.event.data)));
    return accept(...args);
  };
  await platform.listen({ port: 0, host: '127.0.0.1' });
  assert.notEqual(platform.server.address().port, 4173); platformOrigin = `http://127.0.0.1:${platform.server.address().port}`;
  web = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
    platformInternalToken: secret, platformApiOrigin: platformOrigin, platformAccountCookieName: 'zoo_live_test',
    platformNativeAccountAuthority: authority, platformMatchSummary: matchSummary,
    extension: context => { webEngine = context.engine; return createLiveTestHttp(context,
      { internalToken: secret, platformOrigin, nativeAccountAuthority: authority, workspaceOnly: true }); } });
  webOrigin = await listen(web); platformOptions.webOrigin = webOrigin;
  const inertInput = join(directory, 'inert.log'); await writeFile(inertInput, 'isolated input; no game\n');
  agent = spawn(agentExe, ['--headless', '--from-now', '--data-dir', dataDir, '--fixed-server', webOrigin, '--fixture-input', inertInput],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [agent.stdout, agent.stderr]) stream.on('data', chunk => { agentOutput = (agentOutput + chunk.toString()).slice(-8000); });
  await waitFor('new Agent IPC', () => ipc('getStatus').catch(() => false), 20000);
  const signed = await ipc('login', { name: accountName, password, privacyAccepted: true, privacyVersion: '2026-10-16', rememberMe: false });
  assert.equal(signed.accountId, accountLogin.account.id); assert.equal(signed.rememberMe, false);
  await waitFor('initial event drain', async () => (await ipc('getStatus')).pendingFrames === 0, 20000);
  const originalRoom = signed.roomId;
  assert.ok(originalRoom); const liveBefore = matchSummary(webEngine.getPrivateRoom(originalRoom));
  const available = await ipc('simulationSamples');
  assert.equal(available.enabled, true); assert.equal(available.samples.length, catalog.samples.length);
  assert.ok(available.samples.every(row => row.available)); assert.ok(available.samples.some(row => row.id === sampleId));
  let status = await ipc('simulationSelect', { sampleId });
  assert.equal(status.simulation.state, 'ready'); assert.equal(Number(status.simulation.totalBytes), original.length);
  check(`The isolated real Agent authenticates and discovers ${catalog.samples.length} fixed local samples; explicit selection keeps live mode active.`);

  const started = await ipc('simulationStart', { authorized: true, speed: 64 });
  const runId = started.simulation.runId;
  assert.equal(started.isSimulation, true); assert.equal(started.simulation.state, 'seating');
  assert.match(runId, /^[a-f0-9-]{36}$/i); assert.equal(Number(started.simulation.positionBytes), 0);
  const seating = await waitFor('prepared simulation room', async () => {
    const snapshot = await ipc('getStatus'); states.add(snapshot.simulation.state);
    assert.equal(snapshot.simulation.state, 'seating');
    return snapshot.roomId ? snapshot : false;
  }, 20000);
  assert.notEqual(seating.roomId, originalRoom); assert.equal(seating.captureEnabled, false);
  const setup = report.handshakes.find(row => row.simulation?.runId === runId && row.simulation.setupOnly === true);
  assert.ok(setup); assert.equal(setup.gameSessionId, null); assert.equal(setup.gameActive, false);
  assert.equal(setup.simulationReady, false); assert.equal(setup.roomId, seating.roomId);
  await openObserver(seating.roomId);
  assertSeating(await current(seating.roomId), runId);
  const emptyDev = await developer(); assert.equal(emptyDev.viewState, 'simulation_seating');
  assert.equal(emptyDev.simulation.runId, runId);
  await delay(400); assert.equal(Number((await ipc('getStatus')).simulation.positionBytes), 0);
  check('Start creates eight unassigned seats with zero input; setup-only handshakes omit a game ID and local page navigation supplies an observer cookie.');

  const ready = (await json(webOrigin, '/api/live-test/simulation/assign-owls', { roomId: seating.roomId }, { cookie })).value;
  assert.equal(ready.simulation.setupState, 'ready'); assert.equal(ready.tournamentPhase, 'playing');
  assert.ok(ready.participants.every(player => player.roleId === 23));
  const assignment = assignmentEvidence(seating.roomId);
  assert.equal(Object.keys(assignment.confirmed).length, 8);
  const skills = assignment.skills.filter(skill => skill.roleId === 23 && skill.status === 'approved');
  assert.equal(skills.length, 8); assert.equal(new Set(skills.map(skill => skill.playerId)).size, 8);
  const repeated = (await json(webOrigin, '/api/live-test/simulation/assign-owls', { roomId: seating.roomId }, { cookie })).value;
  assert.equal(repeated.roomId, ready.roomId); assert.equal(repeated.simulation.assignedAt, ready.simulation.assignedAt);
  assert.deepEqual(assignmentEvidence(seating.roomId), assignment, 'An idempotent retry must not create duplicate pre-skills.');
  status = await waitFor('ready automatically resumes playback', async () => {
    const snapshot = await ipc('getStatus'); states.add(snapshot.simulation.state);
    return snapshot.simulation.state === 'playing' ? snapshot : false;
  }, 20000);
  assert.equal(status.roomId, seating.roomId);
  assert.ok(report.handshakes.some(row => row.simulation?.runId === runId && row.simulation.setupOnly === true && row.simulationReady === true));
  check('One assignment gives all eight seats owl through real approved pre-skills/start_game; retry is idempotent and ready=true starts playback automatically.');

  await waitFor('first parsed input', async () => Number((await ipc('getStatus')).simulation.positionBytes) > 0, 20000);
  status = await ipc('simulationPause'); assert.equal(status.simulation.state, 'paused'); states.add('paused');
  const pausedPosition = status.simulation.positionBytes;
  await delay(500); assert.equal((await ipc('getStatus')).simulation.positionBytes, pausedPosition);
  status = await ipc('simulationSpeed', { speed: 64 }); assert.equal(status.simulation.state, 'paused');
  status = await ipc('simulationResume'); assert.equal(status.simulation.state, 'playing');
  assert.equal(status.simulation.runId, runId); check('Pause freezes the actual input cursor; changing speed preserves pause and resume retains the run.');

  const completed = await waitFor(`${approved.rounds}-round replay completion and durable empty queue`, async () => {
    const snapshot = await ipc('getStatus'); states.add(snapshot.simulation.state);
    if (snapshot.simulation.state === 'failed') throw new Error('Simulation failed: ' + scrub(snapshot.simulation.error ?? snapshot.lastError));
    return snapshot.simulation.state === 'completed' && snapshot.pendingFrames === 0 ? snapshot : false;
  });
  assert.equal(completed.roomId, seating.roomId); assert.equal(completed.simulation.runId, runId);
  assert.equal(completed.simulation.error, null); assert.equal(completed.simulation.speed, 64);
  assert.equal(Number(completed.simulation.positionBytes), original.length);
  assert.equal(Number(completed.simulation.totalBytes), original.length);
  const binding = report.handshakes.find(row => row.simulation?.runId === runId && row.gameSessionId);
  assert.ok(binding); assert.equal(binding.roomId, seating.roomId);
  const pinned = (await platform.platformStore.pool.query(`SELECT d.room_id,c.id AS capture_id FROM platform_native_game_bindings b
    JOIN platform_devices d ON d.id=b.device_id JOIN platform_captures c ON c.device_id=d.id WHERE b.game_session_id=$1`, [binding.gameSessionId])).rows;
  assert.ok(pinned.length > 0 && pinned.every(row => row.room_id === seating.roomId && row.capture_id === completed.captureId));
  const gameHandshakes = report.handshakes.filter(row => row.simulation?.runId === runId && row.gameSessionId);
  const firstBindings = [...new Map(gameHandshakes.map(row => [row.gameSessionId, gameHandshakes.find(first => first.gameSessionId === row.gameSessionId)])).values()];
  report.completedInput = { ...progress(completed), roomId: completed.roomId, captureId: completed.captureId, gameBindings: firstBindings };
  assert.equal(firstBindings.length, approved.creates, 'Every original CREATE boundary must produce exactly one distinct parser binding.');
  assert.ok(gameHandshakes.every(row => row.status === 'ready' && row.roomId === seating.roomId && row.captureId === completed.captureId),
    'All CREATE/recovery handshakes must retain one simulation room and capture.');
  if (reconnectDiagnostic) {
    assert.equal(firstBindings[0].restoredGameSnapshot, false);
    assert.ok(firstBindings.slice(1).every((row, index) => row.restoredGameSnapshot
      && row.previousGameSessionId === firstBindings[index].gameSessionId), 'Seven restored bindings must form the same-game predecessor chain.');
  }
  await parseAndDeliver();
  const summary = await current(seating.roomId), dev = await developer();
  report.webCompletion = { gameRound: summary.gameRound, phase: summary.phase, status: summary.status,
    observedBattleRounds: summary.battles.map(row => row.gameRound), issues: summary.issues };
  assert.equal(summary.simulation.runId, runId); assert.equal(summary.gameRound, approved.rounds); assert.equal(summary.phase, 'complete');
  if (expectedBattles) assert.deepEqual(battleValues(summary), expectedBattles, 'The webpage must show the independently audited outcomes.');
  else if (!reconnectDiagnostic) assert.deepEqual(summary.battles.map(row => row.gameRound), [1,2,3,4,5,6,7,8,9,10], 'All ten combat rounds must reach the webpage.');
  else assert.ok(summary.battles.length > 0, 'Observed combat records must reach the webpage without inventing missing outcomes.');
  assert.equal(dev.simulation.runId, runId); assert.equal(dev.roomId, seating.roomId);
  for (const collection of ['economySnapshots', 'combatStarts', 'cardSnapshots', 'combatSteps', 'outcomes']) assert.ok(dev[collection]?.length > 0, `${collection} must reach the developer page.`);
  const rawResults = (await platform.platformStore.pool.query(`SELECT body->'data' AS data,body->>'gameRound' AS round FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind'='combat_result' ORDER BY event_num`, [completed.captureId])).rows;
  if (reference) assert.deepEqual(rawResults.map(({ round, data }) => ({ round: Number(round), outcome: data.outcome,
    damage: data.damageApplied, health: data.healthLost, armor: data.armorLost, opponent: data.opponentPlayerId })),
  reference.results.map(({ round, outcome, damage, health, armor, opponent }) => ({ round, outcome, damage, health, armor, opponent })));
  const coinTotalRows = (await platform.platformStore.pool.query(`SELECT DISTINCT ON ((body->'data'->>'round')::int)
    body FROM platform_game_events WHERE capture_id=$1 AND body->>'kind'='recruitment_counters'
    AND (body->'data'->>'playerId')::int=$2 AND (body->'data'->>'round')::int>0
    ORDER BY (body->'data'->>'round')::int,event_num DESC`, [completed.captureId, localGamePlayerId])).rows.map(row => row.body);
  const coinTotals = coinTotalRows.map(row => row.data);
  if (!reconnectDiagnostic) {
    assert.deepEqual(coinTotals.map(row => row.coinsSpentThisRound), [3, 4, 6, 7, 7, 9, 9, 16, 23, 18],
      'Independently audited spending includes the five temporary coins in round eight.');
    assert.equal(coinTotals.at(-1).coinsSpentThisGame, 102);
    assert.equal(dev.matchPlayers.find(player => player.playerId === localGamePlayerId).coinsSpentThisGame, 102,
      'The developer page must receive the client conclusion without reconstructing payment from raw logs.');
  }
  const heroChoices = (await platform.platformStore.pool.query(`SELECT body FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind' IN ('selection_snapshot','selection_picked')
    AND body->'data'->>'category'='hero_selection' ORDER BY event_num`, [completed.captureId])).rows.map(row => row.body);
  assert.ok(heroChoices.length > 0 && heroChoices.every(row => row.gameRound === 0 && row.phase === 'hero_selection'));
  const heroCandidateCount = Math.max(...heroChoices.map(row => row.data.candidates.length));
  assert.ok([2, 4].includes(heroCandidateCount));
  assert.ok(heroChoices.some(row => row.kind === 'selection_picked' && row.data.selected.length === 1));
  const selectionRows = (await platform.platformStore.pool.query(`SELECT body FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind' IN ('selection_snapshot','selection_picked') ORDER BY event_num`, [completed.captureId])).rows.map(row => row.body);
  const selections = Object.fromEntries(['hero_selection', 'trinket', 'discover'].map(category => [category, {
    events: selectionRows.filter(row => row.data.category === category).length,
    picked: selectionRows.filter(row => row.data.category === category && row.kind === 'selection_picked').length,
    distinctChoices: [...new Set(selectionRows.filter(row => row.data.category === category).map(row => `${row.sessionId}:${row.data.choiceId}`))].length,
    developerEvents: (dev.selections ?? []).filter(row => row.data?.category === category).length,
    developerPicked: (dev.selections ?? []).filter(row => row.data?.category === category && row.kind === 'selection_picked').length,
  }]));
  report.selections = selections;
  const diagnosticFailures = [];
  if (reconnectDiagnostic) for (const [category, count] of Object.entries(selections))
    if (!(count.events > 0 && count.picked > 0 && count.developerEvents === count.events && count.developerPicked === count.picked))
      diagnosticFailures.push(`${category} candidates and confirmation must reach developer view: ${JSON.stringify(count)}`);
  const coverageGaps = (await platform.platformStore.pool.query(`SELECT body FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind'='coverage_gap' ORDER BY event_num`, [completed.captureId])).rows.map(row => ({
      gameRound: row.body.gameRound, reason: row.body.data.reason, sessionId: row.body.sessionId }));
  if (reconnectDiagnostic) {
    assert.ok(coverageGaps.filter(row => row.reason === 'restored_game_snapshot').length >= 7, 'All seven restorations must retain a coverage gap.');
    assert.ok(webEngine.getPrivateRoom(seating.roomId).liveTest.automation.issues.some(issue => issue.startsWith('coverage_gap:')),
      'The room authority must retain interrupted coverage warnings.');
  }
  const terminalRows = (await platform.platformStore.pool.query(`SELECT body FROM platform_game_events
    WHERE capture_id=$1 AND body->>'kind'='player_outcome' ORDER BY event_num`, [completed.captureId])).rows.map(row => row.body);
  const latestTerminal = [...new Map(terminalRows.map(row => [row.data.playerId, row])).values()]
    .map(row => ({ playerId: row.data.playerId, gameRound: row.gameRound, placement: row.data.placement ?? null,
      finalPlacement: row.data.finalPlacement ?? null, placementStatus: row.data.placementStatus, eliminated: row.data.eliminated ?? null }));
  const actorRoom = webEngine.getPrivateRoom(seating.roomId);
  report.finalPlacementEvidence = {
    semanticLatest: latestTerminal,
    semanticFinalCount: latestTerminal.filter(row => row.finalPlacement > 0 && row.placementStatus === 'final').length,
    summaryParticipants: summary.participants.map(row => ({ seat: row.seat, rank: row.rank, eliminated: row.eliminated,
      eliminationStatus: row.eliminationStatus, eliminationRound: row.eliminationRound })),
    summaryRankedCount: summary.participants.filter(row => row.rank > 0).length,
    actorRankedCount: actorRoom.current.rankings.filter(Boolean).length,
    actorObservedParticipants: Object.values(actorRoom.liveTest.automation.participants ?? {}).map(row => ({
      playerId: row.playerId ?? row.gamePlayerId ?? null, placement: row.placement ?? null,
      finalPlacement: row.finalPlacement ?? null, placementStatus: row.placementStatus ?? null,
      eliminated: row.eliminated ?? null })),
    developerOutcomeCount: dev.outcomes?.length ?? 0,
    developerMatchPlayers: (dev.matchPlayers ?? []).map(row => ({ playerId: row.playerId, finalPlacement: row.finalPlacement ?? null,
      placement: row.placement ?? null, placementStatus: row.placementStatus ?? null })),
    singlePerspectiveWithCoverageGaps: reconnectDiagnostic,
    simulatedActorsOnly: true,
    guardAnalysis: { observedFinalPlacements: latestTerminal.filter(row => row.placementStatus === 'final').length,
      automaticallyAppliedRanks: actorRoom.current.rankings.filter(Boolean).length, missingDeathRoundsNotInvented: true,
      design: 'Automatic terminal rankings also register elimination rounds; observed final places do not establish missing original death rounds.',
      sourceGuards: ['lib/live-test-rankings.mjs:19', 'lib/live-test-automation.mjs:217', 'lib/live-test-automation.mjs:634', 'lib/live-test-room.mjs:296', 'lib/live-test-room.mjs:477'] },
  };
  if (reconnectDiagnostic) {
    assert.equal(report.finalPlacementEvidence.semanticFinalCount, 8, 'All eight explicit terminal outcomes must remain observed.');
    assert.equal(report.finalPlacementEvidence.summaryRankedCount, 0, 'Interrupted coverage must not invent formal ranking effects.');
    assert.equal(report.finalPlacementEvidence.actorRankedCount, 0, 'Observed finals do not establish missing original death rounds.');
    const observedFinals = latestTerminal.map(row => ({ playerId: row.playerId, finalPlacement: row.finalPlacement })).sort((a, b) => a.playerId - b.playerId);
    assert.deepEqual(report.finalPlacementEvidence.developerMatchPlayers.filter(row => row.playerId >= 1 && row.playerId <= 8)
      .map(row => ({ playerId: row.playerId, finalPlacement: row.finalPlacement })).sort((a, b) => a.playerId - b.playerId), observedFinals);
  }
  const developerCounters = dev.matchPlayers.find(player => player.playerId === localGamePlayerId);
  report.counterEvidence = { semanticRoundTotals: coinTotalRows.map(row => ({ ...row.data,
    sessionId: row.sessionId, sourceId: row.sourceId, sequence: row.sequence, offset: row.offset })),
    latestSemantic: coinTotalRows.at(-1) ?? null,
    developerLocal: { playerId: localGamePlayerId, coinsSpentThisGame: developerCounters?.coinsSpentThisGame ?? null,
      coinsSpentThisRound: developerCounters?.coinsSpentThisRound ?? null,
      recruitmentCounterMode: developerCounters?.recruitmentCounterMode ?? null,
      recruitmentCounters: developerCounters?.recruitmentCounters ?? null },
    interpretation: reconnectDiagnostic ? 'The developer view takes the maximum observed client lower bound, never the sum of restored segments. The latest parser segment has 34 spent coins; the maximum observed lower bound is 68. Known gaps keep the global game incomplete and partial; no independent spending audit.' : 'Independently audited baseline spending.' };
  report.coverageGaps = coverageGaps;
  if (reconnectDiagnostic) {
    assert.equal(developerCounters?.coinsSpentThisRound, 34, 'Round thirteen must continue updating after a restored parser session resets its segment counters.');
    assert.equal(developerCounters?.coinsSpentThisGame, 68, 'The developer total is the maximum observed lower bound, never a sum across restored segments.');
    assert.equal(developerCounters?.recruitmentCounters?.gameComplete, false, 'Known reconnect gaps must keep global spending incomplete.');
    assert.equal(developerCounters?.recruitmentCounters?.quality, 'partial');
    assert.equal(coinTotals.at(-1)?.coinsSpentThisRound, 34);
    assert.equal(coinTotals.at(-1)?.coinsSpentThisGame, 34);
    assert.equal(coinTotals.at(-1)?.gameComplete, false);
    assert.equal(coinTotals.at(-1)?.quality, 'partial');
    assert.ok(coinTotals.at(-1)?.evidence?.includes('totals:observed_lower_bound'));
    assert.equal(coverageGaps.length, 7, 'All seven restored-snapshot coverage gaps must survive counter projection.');
    check('Round thirteen remains 34 observed spent coins after restoration; the developer maximum 68 is explicitly partial with seven coverage gaps and gameComplete=false.');
  }
  const immutable = await captureDigest(completed.captureId); assert.ok(immutable.count > 0);
  report.runs.push({ runId, roomId: completed.roomId, captureId: completed.captureId, state: 'completed',
    inputBytes: Number(completed.simulation.positionBytes), pendingFrames: completed.pendingFrames, battles: battleValues(summary),
    coinsSpentThisRound: coinTotals.map(row => row.coinsSpentThisRound), coinsSpentThisGame: coinTotals.at(-1)?.coinsSpentThisGame ?? null,
    heroCandidateCount, selections, coverageGaps, gameBindings: firstBindings,
    developerCounts: Object.fromEntries(['economySnapshots', 'combatStarts', 'cardSnapshots', 'combatSteps', 'outcomes'].map(key => [key, dev[key].length])) });
  report.independentCombatAudit = independentCombatAudit;
  check((reconnectDiagnostic ? 'The real 64x Agent finishes thirteen rounds with an empty queue; eight CREATE bindings and seven recoveries retain one room/capture and preserve coverage warnings.'
    : 'The real 64x Agent finishes all ten rounds with an empty durable queue, four hero choices and 102 observed spent coins; its game ID stays in the prepared room.')
    + (independentCombatAudit ? ' Worker/consumer/web outcomes match the independent audit.' : ' This run verifies delivery, without an independent combat-outcome audit.'));

  const returned = await ipc('simulationLive');
  assert.equal(returned.isSimulation, false); assert.equal(returned.simulation.state, 'ready'); assert.equal(returned.simulation.runId, null);
  await ipc('handshake');
  const waiting = await waitFor('return to live waits for a new game', async () => {
    const snapshot = await ipc('getStatus');
    return !snapshot.isSimulation && snapshot.connectionState === 'waiting_game' && !snapshot.gameActive && snapshot.pendingFrames === 0 ? snapshot : false;
  }, 20000);
  assert.equal(waiting.gameSessionId, null); assert.equal(waiting.gameRound, 0);
  assert.deepEqual(battleValues(await current(originalRoom)), battleValues(liveBefore));
  const replayed = await ipc('simulationStart', { authorized: true, speed: 64 });
  assert.equal(replayed.simulation.state, 'seating'); assert.notEqual(replayed.simulation.runId, runId);
  const next = await waitFor('fresh replay seating', async () => {
    const snapshot = await ipc('getStatus');
    return snapshot.simulation.state === 'seating' && snapshot.roomId ? snapshot : false;
  }, 20000);
  assert.notEqual(next.roomId, completed.roomId); assert.notEqual(next.captureId, completed.captureId);
  assert.equal(Number(next.simulation.positionBytes), 0); assert.equal(next.pendingFrames, 0);
  await openObserver(next.roomId); assertSeating(await current(next.roomId), replayed.simulation.runId);
  assert.deepEqual(await captureDigest(completed.captureId), immutable);
  assert.deepEqual(battleValues(await current(completed.roomId)), expectedBattles ?? battleValues(summary));
  report.runs.push({ runId: replayed.simulation.runId, roomId: next.roomId, captureId: next.captureId,
    state: 'seating', inputBytes: 0, pendingFrames: 0, secondPlaybackCompleted: false });
  check('Returning live waits for the next game; replay creates a fresh run/room/capture with eight unassigned seats while prior evidence stays immutable.');

  const metrics = (await platform.platformStore.pool.query('SELECT COALESCE(sum(raw_bytes),0)::text AS raw,COALESCE(sum(event_bytes),0)::text AS events FROM platform_captures')).rows[0];
  assert.equal(metrics.raw, '0'); assert.ok(BigInt(metrics.events) > 0n);
  assert.equal((await platform.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_frames')).rows[0].n, 0);
  assert.equal(transport.rawRequests, 0); assert.equal(transport.legacyRequests, 0); assert.ok(transport.compactRequests > 0);
  const spool = new DatabaseSync(join(dataDir, 'spool', 'spool.db'), { readOnly: true });
  try { for (const table of ['frames', 'observations', 'semantic_journal']) assert.equal(spool.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0); }
  finally { spool.close(); }
  for (const file of ['account.dpapi', 'account.dpapi.tmp']) await assert.rejects(access(join(dataDir, file)), { code: 'ENOENT' });
  assert.equal(createHash('sha256').update(await readFile(logPath)).digest('hex'), sourceHash);
  report.transport = { ...transport, rawBytes: metrics.raw, eventBytes: metrics.events };
  report.observedStates = [...states];
  check('Only compact parsed events traverse disposable services; no raw transport/journal or saved account password is created, and the fixed source remains byte-identical.');
  if (diagnosticFailures.length) {
    report.diagnosticFailures = diagnosticFailures;
    assert.fail(diagnosticFailures.join('; '));
  }
  if (reconnectDiagnostic) check('Hero, trinket and discover candidates and confirmations remain available in the final developer view.');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = scrub(error.stack ?? error);
  throw new Error(report.error);
} finally {
  await stopAgent();
  await platform?.close();
  for (const server of [web, accountServer]) if (server) { server.closeAllConnections(); await new Promise(resolveClose => server.close(resolveClose)); }
  if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
  await admin.end();
  assert.equal(dirname(resolve(directory)), outputsDirectory); assert.ok(basename(directory).startsWith(outputPrefix + '-'));
  try { await rm(directory, { recursive: true, force: true }); }
  catch (error) { report.cleanup = { temporaryDirectoryRetained: true, code: error.code ?? error.name }; }
  report.finishedAt = new Date().toISOString();
  await writeFile(join(outputsDirectory, outputPrefix + '-report.json'), JSON.stringify(report, null, 2));
}
