// Opt-in acceptance: real Windows Agent/DPAPI, isolated HTTP accounts and PG database.
import assert from 'node:assert/strict';
import pg from 'pg';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';
import { createNativeAccountAuthority } from '../../lib/native-account-authority.mjs';
import { matchSummary } from '../../lib/live-test-room.mjs';
import { deliverLiveTestFacts } from '../../services/platform/live-test-consumer.ts';

if (process.platform !== 'win32' || !process.env.LIVE_TEST_E2E_DATABASE_URL) throw new Error('Windows and isolated LIVE_TEST_E2E_DATABASE_URL required');
const execute = promisify(execFile), database = 'zoo_native_acceptance_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString: process.env.LIVE_TEST_E2E_DATABASE_URL });
const dbUrl = new URL(process.env.LIVE_TEST_E2E_DATABASE_URL); dbUrl.pathname = '/' + database;
await mkdir(resolve('outputs'), { recursive: true });
const directory = await mkdtemp(resolve('outputs/native-agent-e2e-')), dataDir = join(directory, 'agent');
const agentExe = resolve(process.env.ZOO_AGENT_EXE ?? 'tools/zoo-platform/artifacts/dist/app/Zoo.Agent.exe');
const workerDll = resolve(process.env.ZOO_PARSER_WORKER_DLL ?? 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
const secret = randomBytes(32).toString('hex'), password = randomBytes(24).toString('base64url');
const report = { startedAt: new Date().toISOString(), checks: [] };
const requests = { logins: 0, handshakes: 0, tasks: 0, ingestion: 0, compact: 0 };
const compactRequests = [], compactSamples = [];
let deviceResumeLogins = 0, compactEvents = 0, compactBytes = 0, legacyBytes = 0, batchCalls = 0, batchEvents = 0;
let accountServer, web, skillWeb, platform, agent, webOrigin, platformOrigin, created = false, cookie;
let activeDataDir = dataDir;
const delay = ms => new Promise(r => setTimeout(r, ms));
const check = label => { report.checks.push(label); console.log('PASS', label); };
const ipc = async (op, args = {}) => JSON.parse((await execute(agentExe, ['--data-dir', activeDataDir, '--ipc', op, '--args-json', JSON.stringify(args)], { windowsHide: true, timeout: 30000 })).stdout);
async function assertNoSavedAccount() {
  for (const file of ['account.dpapi', 'account.dpapi.tmp']) await assert.rejects(access(join(dataDir, file)), { code: 'ENOENT' });
}
async function waitFor(label, fn) {
  for (let i = 0; i < 100; i++) { const value = await fn(); if (value) return value; await delay(200); }
  const status = await ipc('getStatus').catch(() => null);
  throw new Error('Timed out: ' + label + '; state=' + status?.connectionState + '; error=' + status?.lastError);
}
async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
async function json(origin, path, body, headers = {}) {
  const response = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return { response, value };
}
const current = async roomId => (await json(webOrigin, '/api/live-test/current' + (roomId ? '?roomId=' + encodeURIComponent(roomId) : ''), undefined, { cookie })).value;
function assertCompanionSnapshot(snapshot, identity, expectedRoomId, catalog) {
  const context = snapshot.companionContext;
  assert.ok(context, 'Actual Agent getTasks must preserve the server companion context');
  assert.equal(context.accountId, identity.accountId);
  assert.equal(context.roomId, expectedRoomId);
  assert.equal(typeof identity.playerId, 'string');
  assert.ok(identity.playerId.length > 0);
  assert.equal(context.playerId, identity.playerId);
  assert.equal(context.animalId, catalog.animal.id);
  assert.equal(context.animalName, catalog.animal.name);
  assert.equal(context.effectiveAnimalId, catalog.animal.id);
  assert.equal(context.skillName, catalog.animal.skill);
  assert.equal(context.skillDescription, [catalog.animal.when, catalog.animal.rules, catalog.animal.note].filter(Boolean).join('\n'),
    'Native skill text must come from the same server catalog as the official animal reference');
  assert.equal(context.skillMode, 'active');
  assert.equal(context.skillPassive, false);
  // The live-test factory has already declared owl at round six and started
  // play. Its real one-use skill must stay consumed; this acceptance scenario
  // must not manufacture another activation or alter its battle-rule evidence.
  assert.equal(context.skillState, 'used');
  assert.deepEqual(context.skillStages, ['pre']);
  assert.equal(context.skillTimingText, '赛前技能');
  assert.equal(context.skillStateText, '赛前技能 · 已发动');
  assert.equal(snapshot.tasks.some(task => task.actionKey === 'legacy.request-skill'), false);
  assert.ok(Array.isArray(context.receivedNotifications));
  assert.ok(context.receivedNotifications.every(task => task.roomId === expectedRoomId
    && task.actionKey === 'legacy.acknowledge-skill' && task.taskSchemaVersion === 1 && task.status === 'effective'
    && task.fields.every(field => field.widget === 'info') && task.submitPayload === undefined));
  assert.equal(context.accountProof, undefined);
}
async function startAgent(fixtureFile, agentDataDir = dataDir) {
  activeDataDir = agentDataDir;
  agent = spawn(agentExe, ['--headless', '--from-now', '--data-dir', activeDataDir, '--fixed-server', webOrigin, '--fixture-input', fixtureFile], { windowsHide: true, stdio: 'ignore' });
  await waitFor('Agent IPC', async () => ipc('getStatus').catch(() => false));
}
async function stopAgent() {
  if (!agent || agent.exitCode !== null) return;
  try { await ipc('shutdown'); await Promise.race([once(agent, 'exit'), delay(3000)]); } catch {}
  if (agent.exitCode === null) { agent.kill(); await once(agent, 'exit').catch(() => {}); }
  agent = null;
}
async function drain(bytes) {
  return waitFor('semantic queue drain', async () => {
    const status = await ipc('getStatus');
    return status.pendingFrames === 0 && status.sources.some(s => BigInt(s.spooledOffset ?? '0') >= BigInt(bytes)) ? status : false;
  });
}
async function parseAndDeliver() {
  for (let i = 0; i < 10; i++) {
    await execute('dotnet', [workerDll, '--once'], { windowsHide: true, timeout: 60000, env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: secret } });
    if ((await platform.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_parser_runs r JOIN platform_captures c ON c.id=r.capture_id WHERE r.committed_seq<c.input_seq')).rows[0].n === 0) break;
  }
  for (let i = 0; i < 100; i++) if (!await deliverLiveTestFacts(platform.platformStore, { legacyOrigin: webOrigin, internalToken: secret })) break;
}
try {
  await admin.query('CREATE DATABASE ' + database); created = true;
  accountServer = await createServer({ dataFile: join(directory, 'website-rooms.json'), mengConfig: null });
  const accountOrigin = await listen(accountServer);
  await json(accountOrigin, '/api/auth/register', { name: '本机#1000', password, inviteCode: accountServer.accounts.pendingBootstrapInvite().code });
  const actualLogin = await json(accountOrigin, '/api/auth/login', { name: '本机#1000', password });
  assert.equal(actualLogin.value.account.name, '本机#1000');
  const authority = createNativeAccountAuthority(accountOrigin);
  platform = await createPlatformApp({ connectionString: dbUrl.href, internalToken: secret, pairingSecret: secret,
    bridge: async (action, body, headers) => {
      const response = await fetch(webOrigin + '/internal/platform/v1/' + action, { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret, ...headers }, body: JSON.stringify(body) });
      const value = await response.json(); if (!response.ok) throw Object.assign(new Error(value.error ?? value.code), { statusCode: response.status, code: value.code }); return value;
    } });
  // createPlatformApp is already ready, so observe its native request stream
  // and existing store entry points without changing production hooks. Only
  // route counts and byte counts are retained; credentials/bodies are omitted.
  platform.server.on('request', request => {
    const path = request.url.split('?')[0];
    if (path === '/collector/v1/sessions/login') requests.logins++;
    if (path === '/collector/v1/sessions/handshake') requests.handshakes++;
    if (path === '/api/v1/me/tasks') requests.tasks++;
    if (/^\/collector\/v1\/captures\//.test(path)) requests.ingestion++;
    const compact = /^\/collector\/v1\/captures\/([^/]+)\/events$/.exec(path);
    if (compact) {
      requests.compact++;
      compactRequests.push({ captureId: decodeURIComponent(compact[1]), bytes: Number(request.headers['content-length']) });
    }
  });
  const newNativeSession = platform.platformStore.newNativeSession.bind(platform.platformStore);
  platform.platformStore.newNativeSession = async (...args) => {
    if (args[5] !== undefined) { assert.equal(args[4], undefined); deviceResumeLogins++; }
    return newNativeSession(...args);
  };
  const nativeHandshake = platform.platformStore.nativeHandshake.bind(platform.platformStore);
  platform.platformStore.nativeHandshake = async (...args) => {
    assert.equal(typeof args[4]?.gameActive, 'boolean', 'Actual Agent handshakes must include live game presence');
    return nativeHandshake(...args);
  };
  const accept = platform.platformStore.acceptObservations.bind(platform.platformStore);
  platform.platformStore.acceptObservations = async (...args) => {
    batchCalls++; batchEvents += args[2].length;
    const index = compactRequests.findIndex(request => request.captureId === args[0]);
    if (index >= 0) {
      const request = compactRequests.splice(index, 1)[0];
      assert.ok(Number.isSafeInteger(request.bytes) && request.bytes > 0 && request.bytes <= 512 * 1024, 'Actual compact HTTP body must have a bounded Content-Length');
      const expandedBytes = Buffer.byteLength(JSON.stringify({ observations: args[2] }));
      compactEvents += args[2].length; compactBytes += request.bytes; legacyBytes += expandedBytes;
      if (compactSamples.length < 8) compactSamples.push({ events: args[2].length, compactBytes: request.bytes, legacyBytes: expandedBytes });
    }
    return accept(...args);
  };
  await platform.listen({ port: 0, host: '127.0.0.1' }); platformOrigin = platform.server.address() && `http://127.0.0.1:${platform.server.address().port}`;
  web = await createServer({ dataFile: join(directory, 'test-rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
    platformInternalToken: secret, platformApiOrigin: platformOrigin, platformAccountCookieName: 'zoo_live_test',
    platformNativeAccountAuthority: authority, platformMatchSummary: matchSummary,
    extension: context => createLiveTestHttp(context, { internalToken: secret, platformOrigin, nativeAccountAuthority: authority, workspaceOnly: true }) });
  webOrigin = await listen(web);
  const fixtureFile = join(directory, 'Power.log'); await writeFile(fixtureFile, 'private old bytes\n'); let bytes = Buffer.byteLength('private old bytes\n');
  await startAgent(fixtureFile);
  const before = await ipc('getStatus'); assert.equal(before.captureEnabled, false); assert.equal(before.connectionState, 'consent_required');
  const signed = await ipc('login', { name: '本机#1000', password, privacyAccepted: true, privacyVersion: '2026-10-16', rememberMe: false });
  assert.equal(signed.accountName, actualLogin.value.account.name); assert.equal(signed.accountId, actualLogin.value.account.id);
  assert.equal(signed.privacyAccepted, true); assert.equal(signed.captureEnabled, true);
  assert.equal(signed.rememberMe, false); await assertNoSavedAccount();
  const claimed = await json(webOrigin, '/api/live-test/claim', {}); cookie = claimed.response.headers.getSetCookie()[0].split(';')[0];
  const firstRoom = signed.roomId, firstCapture = signed.captureId;
  assert.equal(claimed.value.roomId, firstRoom);
  const owlCatalog = (await json(webOrigin, '/api/animals/23')).value;
  const firstIdentity = { ...signed, playerId: (await current(firstRoom)).playerId };
  const firstTasks = await ipc('getTasks');
  assert.equal(firstTasks.tasks.some(t => t.actionKey === 'collector.confirm-ready'), false);
  assertCompanionSnapshot(firstTasks, firstIdentity, firstRoom, owlCatalog);
  assertCompanionSnapshot(await ipc('getTasks'), firstIdentity, firstRoom, owlCatalog);
  check('Actual Agent getTasks preserves authenticated room identity and server catalog skill text while keeping the already-declared owl consumed');
  await waitFor('automatic current source', async () => (await ipc('getStatus')).sources.length > 0);
  await ipc('handshake');
  assert.equal((await current()).collectorPresence?.state, 'waiting_game');
  check('Real website password + first consent automatically authenticate the Windows Agent and room without pairing or a ready task');
  const fixture = await readFile(resolve('tools/battle-collector/fixtures/live-bg-controller.powerlog'), 'utf8');
  await appendFile(fixtureFile, fixture); bytes += Buffer.byteLength(fixture); await drain(bytes); await parseAndDeliver();
  await ipc('handshake');
  const observed = await current();
  assert.equal(observed.roomId, firstRoom); assert.equal(observed.gameRound, 3); assert.equal(observed.phase, 'recruit');
  assert.equal(observed.collectorPresence?.state, 'in_game', JSON.stringify({
    presence: observed.collectorPresence, devices: (await platform.platformStore.liveDev(firstRoom)).devices,
    agent: (({ gameActive, gameRound, connectionState, lastError }) => ({ gameActive, gameRound, connectionState, lastError }))(await ipc('getStatus')) }));
  assert.equal(observed.battles.length, 1); assert.equal(observed.battles[0].outcome, 'loss'); assert.equal(observed.battles[0].baseDelta, -0.5);
  const dev = (await json(webOrigin, '/api/live-test/dev', undefined, { cookie })).value;
  assert.ok(dev.streams[0].lastBoard.friendlyBoard.length > 0); assert.ok(dev.streams[0].lastRecruitment.board.some(c => c.entityId === 615));
  assert.ok(batchEvents > batchCalls && batchCalls > 0);
  assert.ok(requests.compact > 0 && compactEvents > 0, 'Negotiated real Agent uploads must reach /events');
  assert.ok(compactBytes < legacyBytes, 'Actual compact requests must reduce the equivalent decoded legacy batch bytes');
  check('Actual Core fixture advances round three, maps the opponent, adjudicates owl evidence and displays the live lineup using batched events');
  const death = 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=107 tag=DAMAGE value=30\n'
    + 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8\n'
    + 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n';
  await appendFile(fixtureFile, death); bytes += Buffer.byteLength(death); await drain(bytes); await parseAndDeliver();
  await ipc('handshake');
  const ended = await current(); assert.equal(ended.participants.find(p => p.playerId === ended.playerId).rank, 8);
  assert.equal(ended.collectorPresence?.state, 'waiting_game'); assert.equal(ended.gameRound, 3);
  check('A completed game reports waiting through the actual Agent handshake while preserving its last round and rank as history');
  check('Observed persistent local death and final placement are recorded without guessing unseen remote ranks');
  await appendFile(fixtureFile, fixture); bytes += Buffer.byteLength(fixture); const secondStatus = await drain(bytes); await parseAndDeliver();
  await ipc('handshake');
  const second = await current(); assert.notEqual(second.roomId, firstRoom); assert.notEqual(secondStatus.captureId, firstCapture);
  assert.equal(second.gameRound, 3); assert.equal(second.battles.length, 1);
  assert.equal(second.collectorPresence?.state, 'in_game');
  assertCompanionSnapshot(await ipc('getTasks'), { ...signed, playerId: second.playerId }, second.roomId, owlCatalog);
  const old = await current(firstRoom); assert.equal(old.battles.length, 1); assert.equal(old.roomId, firstRoom);
  assert.ok(second.history.some(r => r.roomId === firstRoom));
  check('A second CREATE_GAME automatically receives a new room/capture; old evidence remains in the old history');
  const power = line => 'D 19:22:04.4780338 GameState.DebugPrintPower() - ' + line + '\n';
  const outcomeFixture = [
    'TAG_CHANGE Entity=GameEntity tag=TURN value=6',
    'TAG_CHANGE Entity=对手#2000 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4',
    'TAG_CHANGE Entity=GameEntity tag=3533 value=1', 'TAG_CHANGE Entity=GameEntity tag=3533 value=0',
    'BLOCK_START BlockType=DEATHS Entity=GameEntity EffectCardId= EffectIndex=0 Target=0 SubOption=-1',
    'TAG_CHANGE Entity=615 tag=ZONE value=GRAVEYARD', 'TAG_CHANGE Entity=1013 tag=ZONE value=GRAVEYARD', 'BLOCK_END',
    'TAG_CHANGE Entity=GameEntity tag=TURN value=7', 'TAG_CHANGE Entity=GameEntity tag=TURN value=8',
    'TAG_CHANGE Entity=1010 tag=ZONE value=PLAY', 'TAG_CHANGE Entity=1010 tag=ATK value=15',
    'BLOCK_START BlockType=ATTACK Entity=[entityName=米尔菲丝 id=1010 zone=PLAY zonePos=0 cardId=TB_BaconShop_HERO_72 player=16] EffectCardId= EffectIndex=0 Target=107 SubOption=-1',
    'BLOCK_START BlockType=TRIGGER Entity=9000 EffectCardId=TB_Bacon_Secrets_12 EffectIndex=0 Target=107 SubOption=-1',
    'TAG_CHANGE Entity=107 tag=IMMUNE value=1', 'BLOCK_END', 'BLOCK_END',
    'TAG_CHANGE Entity=GameEntity tag=TURN value=9'
  ].map(power).join('');
  await appendFile(fixtureFile, outcomeFixture); bytes += Buffer.byteLength(outcomeFixture); await drain(bytes); await parseAndDeliver();
  const resolved = await current();
  assert.equal(resolved.battles.find(b => b.gameRound === 3).outcome, 'tie');
  assert.equal(resolved.battles.find(b => b.gameRound === 3).baseDelta, 0);
  assert.equal(resolved.battles.find(b => b.gameRound === 4).outcome, 'loss');
  assert.equal(resolved.battles.find(b => b.gameRound === 4).baseDelta, -0.5);
  assert.equal(resolved.battles.length, 3);
  check('Complete double-clear logs prove a tie and an Ice Block hero attack proves defeat with zero damage through the published Agent and real owl rules');
  const metrics = (await platform.platformStore.pool.query('SELECT sum(raw_bytes)::text AS raw,sum(event_bytes)::text AS events FROM platform_captures')).rows[0];
  assert.equal(metrics.raw, '0'); assert.ok(BigInt(metrics.events) > 0n);
  await stopAgent();
  const local = new DatabaseSync(join(dataDir, 'spool', 'spool.db'), { readOnly: true });
  try { assert.equal(local.prepare('SELECT count(*) AS n FROM semantic_journal').get().n, 0); }
  finally { local.close(); }
  await assertNoSavedAccount();
  const originalSessions = (await platform.platformStore.pool.query('SELECT id FROM platform_native_sessions WHERE account_id=$1 ORDER BY id', [signed.accountId])).rows;
  const requestsBeforeRestart = { ...requests }, resumesBeforeRestart = deviceResumeLogins;
  await startAgent(fixtureFile);
  const locked = await ipc('getStatus');
  assert.equal(locked.connectionState, 'login_required'); assert.equal(locked.captureEnabled, false); assert.equal(locked.captureReady, false);
  assert.equal(locked.accountId, null); assert.equal(locked.rememberMe, false); assert.equal(locked.privacyAccepted, true);
  const gatedTasks = await ipc('getTasks'); assert.equal(gatedTasks.loginRequired, true); assert.deepEqual(gatedTasks.tasks, []);
  assert.equal(gatedTasks.companionContext, undefined, 'A locked Agent must not retain the previous account and room skill context');
  const cursors = locked.sources.map(source => [source.sourceEpoch, source.spooledOffset]);
  const gatedLog = 'D 19:22:05.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=TURN value=8\n';
  await appendFile(fixtureFile, gatedLog); bytes += Buffer.byteLength(gatedLog);
  await delay(1200);
  const stillLocked = await ipc('getStatus');
  assert.equal(stillLocked.captureEnabled, false); assert.equal(stillLocked.connectionState, 'login_required');
  assert.deepEqual(stillLocked.sources.map(source => [source.sourceEpoch, source.spooledOffset]), cursors);
  assert.equal(stillLocked.pendingFrames, locked.pendingFrames);
  assert.deepEqual(requests, requestsBeforeRestart, 'A restarted memory-only login must not handshake, read tasks or upload before password authentication');
  await assertNoSavedAccount();
  check('Without remember me, no account DPAPI or staging file exists; a full restart requires login and gates collection, tasks and platform requests');
  const passwordResumed = await ipc('login', { name: '本机#1000', password, rememberMe: false });
  assert.equal(passwordResumed.accountId, signed.accountId); assert.equal(passwordResumed.roomId, second.roomId); assert.equal(passwordResumed.captureId, secondStatus.captureId);
  assert.equal(passwordResumed.rememberMe, false); assert.equal(passwordResumed.captureEnabled, true); await assertNoSavedAccount();
  assert.equal(deviceResumeLogins, resumesBeforeRestart + 1);
  assert.deepEqual((await platform.platformStore.pool.query('SELECT id FROM platform_native_sessions WHERE account_id=$1 ORDER BY id', [signed.accountId])).rows, originalSessions);
  await drain(bytes); await parseAndDeliver();
  const afterPassword = await current(); assert.equal(afterPassword.roomId, second.roomId); assert.equal(afterPassword.battles.length, 3);
  assertCompanionSnapshot(await ipc('getTasks'), { ...passwordResumed, playerId: afterPassword.playerId }, second.roomId, owlCatalog);
  assert.ok(afterPassword.history.some(room => room.roomId === firstRoom)); assert.equal((await current(firstRoom)).battles.length, 1);
  check('Fresh website password plus the saved device restores the same native session, current room/capture and prior room history without an account token on disk');
  const remembered = await ipc('login', { name: '本机#1000', password, rememberMe: true });
  assert.equal(remembered.rememberMe, true); assert.equal(remembered.captureId, secondStatus.captureId);
  const encrypted = await readFile(join(dataDir, 'account.dpapi')); assert.equal(encrypted.includes(Buffer.from(password)), false);
  await assert.rejects(access(join(dataDir, 'account.dpapi.tmp')), { code: 'ENOENT' });
  await stopAgent();
  await startAgent(fixtureFile);
  const resumed = await waitFor('saved login handshake', async () => { const s = await ipc('getStatus'); return s.captureEnabled ? s : false; });
  assert.equal(resumed.accountId, signed.accountId); assert.equal(resumed.privacyAccepted, true); assert.equal(resumed.captureId, secondStatus.captureId);
  await waitFor('restart gap drained', async () => (await ipc('getStatus')).pendingFrames === 0);
  await parseAndDeliver();
  assert.equal((await current()).roomId, second.roomId); assert.equal((await current()).battles.length, 3);
  assert.ok((await platform.platformStore.pool.query("SELECT count(*)::int AS n FROM platform_game_events WHERE body->>'kind'='coverage_gap' AND body->'data'->>'reason'='local_parser_state_lost_waiting_for_new_game'")).rows[0].n > 0);
  check('DPAPI login reconnects after restart, preserves room history, records continuity loss and never replays raw history');
  assert.equal(compactRequests.length, 0, 'All compact uploads reached the existing batch store');
  report.transport = { requests: { ...requests }, compactEvents, compactBytes, equivalentLegacyBatchBytes: legacyBytes,
    savedFraction: Number((1 - compactBytes / legacyBytes).toFixed(4)), samples: compactSamples };
  check('Real negotiated /events traffic uses numeric dictionaries and sends fewer HTTP body bytes than equivalent decoded legacy batches');

  // Keep the owl history immutable. A separate ordinary website and Agent
  // profile exercise the native command path without the live-test factory's
  // already-approved declaration or its automatic room/session routing.
  await stopAgent();
  const owlSkillsBefore = [firstRoom, second.roomId].map(id => structuredClone(web.tournamentEngine.getPrivateRoom(id).current.skills));
  skillWeb = await createServer({ dataFile: join(directory, 'native-skill-rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
    engineOptions: { godWorkflowVersion: 1 }, platformInternalToken: secret, platformApiOrigin: platformOrigin,
    platformNativeAccountAuthority: authority });
  webOrigin = await listen(skillWeb); // The injected platform bridge uses this test origin too.
  const skillEngine = skillWeb.tournamentEngine;
  const skillJudge = skillEngine.createSession({ name: '技能验收裁判#3000', role: 'judge' });
  const skillActors = Array.from({ length: 8 }, (_, i) => skillEngine.createSession({
    name: i === 0 ? actualLogin.value.account.name : `技能验收席${i + 1}#300${i}`, role: 'player' }));
  const skillRoomId = skillEngine.createRoom(skillJudge.token, { title: '真实 Agent 技能验收', plannedRounds: 1 }).id;
  const skillRoom = () => skillEngine.getPrivateRoom(skillRoomId);
  const skillAct = (actor, type, payload = {}) => skillEngine.action(skillRoomId, actor.token, { type, ...payload, revision: skillRoom().revision });
  skillActors.forEach((actor, i) => skillAct(actor, 'join', { seat: i + 1 }));
  const skillPlayerId = skillRoom().players[0].id;
  // Control only the isolated draw's RNG; all picks, stage transitions and
  // passive registrations still run through the ordinary engine actions.
  const drawPool = Array.from({ length: 28 }, (_, i) => i + 1).filter(id => ![1, 14].includes(id));
  const fixtureRoles = [9, 8, 5, 11, 20, 21, 24, 27];
  const desiredDraw = [...fixtureRoles, ...drawPool.filter(id => !fixtureRoles.includes(id))];
  const drawRandom = [7, 6, 5, 4, 3, 2, 1];
  for (let i = drawPool.length - 1; i > 0; i--) {
    const j = drawPool.indexOf(desiredDraw[i]); drawRandom.push(j);
    [drawPool[i], drawPool[j]] = [drawPool[j], drawPool[i]];
  }
  const originalRandom = skillEngine.randomInt;
  skillEngine.randomInt = max => { const value = drawRandom.shift(); assert.ok(Number.isInteger(value) && value >= 0 && value < max); return value; };
  try { skillAct(skillJudge, 'draw'); } finally { skillEngine.randomInt = originalRandom; }
  assert.equal(drawRandom.length, 0);
  assert.deepEqual(skillRoom().players.map(player => skillRoom().current.picks[player.id]), fixtureRoles);
  skillAct(skillJudge, 'advance'); skillAct(skillJudge, 'start_game');
  const skillFixtureFile = join(directory, 'NativeSkill.Power.log'); await writeFile(skillFixtureFile, '');
  await startAgent(skillFixtureFile, join(directory, 'skill-agent'));
  const skillSigned = await ipc('login', { name: actualLogin.value.account.name, password,
    privacyAccepted: true, privacyVersion: '2026-10-16', rememberMe: false });
  assert.equal(skillSigned.accountId, signed.accountId); assert.equal(skillSigned.roomId, skillRoomId);
  const skillSnapshot = await ipc('getTasks');
  assert.equal(skillSnapshot.companionContext.accountId, signed.accountId);
  assert.equal(skillSnapshot.companionContext.roomId, skillRoomId);
  assert.equal(skillSnapshot.companionContext.playerId, skillPlayerId);
  assert.equal(skillSnapshot.companionContext.animalId, 9);
  assert.equal(skillSnapshot.companionContext.skillState, 'available');
  const activation = skillSnapshot.tasks.find(task => task.actionKey === 'legacy.request-skill');
  assert.ok(activation, 'The actual Agent must receive a legal active skill task');
  assert.ok(activation.fields.some(field => field.key === 'effectiveRound' && field.widget === 'integer'));
  const activationCommand = { roomId: skillRoomId, commandId: randomUUID(), taskId: activation.taskId,
    actionRevision: activation.actionRevision, payload: { effectiveRound: 4, confirmed: true } };
  const activationReceipt = await ipc('submitCommand', activationCommand);
  assert.equal(activationReceipt.status, 'effective'); assert.equal(activationReceipt.result.actionKey, 'legacy.request-skill');
  const rabbitRequests = () => skillRoom().current.skills.filter(request => request.playerId === skillPlayerId && request.roleId === 9 && request.actorType !== 'god');
  assert.equal(rabbitRequests().length, 1); assert.equal(rabbitRequests()[0].status, 'pending');
  assert.deepEqual(rabbitRequests()[0].payload, { effectiveRound: 4, gameRound: 3 });
  const activatedRevision = skillRoom().revision;
  assert.deepEqual(await ipc('submitCommand', activationCommand), activationReceipt);
  assert.deepEqual(await ipc('getCommand', { commandId: activationCommand.commandId }), activationReceipt);
  assert.equal(rabbitRequests().length, 1); assert.equal(skillRoom().revision, activatedRevision);
  assert.equal((await platform.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_commands WHERE id=$1', [activationCommand.commandId])).rows[0].n, 1);
  check('Actual Agent IPC getTasks and submitCommand activate the ordinary rabbit once, persist an effective receipt and reuse it on duplicate UUID');

  skillAct(skillJudge, 'acknowledge_skill', { requestId: rabbitRequests()[0].id });
  assert.ok(rabbitRequests()[0].collaboration.playerIds.includes(skillPlayerId));
  // The rabbit applicant already knows their own declaration; the engine
  // records that receipt automatically. Use another player's real cat notice
  // to exercise the Agent's manual acknowledgement instead.
  assert.ok(rabbitRequests()[0].collaboration.acknowledgedPlayerIds.includes(skillPlayerId));
  const catPlayerId = skillRoom().players[1].id;
  skillAct(skillActors[1], 'request_skill', { payload: { effectiveRound: 5, gameRound: 4 } });
  const catRequest = () => skillRoom().current.skills.find(request => request.playerId === catPlayerId && request.roleId === 8 && request.actorType !== 'god');
  assert.ok(catRequest()); assert.equal(catRequest().status, 'pending');
  skillAct(skillJudge, 'acknowledge_skill', { requestId: catRequest().id });
  assert.ok(catRequest().collaboration.playerIds.includes(skillPlayerId));
  assert.equal(catRequest().collaboration.acknowledgedPlayerIds.includes(skillPlayerId), false);
  const notice = await waitFor('another player\'s skill notification', async () => {
    const snapshot = await ipc('getTasks');
    return snapshot.tasks.find(task => task.actionKey === 'legacy.acknowledge-skill' && task.taskId.includes(`:${catRequest().id}:`)) || false;
  });
  assert.ok(notice.fields.every(field => field.widget === 'info'));
  assert.equal(notice.submitLabel, '收到'); assert.deepEqual(notice.submitPayload, { confirmed: true });
  const acknowledgementCommand = { roomId: skillRoomId, commandId: randomUUID(), taskId: notice.taskId,
    actionRevision: notice.actionRevision, payload: notice.submitPayload };
  const acknowledgementReceipt = await ipc('submitCommand', acknowledgementCommand);
  assert.equal(acknowledgementReceipt.status, 'effective');
  assert.ok(catRequest().collaboration.acknowledgedPlayerIds.includes(skillPlayerId));
  assert.deepEqual(await ipc('submitCommand', acknowledgementCommand), acknowledgementReceipt);
  const received = await waitFor('acknowledged notification history', async () => {
    const snapshot = await ipc('getTasks');
    return !snapshot.tasks.some(task => task.taskId === notice.taskId)
      && snapshot.companionContext?.receivedNotifications?.some(task => task.taskId === notice.taskId && task.status === 'effective') ? snapshot : false;
  });
  const receivedNotice = received.companionContext.receivedNotifications.find(task => task.taskId === notice.taskId);
  assert.ok(receivedNotice); assert.equal(receivedNotice.roomId, skillRoomId); assert.equal(receivedNotice.status, 'effective');
  assert.equal(receivedNotice.taskSchemaVersion, 1); assert.ok(receivedNotice.fields.every(field => field.widget === 'info'));
  assert.equal(receivedNotice.submitPayload, undefined);
  assert.ok((await ipc('getTasks')).companionContext.receivedNotifications.some(task => task.taskId === notice.taskId && task.status === 'effective'));
  assert.deepEqual([firstRoom, second.roomId].map(id => web.tournamentEngine.getPrivateRoom(id).current.skills), owlSkillsBefore);
  check('Actual Agent IPC receives a real skill notification, submits the fixed acknowledgement and receives server-backed read-only history on later polls');
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error.stack; throw error; }
finally {
  await stopAgent();
  await platform?.close();
  for (const server of [skillWeb, web, accountServer]) if (server) { server.closeAllConnections(); await new Promise(r => server.close(r)); }
  if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)'); await admin.end();
  report.finishedAt = new Date().toISOString(); await writeFile(resolve('outputs/native-agent-e2e-report.json'), JSON.stringify(report, null, 2));
  await rm(directory, { recursive: true, force: true });
}
