/**
 * Per-file test timing (stage 08b task 1).
 *
 *   node scripts/dev/test-timing.mjs [--json <out.json>] [--scores <out.json>] [--top N] [test files...]
 *
 * Runs every `src/test/**\/*.test.mjs` file (or the given files) as its own
 * `node --test` process, at the same concurrency as `npm test`, and reports each
 * file's wall time and test counts plus a summary per layer. The layer comes from
 * the file's static import graph: a test under `engine/rules/` that reaches the
 * room engine is reported apart from pure rule tests.
 *
 * `--scores` also records the final scores of every room each guard file
 * (docs/testing/key-behaviours.md) and demo file leaves behind, through the
 * preload `test-score-hook.mjs`; the baseline for "scores unchanged" checks.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = resolve(here, '../..');
const testRoot = join(repositoryRoot, 'src/test');
const ROOM_ENGINE = join(repositoryRoot, 'src/main/server/engine/room/engine.mjs');
const posix = path => path.split('\\').join('/');

export function listTestFiles(root = testRoot) {
  const files = [];
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.test.mjs')) files.push(path);
    }
  };
  visit(root);
  return files.sort();
}

/** Static import specifiers (`import … from`, `export … from`, `import()`) with string literals. */
export function importSpecifiers(source) {
  const found = new Set();
  for (const match of source.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"`;]*?\sfrom\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm))
    found.add(match[1] ?? match[2] ?? match[3]);
  return [...found];
}

export function createResolver(root = repositoryRoot) {
  const aliases = Object.entries(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).imports ?? {});
  return (specifier, from) => {
    if (specifier.startsWith('.')) return resolve(dirname(from), specifier);
    for (const [pattern, target] of aliases) {
      const prefix = pattern.replace(/\*$/, '');
      if (pattern.endsWith('*') && specifier.startsWith(prefix)) return resolve(root, target.replace(/\*$/, '') + specifier.slice(prefix.length));
    }
    return null; // node: builtins and packages are outside the repository graph
  };
}

/** Repository files a module reaches through static imports. */
export function importClosure(entry, resolver = createResolver(), cache = new Map()) {
  const seen = new Set(), stack = [resolve(entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    if (!cache.has(file)) cache.set(file, importSpecifiers(readFileSync(file, 'utf8')).map(spec => resolver(spec, file)).filter(Boolean));
    stack.push(...cache.get(file));
  }
  return seen;
}

/** Guard files named in the component column of docs/testing/key-behaviours.md. */
export function guardFiles(files, root = repositoryRoot) {
  const text = readFileSync(join(root, 'docs/testing/key-behaviours.md'), 'utf8');
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('|').map(cell => cell.trim());
    if (/^G\d+$/.test(cells[1] ?? '') && cells[6] === 'guard') for (const name of cells[5].split('、')) names.add(name.trim());
  }
  return files.filter(file => names.has(file.split(/[\\/]/).pop().replace(/\.test\.mjs$/, '')));
}
export const isDemoFile = file => /^demo-.*\.test\.mjs$/.test(file.split(/[\\/]/).pop());

export function classify(file, { reachesRoom = false, guard = false } = {}) {
  const path = posix(relative(testRoot, file));
  if (guard) return 'guard';
  if (path.startsWith('server/smoke/')) return 'smoke';
  if (path.startsWith('web/')) return 'web';
  if (path.startsWith('server/engine/rules/')) return reachesRoom ? 'rules-via-room' : 'rules';
  if (path.startsWith('server/engine/room/')) return 'room';
  if (/^server\/animal-sources/.test(path)) return 'animal-sources';
  if (/^server\/ingest-/.test(path)) return 'ingest-http';
  if (/^server\/(demo-|tournament\/)/.test(path)) return 'demo';
  return 'server-other';
}

export function parseTap(output) {
  const count = name => Number(output.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? 0);
  return { tests: count('tests'), pass: count('pass'), fail: count('fail'), skipped: count('skipped'), todo: count('todo'), cancelled: count('cancelled') };
}

export function summarize(rows) {
  const layers = {};
  for (const row of rows) {
    const layer = layers[row.layer] ??= { files: 0, tests: 0, ms: 0 };
    layer.files++; layer.tests += row.tests; layer.ms += row.ms;
  }
  const total = rows.reduce((sum, row) => ({ tests: sum.tests + row.tests, pass: sum.pass + row.pass, fail: sum.fail + row.fail,
    skipped: sum.skipped + row.skipped, ms: sum.ms + row.ms }), { tests: 0, pass: 0, fail: 0, skipped: 0, ms: 0 });
  return { total, layers: Object.fromEntries(Object.entries(layers).sort((a, b) => b[1].ms - a[1].ms)) };
}

/** Runs each file in its own `node --test` process, `concurrency` at a time. */
export async function runFiles(files, { concurrency = Math.min(8, availableParallelism()), cwd = repositoryRoot, execArgv = [], env = process.env } = {}) {
  const rows = []; let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const file = files[next++], start = performance.now();
      const { output, code } = await new Promise(done => {
        let output = '';
        // A runner started from inside a test must still print TAP, not the in-process child protocol.
        const { NODE_TEST_CONTEXT: _context, ...childEnv } = env;
        const child = spawn(process.execPath, [...execArgv, '--test', '--test-reporter=tap', file], { cwd, env: childEnv });
        child.stdout.on('data', chunk => { output += chunk; });
        child.stderr.on('data', chunk => { output += chunk; });
        child.on('close', code => done({ output, code }));
      });
      rows.push({ file, ms: Math.round(performance.now() - start), code, ...parseTap(output) });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return rows.sort((a, b) => a.file.localeCompare(b.file));
}

async function main(argv) {
  const option = name => { const index = argv.indexOf(name); return index >= 0 ? argv.splice(index, 2)[1] : undefined; };
  const json = option('--json'), scores = option('--scores'), top = Number(option('--top') ?? 25);
  const files = argv.length ? argv.map(file => resolve(file)) : listTestFiles();
  const resolver = createResolver(), cache = new Map(), guards = new Set(guardFiles(files));
  const scored = new Set([...guards, ...files.filter(isDemoFile)]);
  const scoreDirectory = scores ? mkdtempSync(join(tmpdir(), 'zoo-test-scores-')) : null;
  const start = performance.now();
  const rows = await runFiles(files, scores ? {
    execArgv: ['--import', pathToFileURL(join(here, 'test-score-hook.mjs')).href],
    env: { ...process.env, ZOO_TEST_SCORE_DIR: scoreDirectory, ZOO_TEST_SCORE_FILES: JSON.stringify([...scored]) } } : {});
  const wallMs = Math.round(performance.now() - start);
  for (const row of rows) {
    row.layer = classify(row.file, { guard: guards.has(row.file), reachesRoom: importClosure(row.file, resolver, cache).has(ROOM_ENGINE) });
    row.file = posix(relative(repositoryRoot, row.file));
  }
  const summary = summarize(rows), cores = availableParallelism();
  const report = { node: process.version, cores, concurrency: Math.min(8, cores), wallMs, ...summary, rows };
  for (const row of rows.toSorted((a, b) => b.ms - a.ms).slice(0, top))
    console.log(String(row.ms).padStart(7), String(row.tests).padStart(5), row.layer.padEnd(15), row.file);
  console.log('--- layer           files tests  sum-ms');
  for (const [layer, value] of Object.entries(summary.layers))
    console.log(layer.padEnd(18), String(value.files).padStart(5), String(value.tests).padStart(5), String(value.ms).padStart(7));
  const failed = rows.filter(row => row.code !== 0 || row.fail || row.cancelled);
  console.log(JSON.stringify({ files: rows.length, ...summary.total, wallMs, cores, failedFiles: failed.map(row => row.file) }));
  if (json) writeFileSync(json, `${JSON.stringify(report, null, 1)}\n`);
  if (scoreDirectory) {
    const merged = {};
    for (const name of readdirSync(scoreDirectory).sort()) Object.assign(merged, JSON.parse(readFileSync(join(scoreDirectory, name), 'utf8')));
    writeFileSync(scores, `${JSON.stringify(Object.fromEntries(Object.entries(merged).sort()), null, 1)}\n`);
    rmSync(scoreDirectory, { recursive: true, force: true });
  }
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
