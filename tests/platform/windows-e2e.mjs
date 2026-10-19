// Opt-in acceptance: real Windows Agent + DPAPI/SQLite + HTTP + PostgreSQL + C# Core.
// Requires an isolated empty database. Never point this at production.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';

if (process.platform !== 'win32' || !process.env.PLATFORM_E2E_DATABASE_URL) throw new Error('Requires Windows and PLATFORM_E2E_DATABASE_URL (isolated database).');
const execute = promisify(execFile);
const root = resolve('.');
const agentExe = resolve(process.env.ZOO_AGENT_EXE ?? 'tools/zoo-platform/artifacts/windows-x64/Zoo.Agent.exe');
const workerDll = resolve(process.env.ZOO_PARSER_DLL ?? 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
await mkdir(resolve('outputs'), { recursive: true });
const directory = await mkdtemp(resolve('outputs/zoo-v01-acceptance-'));
const dataDir = join(directory, 'agent');
const secret = randomBytes(32).toString('hex');
const platformOrigin = 'http://127.0.0.1:44180';
let legacy, platform, agent;
let agentErrors = '';
const report = { version: '0.1.0', startedAt: new Date().toISOString(), checks: [] };
const check = label => { report.checks.push(label); console.log('PASS', label); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const ipc = async (operation, args = {}) => {
  const result = await execute(agentExe, ['--data-dir', dataDir, '--ipc', operation, '--args-json', JSON.stringify(args)], { windowsHide: true, timeout: 35000 });
  return JSON.parse(result.stdout);
};
async function waitFor(operation, label) {
  let last;
  for (let i = 0; i < 60; i++) { try { const result = await operation(); if (result) return result; } catch (error) { last = error; } await delay(250); }
  throw new Error('Timed out: ' + label, { cause: last });
}
try {
  legacy = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000, platformInternalToken: secret, platformApiOrigin: platformOrigin });
  legacy.listen(0, '127.0.0.1'); await once(legacy, 'listening');
  const legacyOrigin = `http://127.0.0.1:${legacy.address().port}`;
  platform = await createPlatformApp({ connectionString: process.env.PLATFORM_E2E_DATABASE_URL, internalToken: secret, pairingSecret: randomBytes(32).toString('hex'), legacyOrigin, publicOrigin: legacyOrigin });
  await platform.listen({ port: 44180, host: '127.0.0.1' });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const registration = await fetch(legacyOrigin + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Acceptance#2026', password: randomBytes(24).toString('hex'), inviteCode: invite.code }) });
  assert.equal(registration.status, 201);
  const cookie = registration.headers.getSetCookie().find(x => x.startsWith('zoo_account=')).split(';')[0];
  const engine = legacy.tournamentEngine;
  const judge = engine.createSession({ name: 'FixtureJudge#2026', role: 'judge' });
  const player = engine.createSession({ name: 'Acceptance#2026', role: 'player' });
  const other = engine.createSession({ name: 'FixtureOther#2026', role: 'player' });
  let room = engine.createRoom(judge.token, { title: 'Windows 0.1 acceptance fixture' });
  room = engine.action(room.id, player.token, { type: 'join', seat: 1, revision: room.revision });
  room = engine.action(room.id, other.token, { type: 'join', seat: 2, revision: room.revision });
  const playerId = room.players.find(p => p.name === player.name).id;
  const otherId = room.players.find(p => p.name === other.name).id;
  const privateRoom = engine.getPrivateRoom(room.id);
  privateRoom.phase = 'playing';
  privateRoom.current.skills = [{ id: 'acceptance-skill', status: 'approved', playerId: otherId, roleId: 4, payload: {}, targetIds: [playerId], collaboration: { mode: 'acknowledgement', playerIds: [playerId], acknowledgedPlayerIds: [], completedPlayerIds: [] } }];
  const fixture = resolve('tools/battle-collector/fixtures/replay-battle.powerlog');
  agent = spawn(agentExe, ['--headless', '--data-dir', dataDir, '--server', platformOrigin, '--fixture-input', fixture], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  agent.stderr.on('data', chunk => { agentErrors += chunk; });
  await waitFor(() => ipc('getStatus'), 'Agent IPC');
  const pairing = await ipc('pair', { deviceName: 'Acceptance Windows' });
  const approval = await fetch(legacyOrigin + '/api/v1/collector/pairings/approve', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ userCode: pairing.userCode, roomId: room.id }) });
  assert.equal(approval.status, 200, await approval.text());
  await ipc('pollPair');
  assert.equal((await ipc('getStatus')).pairingState, 'paired');
  check('Real account/seat pairing via old website proxy and DPAPI credential');
  await ipc('start', { authorized: true });
  const status = await waitFor(async () => {
    const status = await ipc('getStatus');
    return status.sources.length && status.pendingFrames === 0 && BigInt(status.sources[0].rawAcceptedOffset) > 0n ? status : null;
  }, 'durable upload');
  const firstSource = status.sources[0];
  const inputCount = (await platform.platformStore.pool.query('SELECT count(*)::int n FROM platform_inputs WHERE capture_id=$1', [status.captureId])).rows[0].n;
  assert.ok(inputCount >= 2);
  check('Real raw fixture collected, spooled, gzipped, uploaded and durably ACKed');
  await ipc('stop'); await ipc('start', { authorized: true }); await delay(600);
  const resumed = await ipc('getStatus');
  assert.equal(resumed.sources[0].sourceEpoch, firstSource.sourceEpoch);
  assert.equal(resumed.sources[0].spooledOffset, firstSource.spooledOffset);
  check('Pause/resume preserves source epoch and does not replay bytes');
  await ipc('stop');
  const workerEnv = { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: secret };
  await execute('dotnet', [workerDll, '--once'], { env: workerEnv, timeout: 60000, windowsHide: true });
  const countFacts = async () => (await platform.platformStore.pool.query('SELECT count(*)::int n FROM platform_facts f JOIN platform_parser_runs r ON r.id=f.run_id WHERE r.capture_id=$1', [status.captureId])).rows[0].n;
  const factCount = await countFacts(); assert.ok(factCount > 0);
  await execute('dotnet', [workerDll, '--once'], { env: workerEnv, timeout: 60000, windowsHide: true });
  assert.equal(await countFacts(), factCount);
  report.facts = factCount; report.inputs = inputCount;
  check('C# Worker generates durable Core facts; repeat lease does not duplicate them');
  const tasks = (await ipc('getTasks')).tasks;
  for (const task of tasks.filter(t => t.status === 'open')) {
    const command = { commandId: randomUUID(), roomId: room.id, taskId: task.taskId, actionRevision: task.actionRevision, payload: { confirmed: true } };
    const result = await ipc('submitCommand', command); assert.equal(result.status, 'effective', JSON.stringify(result));
    assert.deepEqual(await ipc('submitCommand', command), result);
    assert.deepEqual(await ipc('getCommand', { commandId: command.commandId }), result);
  }
  assert.deepEqual(engine.getPrivateRoom(room.id).current.skills[0].collaboration.acknowledgedPlayerIds, [playerId]);
  check('Desktop task command mutates real legacy engine exactly once; receipt survives retry');
  const devices = (await ipc('getTasks')).devices;
  const revoke = await fetch(legacyOrigin + `/api/v1/collector/devices/${devices[0].deviceId}/revoke`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(revoke.status, 200);
  await assert.rejects(ipc('getTasks'));
  check('Website device revocation blocks old Agent credential');
  assert.equal(agentErrors, '');
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = String(error.stack); report.agentErrors = agentErrors; console.error('Agent diagnostic:', agentErrors || 'no stderr'); throw error; }
finally {
  if (agent && agent.exitCode === null) { try { await ipc('shutdown'); await Promise.race([once(agent, 'exit'), delay(3000)]); } catch {} if (agent.exitCode === null) agent.kill(); }
  await platform?.close();
  if (legacy) { legacy.closeAllConnections(); await new Promise(resolve => legacy.close(resolve)); }
  report.finishedAt = new Date().toISOString();
  await mkdir(resolve('outputs'), { recursive: true });
  await writeFile(resolve('outputs/platform-e2e-report.json'), JSON.stringify(report, null, 2));
  await rm(directory, { recursive: true, force: true });
}
