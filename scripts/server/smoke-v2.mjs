import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPath } from '#server/paths.mjs';
import { ingestV2DeploymentConfig, parseIngestV2Arguments } from "./v2-config.mjs";
import { startFormalBetaIngestV2 } from "./run-v2.mjs";

export async function runFormalV2Smoke({ websitePort = 4176, ingestPort = 4183,
  dataDirectory = buildPath('formal-beta-v2/smoke') } = {}) {
  const config = ingestV2DeploymentConfig({ websitePort, ingestPort, dataDirectory });
  const runtime = await startFormalBetaIngestV2(config);
  const report = { status: 'running', architecture: 'ingest-v2', websiteOrigin: config.websiteOrigin, ingestOrigin: config.ingestOrigin };
  try {
    const info = await fetch(new URL('/api/info', config.websiteOrigin));
    assert.equal(info.status, 200); report.websiteInfo = await info.json();
    const health = await fetch(new URL('/ingest/v2/health', config.websiteOrigin));
    assert.equal(health.status, 200); report.ingestHealth = await health.json();
    report.status = 'passed';
  } catch (error) { report.status = 'failed'; report.error = error.message; throw error; }
  finally {
    await runtime.stop(); await mkdir(config.dataDirectory, { recursive: true });
    await writeFile(join(config.dataDirectory, 'smoke-report.json'), JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--check')) console.log(JSON.stringify({ architecture: 'ingest-v2', ...parseIngestV2Arguments(args.filter(value => value !== '--check')) }, null, 2));
    else console.log('FORMAL_BETA_V2_SMOKE ' + JSON.stringify(await runFormalV2Smoke()));
  } catch (error) { console.error('FORMAL_BETA_V2_SMOKE_FAILED ' + error.message); process.exitCode = 1; }
}
