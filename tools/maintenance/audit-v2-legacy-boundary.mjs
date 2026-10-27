import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workPath } from './work-root.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const guarded = ['tools/formal-beta/run-v2.mjs', 'tools/formal-beta/smoke-v2.mjs',
  'tools/formal-beta/archive-ingest-v2.mjs', 'tools/formal-beta/start-v2.ps1', 'tools/formal-beta/restart-v2.ps1'];
const forbidden = [
  /services[\\/]platform/, /formal-companion/, /formal-automation/, /live-test/, /Zoo\.Parser\.Worker/, /PLATFORM_URL/,
];

export async function auditV2LegacyBoundary({ output = workPath('logs', 'optimization', 'round-20261026e', 'c6', 'v2-legacy-boundary.json') } = {}) {
  const violations = [];
  for (const relative of guarded) {
    const source = await readFile(resolve(root, relative), 'utf8');
    for (const pattern of forbidden) if (pattern.test(source)) violations.push({ file: relative, pattern: String(pattern) });
  }
  const report = { status: violations.length ? 'failed' : 'pass', guarded, forbidden: forbidden.map(String), violations,
    oldRunnerBoundary: { runner: 'tools/formal-beta/run.mjs', imports: ['services/platform/app.ts', 'services/platform/room-consumer.ts'], parser: 'Zoo.Parser.Worker.dll', tests: 'tests/formal-beta-*.mjs and tests/platform/**' } };
  await mkdir(resolve(output, '..'), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  if (violations.length) throw new Error(`v2_legacy_boundary_violation:${violations.length}`);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try { console.log(JSON.stringify(await auditV2LegacyBoundary())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
