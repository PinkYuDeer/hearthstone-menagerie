import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { ingestV2DeploymentConfig, parseIngestV2Arguments } from './v2-config.mjs';

export async function startFormalBetaIngestV2(config = ingestV2DeploymentConfig()) {
  await mkdir(config.dataDirectory, { recursive: true });
  const token = randomBytes(32).toString('hex');
  const website = await createServer({ dataFile: join(config.dataDirectory, 'rooms.json'),
    sqliteFile: join(config.dataDirectory, 'website.sqlite'), mengConfig: null, authEnabled: config.authEnabled,
    joinOrigin: config.publicOrigin, platformInternalToken: token, ingestOrigin: config.ingestOrigin,
    legacyPlatformBridge: false });
  const ingest = await startIngest({ config: loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: token,
    ZOO_INGEST_DATABASE: join(config.dataDirectory, 'ingest.sqlite'), ZOO_INGEST_PORT: String(config.ingestPort),
    ZOO_INGEST_HOST: config.host, ZOO_INGEST_WEBSITE_URL: config.websiteOrigin }) });
  try {
    website.listen(config.websitePort, config.host); await once(website, 'listening');
    return { website, ingest, config, stop: async () => { await ingest.close(); website.closeAllConnections(); await new Promise(done => website.close(done)); } };
  } catch (error) { await ingest.close(); website.closeAllConnections(); await new Promise(done => website.close(done)); throw error; }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const config = parseIngestV2Arguments(process.argv.slice(2));
    if (process.argv.includes('--check')) console.log(JSON.stringify({ architecture: 'ingest-v2', ...config }, null, 2));
    else {
      const runtime = await startFormalBetaIngestV2(config);
      console.log(`FORMAL_BETA_INGEST_V2_READY ${runtime.config.websiteOrigin}/ (ingest ${runtime.config.ingestOrigin})`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.stop().then(() => process.exit(0)); });
    }
  } catch (error) { console.error('FORMAL_BETA_INGEST_V2_START_FAILED ' + error.message); process.exitCode = 1; }
}
