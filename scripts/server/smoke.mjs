import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPath } from '#server/paths.mjs';
import { runConfig, parseRunArguments } from "./run-config.mjs";
import { startRuntime } from "./run.mjs";

export async function runSmoke({ websitePort = 4176,
  dataDirectory = buildPath('beta-smoke') } = {}) {
  const config = runConfig({ websitePort, dataDirectory });
  const runtime = await startRuntime(config);
  const report = { status: 'running', websiteOrigin: config.websiteOrigin };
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
    if (args.includes('--check')) console.log(JSON.stringify({ ...parseRunArguments(args.filter(value => value !== '--check')) }, null, 2));
    else console.log('BETA_SMOKE ' + JSON.stringify(await runSmoke()));
  } catch (error) { console.error('BETA_SMOKE_FAILED ' + error.message); process.exitCode = 1; }
}
