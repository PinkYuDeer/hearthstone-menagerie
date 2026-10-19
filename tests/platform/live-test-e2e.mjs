// Explicit opt-in: isolated PostgreSQL/SQLite, actual Windows Agent/DPAPI, semantic Core fixture.
import assert from 'node:assert/strict';
import pg from 'pg';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';
import { matchSummary } from '../../lib/live-test-room.mjs';
import { deliverLiveTestFacts } from '../../services/platform/live-test-consumer.ts';

if (process.platform !== 'win32' || !process.env.LIVE_TEST_E2E_DATABASE_URL) throw new Error('Windows and isolated LIVE_TEST_E2E_DATABASE_URL required.');
const execute = promisify(execFile), database = 'zoo_live_acceptance_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString: process.env.LIVE_TEST_E2E_DATABASE_URL });
await admin.query('CREATE DATABASE ' + database);
const dbUrl = new URL(process.env.LIVE_TEST_E2E_DATABASE_URL); dbUrl.pathname = '/' + database;
await mkdir(resolve('outputs'), { recursive: true });
const directory = await mkdtemp(resolve('outputs/live-test-e2e-')), dataDir = join(directory, 'agent');
const agentExe = resolve(process.env.ZOO_AGENT_EXE ?? 'tools/zoo-platform/artifacts/dist/Zoo.Agent.exe');
const workerDll = resolve('tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
const secret = randomBytes(32).toString('hex'), platformOrigin = 'http://127.0.0.1:44182';
let legacy, platform, agent, legacyOrigin, cookie;
let legacyPort = 0;
const report = { startedAt: new Date().toISOString(), checks: [] };
const check = label => { report.checks.push(label); console.log('PASS', label); };
const delay = ms => new Promise(r => setTimeout(r, ms));
const ipc = async (op, args = {}) => JSON.parse((await execute(agentExe, ['--data-dir', dataDir, '--ipc', op, '--args-json', JSON.stringify(args)], { windowsHide: true, timeout: 30000 })).stdout);
async function waitFor(fn) { for (let i = 0; i < 80; i++) { const v = await fn().catch(() => null); if (v) return v; await delay(250); } throw new Error('Timed out'); }
const post = async (path, body) => { const response = await fetch(legacyOrigin + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return { response, value }; };
const get = async () => { const r = await fetch(legacyOrigin + '/api/live-test/current', { headers: { cookie } }); assert.equal(r.status, 200); return r.json(); };
const getDev = async () => { const r = await fetch(legacyOrigin + '/api/live-test/dev', { headers: { cookie } }); assert.equal(r.status, 200); return r.json(); };
async function openLegacy() {
  legacy = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
    platformInternalToken: secret, platformApiOrigin: platformOrigin, platformAccountCookieName: 'zoo_live_test', platformMatchSummary: matchSummary,
    extension: context => createLiveTestHttp(context, { internalToken: secret, platformOrigin }) });
  legacy.listen(legacyPort, '127.0.0.1'); await once(legacy, 'listening'); legacyPort = legacy.address().port; legacyOrigin = `http://127.0.0.1:${legacyPort}`;
}
async function parseAndDeliver() {
  await execute('dotnet', [workerDll, '--once'], { windowsHide: true, timeout: 60000, env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: secret } });
  for (let i = 0; i < 50; i++) if (!await deliverLiveTestFacts(platform.platformStore, { legacyOrigin, internalToken: secret })) break;
}
try {
  await openLegacy();
  platform = await createPlatformApp({ connectionString: dbUrl.href, internalToken: secret, pairingSecret: randomBytes(32).toString('hex'), publicOrigin: legacyOrigin, pairingVerificationPath: '/live-test.html', bridge: async (action, body, headers) => {
    const r = await fetch(new URL('/internal/platform/v1/' + action, legacyOrigin), { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret, ...headers }, body: JSON.stringify(body) });
    const v = await r.json(); if (!r.ok) throw Object.assign(new Error(JSON.stringify(v)), { statusCode: r.status }); return v;
  } });
  await platform.listen({ port: 44182, host: '127.0.0.1' });
  let batchRequests = 0, batchedObservations = 0;
  const acceptBatch = platform.platformStore.acceptObservations.bind(platform.platformStore);
  platform.platformStore.acceptObservations = async (...args) => {
    batchRequests++; batchedObservations += args[2].length; return acceptBatch(...args);
  };
  const unauthorized = await fetch(legacyOrigin + '/api/live-test/current'); assert.equal(unauthorized.status, 401);
  const cross = await fetch(legacyOrigin + '/api/live-test/claim', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example' }, body: '{}' }); assert.equal(cross.status, 403);
  const claimed = await post('/api/live-test/claim', { name: '验收玩家' }); cookie = claimed.response.headers.getSetCookie()[0].split(';')[0];
  assert.equal(cookie.startsWith('zoo_live_test='), true); assert.equal(claimed.value.participants.length, 8);
  const roomId = claimed.value.roomId; check('Isolated cookie, protected mutation and eight real initialized seats');
  const fixtureFile = join(directory, 'Power.log'); await writeFile(fixtureFile, 'old private lines\n');
  agent = spawn(agentExe, ['--headless', '--from-now', '--data-dir', dataDir, '--server', legacyOrigin + '/live-test.html', '--fixture-input', fixtureFile], { windowsHide: true, stdio: 'ignore' });
  await waitFor(() => ipc('getStatus')); const pairing = await ipc('pair', { deviceName: 'Live fixture acceptance' });
  assert.equal((await ipc('getStatus')).serverUrl, legacyOrigin);
  assert.equal(new URL(pairing.verificationUri).origin, legacyOrigin);
  assert.equal(new URL(pairing.verificationUri).searchParams.get('code'), pairing.userCode);
  await post('/api/live-test/pair', { userCode: pairing.userCode }); await ipc('pollPair');
  assert.equal((await ipc('getTasks')).matchSummary.roomId, roomId);
  check('Windows Agent pairs through the website origin, receives its verification page and matchSummary');
  const details = (await getDev()).detailEventKinds;
  assert.ok(details.includes('recruitment_snapshot'));
  await post('/api/live-test/capture-plan', { eventKinds: ['board_snapshot', 'recruitment_snapshot'] });
  const subscribed = (await ipc('getTasks')).capturePlan.eventKinds;
  assert.ok(subscribed.includes('combat_result') && subscribed.includes('recruitment_snapshot') && !subscribed.includes('shop_snapshot'));
  await ipc('start', { authorized: true });
  await waitFor(async () => (await ipc('getStatus')).sources.length > 0);
  const fixture = await readFile(resolve('tools/battle-collector/fixtures/live-bg-controller.powerlog'), 'utf8');
  await appendFile(fixtureFile, fixture);
  let fixtureBytes = Buffer.byteLength('old private lines\n' + fixture);
  await waitFor(async () => { const s = await ipc('getStatus'); return s.pendingFrames === 0 && s.sources.some(source => source.SourceKind?.startsWith?.('semantic-') || source.sourceKind?.startsWith?.('semantic-')) && BigInt(s.sources[0].spooledOffset ?? s.sources[0].SpooledOffset ?? '0') >= BigInt(fixtureBytes); });
  await parseAndDeliver();
  const status = await get();
  assert.equal(status.gameRound, 3); assert.equal(status.phase, 'recruit');
  assert.ok(status.participants.some(p => p.fullBattleTag === '对手#2000' && p.managed));
  assert.equal(status.battles.length, 1); assert.equal(status.battles[0].outcome, 'loss'); assert.equal(status.battles[0].baseDelta, -0.5); assert.equal(status.battles[0].skillDelta, null);
  assert.equal(legacy.tournamentEngine.getPrivateRoom(roomId).current.battleReports.length, 1);
  const captureMetrics = (await platform.platformStore.pool.query('SELECT raw_bytes,event_bytes FROM platform_captures LIMIT 1')).rows[0];
  assert.equal(Number(captureMetrics.raw_bytes), 0);
  assert.ok(Number(captureMetrics.event_bytes) > 0);
  // The compact semantic envelope has JSON framing overhead on a tiny fixture;
  // production logs are much larger. Keep the acceptance bound explicit while
  // proving that no raw frame bytes entered the transport.
  assert.ok(Number(captureMetrics.event_bytes) < 128 * 1024);
  check('New log bytes → local Core semantics → actual round, opponent mapping and approved owl score without raw upload');
  const live = (await getDev()).streams[0];
  assert.ok(live.lastBoard?.friendlyBoard.length > 0);
  assert.ok(live.lastRecruitment?.board.some(card => card.entityId === 615));
  assert.ok(batchRequests > 0 && batchedObservations > batchRequests);
  check('Real Agent combines semantic requests and dev API exposes observed combat and live recruitment lineups');
  await post('/api/live-test/capture-plan', { eventKinds: [] }); await ipc('getTasks');
  const appendAttack = async value => {
    const text = `D 19:21:05.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=615 tag=ATK value=${value}\n`;
    await appendFile(fixtureFile, text); fixtureBytes += Buffer.byteLength(text);
    await waitFor(async () => { const s = await ipc('getStatus'); return s.pendingFrames === 0 && BigInt(s.sources[0].spooledOffset ?? s.sources[0].SpooledOffset ?? '0') >= BigInt(fixtureBytes); });
  };
  await appendAttack(7);
  assert.equal((await getDev()).streams[0].lastRecruitment.eventId, live.lastRecruitment.eventId);
  await post('/api/live-test/capture-plan', { eventKinds: details }); await ipc('getTasks');
  await appendAttack(9);
  const updated = (await getDev()).streams[0].lastRecruitment;
  assert.notEqual(updated.eventId, live.lastRecruitment.eventId);
  assert.equal(updated.board.find(card => card.entityId === 615).attack, 9);
  check('Website subscriptions reach Agent: disabled details stay historical and re-enabled lineup updates on the next change');
  await parseAndDeliver(); assert.equal((await get()).battles.length, 1);
  check('Parser and outbox retries cannot duplicate skill reports');
  const end = 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=107 tag=DAMAGE value=30\n'
    + 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=107 tag=PLAYER_LEADERBOARD_PLACE value=8\n'
    + 'D 19:22:04.4780338 GameState.DebugPrintPower() - TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE\n';
  await appendFile(fixtureFile, end);
  await waitFor(async () => { const s = await ipc('getStatus'); return s.pendingFrames === 0 && BigInt(s.sources[0].spooledOffset ?? s.sources[0].SpooledOffset ?? '0') >= BigInt(fixtureBytes + Buffer.byteLength(end)); });
  await parseAndDeliver(); const ended = await get(); assert.equal(ended.status, 'review_required');
  assert.equal(ended.participants.find(p => p.playerId === ended.playerId).rank, 8);
  assert.equal(ended.participants.filter(p => p.managed && p.rank !== null).length, 0);
  check('Persistent death and final placement auto-fill local elimination; unseen remote placements stay unknown');
  const before = await get(); legacy.closeAllConnections(); await new Promise(r => legacy.close(r)); legacy = null; await openLegacy();
  assert.deepEqual((await get()).battles, before.battles); assert.equal((await get()).roomId, roomId); check('SQLite room, evidence and isolated login survive website restart');
  const factRow = (await platform.platformStore.pool.query("SELECT f.body,r.id AS run_id,r.capture_id FROM platform_facts f JOIN platform_parser_runs r ON r.id=f.run_id WHERE f.body->>'kind'='combat_result' LIMIT 1")).rows[0];
  const pending = structuredClone(factRow.body); pending.factId = 'manual-acceptance-unknown-battle';
  pending.payload.sequence += 10000; pending.payload.gameRound = 3; pending.payload.data.round = 3;
  pending.payload.data.outcome = 'unknown'; pending.payload.data.damageApplied = null;
  pending.payload.data.issues = ['hero_attack_not_observed'];
  const delivered = await fetch(legacyOrigin + '/internal/platform/v1/live-test-facts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret }, body: JSON.stringify({ deliveryId: 'manual-acceptance-delivery', roomId, playerId: before.playerId, captureId: factRow.capture_id, runId: factRow.run_id, facts: [pending] }) });
  assert.equal(delivered.status, 200);
  const ranks = (await get()).participants.map((p, index) => ({ playerId: p.playerId, rank: index === 0 ? 8 : index, gameRound: index === 1 ? null : 3 }));
  const incomplete = await fetch(legacyOrigin + '/api/live-test/review', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ rankings: ranks }) });
  assert.equal(incomplete.status, 409);
  const opponent = before.participants.find(p => p.fullBattleTag === '对手#2000').playerId;
  const reviewed = await post('/api/live-test/review', { rankings: ranks, battles: [{ gameRound: 3, opponentId: opponent, outcome: 'win', confirmed: true }] }); assert.equal(reviewed.value.status, 'completed');
  assert.equal(legacy.tournamentEngine.getPrivateRoom(roomId).rounds[0].results.length, 8);
  assert.equal(reviewed.value.battles.find(b => b.gameRound === 3).confirmation, 'human');
  check('Missing battle evidence blocks silent settlement; explicit postgame review records human confirmation');
  check('One participant completes postgame confirmation and real eight-seat settlement');
  const reset = await post('/api/live-test/reset', {}); assert.notEqual(reset.value.roomId, roomId);
  const retired = await ipc('getTasks'); assert.equal(retired.matchSummary.roomId, roomId);
  assert.equal(legacy.tournamentEngine.getPrivateRoom(roomId).liveTest.retired, true);
  check('Preparing next room preserves the old evidence drain and keeps its device scoped to old room');
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error.stack; throw error; }
finally {
  if (agent && agent.exitCode === null) { try { await ipc('shutdown'); await Promise.race([once(agent, 'exit'), delay(3000)]); } catch {} if (agent.exitCode === null) agent.kill(); }
  await platform?.close(); if (legacy) { legacy.closeAllConnections(); await new Promise(r => legacy.close(r)); }
  await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)'); await admin.end();
  report.finishedAt = new Date().toISOString(); await writeFile(resolve('outputs/live-test-e2e-report.json'), JSON.stringify(report, null, 2));
  await rm(directory, { recursive: true, force: true });
}
