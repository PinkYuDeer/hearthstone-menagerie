import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createNetServer } from 'node:net';
import { ROOT, parseArguments, parserDigests, publicDeployment } from './config.mjs';
import { ensureFormalOracle } from './oracle.mjs';
import { assertDockerDependency, startupError, startupFailureSummary } from './startup-dependencies.mjs';
import { superviseFormalParser } from './parser-lifecycle.mjs';
import { FORMAL_RELEASE_ANIMAL_ROLE_IDS } from '../../lib/formal-release-pool.mjs';

const execute = promisify(execFile);
async function command(program, args, options = {}) {
  try { return await execute(program, args, { windowsHide: true, timeout: 60_000, ...options }); }
  catch { throw startupError('DATABASE_COMMAND_FAILED'); }
}
async function assertNoLinks(path) {
  for (let current = resolve(path);;) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('正式内测数据路径不能使用链接'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
async function assertPortFree(port, host) {
  const server = createNetServer();
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, host, ok); });
  await new Promise(ok => server.close(ok));
}
async function runtimeSecrets(directory) {
  const path = join(directory, 'runtime.json');
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    for (const key of ['internalToken', 'pairingSecret', 'pgPassword']) if (!/^[a-f0-9]{64}$/.test(value[key] ?? '')) throw new Error('正式内测密钥配置无效');
    if (value.httpsProxyToken === undefined) {
      value.httpsProxyToken = randomBytes(32).toString('hex');
      await writeFile(path, JSON.stringify(value) + '\n', { mode: 0o600 });
    }
    if (!/^[a-f0-9]{64}$/.test(value.httpsProxyToken)) throw new Error('正式内测TLS代理配置无效');
    return value;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const value = Object.fromEntries(['internalToken', 'pairingSecret', 'pgPassword', 'httpsProxyToken'].map(key => [key, randomBytes(32).toString('hex')]));
    await writeFile(path, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 }); return value;
  }
}

async function prepareDatabase(config, secrets) {
  const format = '{{json .Config.Labels}}\n{{json .HostConfig.PortBindings}}\n{{json .Mounts}}\n{{.State.Running}}\n{{.Config.Image}}';
  let inspected;
  try { inspected = await execute('docker', ['inspect', '--format', format, config.container], { windowsHide: true, timeout: 8000 }); }
  catch {
    // Docker itself must be usable; otherwise do not mistake daemon failure for a missing container.
    await assertDockerDependency();
    const listed = await command('docker', ['container', 'ls', '-a', '--format', '{{.Names}}']);
    if (listed.stdout.split(/\r?\n/).includes(config.container)) throw new Error('无法验证现有正式内测数据库容器');
    await command('docker', ['run', '-d', '--name', config.container, '--restart', 'unless-stopped',
      '--label', 'zoo.environment=formal-beta', '--env', 'POSTGRES_PASSWORD', '--env', 'POSTGRES_DB=' + config.database,
      '-p', `127.0.0.1:${config.databasePort}:5432`, '-v', `${config.volume}:/var/lib/postgresql`, 'postgres:18-alpine'],
    { env: { ...process.env, POSTGRES_PASSWORD: secrets.pgPassword } });
  }
  if (inspected) {
    const [labels, ports, mounts, running, image] = inspected.stdout.trim().split(/\r?\n/);
    const binding = JSON.parse(ports)['5432/tcp'];
    if (JSON.parse(labels)?.['zoo.environment'] !== 'formal-beta' || image !== 'postgres:18-alpine'
        || binding?.length !== 1 || binding[0].HostIp !== '127.0.0.1' || binding[0].HostPort !== String(config.databasePort)
        || !JSON.parse(mounts).some(m => m.Name === config.volume && m.Destination === '/var/lib/postgresql'))
      throw new Error('现有容器不是预期的独立正式内测数据库；未修改容器');
    if (running !== 'true') await command('docker', ['start', config.container]);
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    try { await execute('docker', ['exec', config.container, 'pg_isready', '-U', 'postgres', '-d', config.database], { windowsHide: true, timeout: 2000 }); return; }
    catch { await new Promise(ok => setTimeout(ok, 250)); }
  }
  throw new Error('独立正式内测数据库尚未就绪');
}

// Programmatic acceptance can create a disposable database on the dedicated
// formal PG without placing its credentials in command arguments or reports.
export async function prepareFormalBetaDatabase(config) {
  await assertNoLinks(config.dataDirectory);
  await assertDockerDependency();
  await mkdir(config.dataDirectory, { recursive: true });
  const secrets = await runtimeSecrets(config.dataDirectory);
  await prepareDatabase(config, secrets);
  return `postgres://postgres:${secrets.pgPassword}@127.0.0.1:${config.databasePort}/${config.database}`;
}

export async function startFormalBeta({ config, noParser = false, connectionString }) {
  await assertNoLinks(config.dataDirectory);
  if (connectionString !== undefined) {
    const target = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.hostname !== '127.0.0.1'
        || target.port !== String(config.databasePort) || target.search
        || !/^\/zoo_formal_acceptance_[a-f0-9]{32}$/.test(target.pathname))
      throw new Error('验收数据库须为本机55435独立临时库');
  }
  await assertDockerDependency();
  const digests = await parserDigests();
  // The executable, not a deployment default, opts in to exact semantic-prefix
  // verification. Raw or incompatible runs remain untouched and visible in health.
  let continuation = null;
  if (!noParser) {
    try { continuation = await execute('dotnet', [digests.workerDll, '--semantic-contract'], { windowsHide: true, timeout: 10_000 }); }
    catch { throw startupError('PARSER_CHECK_FAILED'); }
  }
  if (continuation && continuation.stdout.trim() !== 'client.semantic.v1') throw new Error('解析器语义接续契约不匹配');
  // Complete non-mutating preflight before creating any runtime state.
  await assertPortFree(config.websitePort, config.host); await assertPortFree(config.platformPort, config.host);
  const { createServer } = await import('../../server.mjs');
  const { createPlatformApp } = await import('../../services/platform/app.ts');
  const { deliverRoomFacts } = await import('../../services/platform/room-consumer.ts');
  await mkdir(config.dataDirectory, { recursive: true });
  const secrets = await runtimeSecrets(config.dataDirectory);
  if (connectionString === undefined) await prepareDatabase(config, secrets);
  let oracleGate;
  try { oracleGate = await ensureFormalOracle(config.dataDirectory); }
  catch { throw startupError('ORACLE_START_FAILED'); }
  let website, platform, parser, parserSupervisor, deliveryTimer, httpsTimer, stopped = false, delivering = false;
  const stop = async () => {
    if (stopped) return; stopped = true; clearInterval(deliveryTimer); parserSupervisor?.stop(); clearTimeout(httpsTimer); parser?.kill();
    await platform?.close();
    if (website) { website.closeAllConnections(); await new Promise(ok => website.close(ok)); }
  };
  try {
    website = await createServer({ dataFile: join(config.dataDirectory, 'rooms.json'), mengConfig: null,
      previewPort: config.previewPort,
      joinOrigin: config.publicOrigin, publicOrigin: config.publicOrigin, formalCompanion: true, betaTestRooms: true, fullCompanionTestOnly: true,
      engineOptions:{allowedAnimalRoleIds:FORMAL_RELEASE_ANIMAL_ROLE_IDS},
      companionUpdatesDirectory: join(config.dataDirectory, 'companion-updates'),
      companionPackageFile: join(config.dataDirectory, 'companion-0.1.24-windows-x64.zip'),
      trustedHttpsProxyToken: secrets.httpsProxyToken,
      oracleGate,
      acmeHttpDirectory: join(config.dataDirectory, 'tls/challenges'),
      platformInternalToken: secrets.internalToken, platformApiOrigin: config.platformOrigin });
    platform = await createPlatformApp({ connectionString: connectionString ?? `postgres://postgres:${secrets.pgPassword}@127.0.0.1:${config.databasePort}/${config.database}`,
      internalToken: secrets.internalToken, pairingSecret: secrets.pairingSecret,
      legacyOrigin: config.legacyOrigin, publicOrigin: config.publicOrigin, workspaceOnly: false,
      pairingVerificationPath: '/collector-pairing.html', parserBuildDigest: digests.parserBuildDigest, cardDataDigest: digests.cardDataDigest,
      parserContinuationContract: continuation ? 'client.semantic.v1' : undefined });
    await platform.listen({ port: config.platformPort, host: config.host });
    website.listen(config.websitePort, config.host); await once(website, 'listening');
    function startParser() {
      if (stopped) return;
      parser = spawn('dotnet', [digests.workerDll], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
        env: { ...process.env, PLATFORM_URL: config.platformOrigin, PLATFORM_INTERNAL_TOKEN: secrets.internalToken,
          PLATFORM_PARSER_BUILD_DIGEST: digests.parserBuildDigest, PLATFORM_CARD_DATA_DIGEST: digests.cardDataDigest } });
      parserSupervisor = superviseFormalParser(parser, {
        retry: startParser, isStopped: () => stopped,
        onFailure: code => console.error('FORMAL_BETA_PARSER_START_FAILED ' + startupFailureSummary(startupError(code))),
      });
    }
    if (!noParser) startParser();
    deliveryTimer = setInterval(async () => {
      if (stopped || delivering) return; delivering = true;
      try { for (let count = 0; count < 8; count++) if (!await deliverRoomFacts(platform.platformStore,
        { legacyOrigin: config.legacyOrigin, internalToken: secrets.internalToken })) break; }
      catch { console.error('FORMAL_BETA_FACT_DELIVERY_RETRY'); }
      finally { delivering = false; }
    }, 1000);
    // Only the installed primary deployment owns public TLS. Disposable
    // acceptance instances never renew certificates or control host tunnels.
    if (config.websitePort === 4175 && config.platformPort === 4182
        && config.dataDirectory === join(ROOT, 'data/formal-beta')) {
      async function maintainPublicHttps() {
        if (stopped) return;
        let nextCheckMs = 24 * 60 * 60 * 1000;
        try {
          await lstat(join(config.dataDirectory, 'tls/production/fullchain.pem'));
          const { maintainHttps } = await import('./maintain-https.mjs');
          await maintainHttps();
          console.log('FORMAL_BETA_HTTPS_MAINTENANCE_READY');
        } catch (error) {
          if (error.code !== 'ENOENT') {
            nextCheckMs = 60 * 60 * 1000;
            console.error('FORMAL_BETA_HTTPS_MAINTENANCE_RETRY');
          }
        } finally {
          if (!stopped) httpsTimer = setTimeout(maintainPublicHttps, nextCheckMs).unref();
        }
      }
      httpsTimer = setTimeout(maintainPublicHttps, 30000).unref();
    }
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void stop().then(() => process.exit(0)); });
    await writeFile(join(config.dataDirectory, 'deployment.json'), JSON.stringify({ ...publicDeployment(config),
      parserBuildDigest: digests.parserBuildDigest, cardDataDigest: digests.cardDataDigest, startedAt: new Date().toISOString() }, null, 2) + '\n');
    console.log('FORMAL_BETA_READY ' + config.publicOrigin + '/');
    console.log('FORMAL_BETA_ORACLE ' + (oracleGate.enabled ? 'ENABLED' : 'DISABLED'));
    return { website, platform, stop };
  } catch (error) { await stop(); throw error; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArguments(process.argv.slice(2));
    if (args.check) console.log(JSON.stringify(publicDeployment(args.config), null, 2));
    else await startFormalBeta(args);
  } catch (error) { console.error('FORMAL_BETA_START_FAILED ' + startupFailureSummary(error)); process.exitCode = 1; }
}
