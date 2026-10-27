import { spawn } from 'node:child_process';
import { createServer as createTcpServer } from 'node:net';
import { once } from 'node:events';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startLocal } from '../dev/start-local.mjs';
import { workPath } from '../maintenance/work-root.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
// The exact verified S1 game, cropped on real CREATE_GAME/game-end boundaries.
const DEFAULT_FIXTURE = workPath('corpus', 'games-v2', 'c83ef9235b09eec0-g001', 'Power.log');

function argumentsFromCli(values) {
  const result = { fixture: DEFAULT_FIXTURE, output: workPath('logs', 'optimization', 'round-20261026e', 'r1-desktop-e2e') };
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index], value = values[index + 1];
    if (!value) throw new Error(`missing value for ${key}`);
    if (key === '--fixture') result.fixture = resolve(value);
    else if (key === '--output') result.output = resolve(value);
    else throw new Error(`unknown option ${key}`);
  }
  return result;
}

async function freePort() {
  const server = createTcpServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
  return port;
}

async function command(file, args, { cwd = ROOT, timeoutMs = 180_000 } = {}) {
  const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', value => { stdout += value; });
  child.stderr.on('data', value => { stderr += value; });
  const timeout = setTimeout(() => child.kill(), timeoutMs);
  const [code] = await once(child, 'exit'); clearTimeout(timeout);
  if (code !== 0) throw Object.assign(new Error(`${file} exited ${code}\n${stderr || stdout}`), { stdout, stderr, code });
  return { stdout, stderr };
}

export async function runDesktopDefaultE2e(options = argumentsFromCli(process.argv.slice(2))) {
  await mkdir(options.output, { recursive: true });
  const websitePort = await freePort(), ingestPort = await freePort();
  const dataDirectory = join(options.output, 'runtime');
  const agentData = join(options.output, 'desktop-agent');
  const local = await startLocal({ websitePort, ingestPort, fixture: options.fixture, dataDirectory });
  const wire = { frameRequests: 0, frameBodyBytes: 0 };
  local.ingest.server.on('request', request => {
    if (!request.url?.match(/^\/ingest\/v2\/captures\/[A-Za-z0-9_-]+\/frames(?:\?|$)/)) return;
    const length = Number(request.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 0) throw new Error('Desktop E2E frame omitted Content-Length');
    wire.frameRequests += 1;
    wire.frameBodyBytes += length;
  });
  const startedAt = new Date().toISOString();
  try {
    const invite = local.website.accounts.bootstrapInvite();
    if (!invite) throw new Error('isolated website did not create a bootstrap invite');
    const registered = await local.website.accounts.register({
      name: 'PinkYuDeer#5929', password: 'Desktop-E2E-Only!2026', inviteCode: invite.code,
    });
    const judge = local.website.tournamentEngine.createSession({ name: 'DesktopJudge#2026', role: 'judge' });
    const player = local.website.tournamentEngine.createSession({ name: registered.account.name, role: 'player' });
    const room = local.website.tournamentEngine.createRoom(judge.token, { title: 'Desktop ingest-v2 E2E' });
    local.website.tournamentEngine.action(room.id, player.token, { type: 'join', seat: 1, revision: room.revision });

    const agentProject = join(ROOT, 'tools', 'zoo-platform', 'src', 'Zoo.Agent', 'Zoo.Agent.csproj');
    const desktopTests = join(ROOT, 'tools', 'zoo-platform', 'tests', 'Zoo.Desktop.Tests', 'Zoo.Desktop.Tests.csproj');
    const build = join(options.output, 'build');
    await command('dotnet', ['build', agentProject, '-c', 'Release', '--artifacts-path', build]);
    await command('dotnet', ['build', desktopTests, '-c', 'Release', '--artifacts-path', build]);
    const desktopOutput = join(build, 'bin', 'Zoo.Desktop.Tests', 'release');
    // Exercise this build, including the actual child Agent launched by Desktop.
    await cp(join(build, 'bin', 'Zoo.Agent', 'release'), desktopOutput, { recursive: true });
    const run = await command('dotnet', [join(desktopOutput, 'Zoo.Desktop.Tests.dll'),
      '--ingest-v2-e2e', local.websiteOrigin, local.ingestOrigin, agentData, options.fixture,
      local.internalToken, registered.account.id], { timeoutMs: 420_000 });
    const summaryLine = run.stdout.trim().split(/\r?\n/).findLast(line => line.startsWith('{') && line.endsWith('}'));
    if (!summaryLine) throw new Error('Desktop test did not emit its result JSON');
    const desktop = JSON.parse(summaryLine);
    const database = new DatabaseSync(join(dataDirectory, 'ingest.sqlite'), { readOnly: true });
    const roomEvents = database.prepare('SELECT COUNT(*) AS count FROM room_events WHERE room_id=?').get(room.id).count;
    const identityEvent = database.prepare(`SELECT key,value_json FROM room_events
      WHERE room_id=? AND instr(key,'/identity.fullBattleTag/')>0 ORDER BY cursor LIMIT 1`).get(room.id);
    const capture = database.prepare('SELECT capture_id,ack FROM captures WHERE capture_id=?').get(desktop.captureId);
    database.close();
    const identityValue = identityEvent ? JSON.parse(identityEvent.value_json) : null;
    if (!desktop.passed || !capture || capture.ack < 1 || roomEvents < 1
        || !identityEvent || identityValue !== registered.account.name || wire.frameBodyBytes < 1)
      throw new Error(`Desktop ingest-v2 E2E incomplete: ${JSON.stringify({
        desktop, capture, roomEvents, wire,
        identityEvent: identityEvent && { key: identityEvent.key, value: identityValue },
      })}`);
    const report = { passed: true, startedAt, finishedAt: new Date().toISOString(), websitePort, ingestPort,
      fixture: options.fixture, roomId: room.id, accountId: registered.account.id,
      desktop, capture, roomEvents, wire, identityEvent: { key: identityEvent.key, value: identityValue },
      stdout: run.stdout, stderr: run.stderr };
    await writeFile(join(options.output, 'report.json'), JSON.stringify(report, null, 2));
    return report;
  } catch (error) {
    await writeFile(join(options.output, 'failure.json'), JSON.stringify({ passed: false, startedAt,
      finishedAt: new Date().toISOString(), error: String(error?.stack || error) }, null, 2));
    throw error;
  } finally {
    await local.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const report = await runDesktopDefaultE2e();
  console.log(JSON.stringify({ passed: report.passed, roomEvents: report.roomEvents, ack: report.capture.ack,
    frameRequests: report.wire.frameRequests, frameBodyBytes: report.wire.frameBodyBytes }));
}
