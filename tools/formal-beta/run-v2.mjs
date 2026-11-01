import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { ensureC8bAuthFixture } from '../ingest/c8b-auth-fixture.mjs';
import { ingestV2DeploymentConfig, parseIngestV2Arguments } from './v2-config.mjs';
import { ROOT } from './config.mjs';

export async function startFormalBetaIngestV2(config = ingestV2DeploymentConfig(), {
  c8bCredentialOutput = process.env.ZOO_C8B_BOOTSTRAP_OUTPUT,
  createWebsite = createServer,
  startIngestService = startIngest,
  ensureFixture = ensureC8bAuthFixture,
} = {}) {
  if (c8bCredentialOutput && !config.authEnabled)
    throw new Error('C8b credential output requires --auth-enabled');
  let website = null, ingest = null;
  try {
    await mkdir(config.dataDirectory, { recursive: true });
    const token = randomBytes(32).toString('hex');
    // The local log feeder (tools/log-feeder) reads this per-start token from
    // the ignored data directory; it unlocks only the internal feeder routes.
    const feederToken = randomBytes(32).toString('hex');
    await writeFile(join(config.dataDirectory, 'feeder.token'), feederToken + '\n', { mode: 0o600 });
    website = await createWebsite({ dataFile: join(config.dataDirectory, 'rooms.json'),
      sqliteFile: join(config.dataDirectory, 'website.sqlite'), mengConfig: null, authEnabled: config.authEnabled,
      joinOrigin: config.publicOrigin, platformInternalToken: token, ingestOrigin: config.ingestOrigin,
      legacyPlatformBridge: false, betaTestRooms: true, pagesFromDist: true, feederToken,
      // Like the CLI default: the first-round draw confirmation and animal
      // refresh (also used by test-bot rooms) need refresh coins, which
      // require authentication and SQLite persistence.
      refreshCoinsEnabled: config.authEnabled === true,
      // In-app companion updates: the signed feed publish-windows.ps1 writes.
      companionUpdatesDirectory: join(ROOT, 'data/formal-beta/companion-updates'),
      companionPackageFile: join(ROOT, 'data/formal-beta/companion-package.zip'),
      cardDataDirectory: process.env.ZOO_CARD_DATA_DIRECTORY ?? join(ROOT, 'data/formal-beta/card-data'),
      cardDataTrustFile: process.env.ZOO_CARD_DATA_TRUST_FILE ?? join(ROOT, 'release/companion/app/deployment.json') });
    website.listen(config.websitePort, config.host); await once(website, 'listening');
    ingest = await startIngestService({ config: loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: token,
      ZOO_INGEST_DATABASE: join(config.dataDirectory, 'ingest.sqlite'), ZOO_INGEST_PORT: String(config.ingestPort),
      ZOO_INGEST_HOST: config.host, ZOO_INGEST_WEBSITE_URL: config.websiteOrigin }) });
    const c8bFixture = c8bCredentialOutput ? await ensureFixture({ accounts: website.accounts,
      outputPath: c8bCredentialOutput, internalToken: token }) : null;
    let stopped;
    return { website, ingest, config, c8bFixture,
      stop: () => stopped ??= closeRuntime({ website, ingest }) };
  } catch (error) {
    try { await closeRuntime({ website, ingest }); }
    catch (cleanupError) { error.cleanupError = cleanupError; }
    throw error;
  }
}

async function closeRuntime({ website, ingest }) {
  const closing = [];
  if (ingest) closing.push(Promise.resolve().then(() => ingest.close()));
  if (website) closing.push(new Promise((accept, reject) => {
    website.closeAllConnections?.();
    website.close(error => error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : accept());
  }));
  const results = await Promise.allSettled(closing), failures = results.filter(item => item.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(item => item.reason), 'Failed to close formal beta v2 resources');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const config = parseIngestV2Arguments(process.argv.slice(2));
    if (process.argv.includes('--check')) console.log(JSON.stringify({ architecture: 'ingest-v2', ...config }, null, 2));
    else {
      const runtime = await startFormalBetaIngestV2(config);
      console.log(`FORMAL_BETA_INGEST_V2_READY ${runtime.config.websiteOrigin}/ (ingest ${runtime.config.ingestOrigin})`);
      if (runtime.c8bFixture) console.log(`C8B_AUTH_FIXTURE_READY ${runtime.c8bFixture.path} accounts=${runtime.c8bFixture.playerCount + 1}`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.stop().then(() => process.exit(0)); });
    }
  } catch (error) { console.error('FORMAL_BETA_INGEST_V2_START_FAILED ' + error.message); process.exitCode = 1; }
}
