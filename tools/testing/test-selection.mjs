import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, posix, resolve } from 'node:path';

const slash = value => value.replaceAll('\\', '/');
const sourceExtensions = ['.mjs', '.js', '.cjs', '.ts'];

export async function discoverTests(root, directory = 'tests') {
  const files = await discoverSources(root, directory);
  return files.filter(file => file.endsWith('.test.mjs')).sort();
}

async function discoverSources(root, directory) {
  let entries;
  try { entries = await readdir(join(root, directory), { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = await Promise.all(entries.map(entry => {
    const file = slash(join(directory, entry.name));
    return entry.isDirectory() ? discoverSources(root, file)
      : sourceExtensions.includes(extname(file)) ? [file] : [];
  }));
  return files.flat();
}

// Deliberately static: computed paths, runtime fs reads and package imports are
// outside this graph. Literal dynamic imports and re-exports are included.
export function relativeImports(source, file) {
  const imports = [];
  const pattern = /\b(?:import\s*(?:\(\s*)?|export\s+(?:\*|\{[^}]*\})\s+from\s*|import\s+[^;'"]*?\s+from\s*)['"](\.[^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    imports.push(posix.normalize(posix.join(posix.dirname(file), match[1].split(/[?#]/)[0])));
  }
  return imports;
}

export async function buildDependencyGraph(root) {
  const files = (await Promise.all(['tests', 'lib', 'services'].map(directory => discoverSources(root, directory)))).flat();
  const graph = new Map();
  const pending = [...files];
  // Follow imported helpers outside the initial directories too, so a test
  // importing a tools module still tracks that module's transitive dependencies.
  while (pending.length) {
    const file = pending.pop();
    if (graph.has(file) || file.startsWith('../') || posix.isAbsolute(file)) continue;
    graph.set(file, []);
    let source;
    try { source = await readFile(join(root, file), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const dependencies = relativeImports(source, file);
    graph.set(file, dependencies);
    for (const dependency of dependencies) if (sourceExtensions.includes(extname(dependency))) pending.push(dependency);
  }
  return graph;
}

export function affectedTests(graph, changedFiles, testFiles) {
  const reverse = new Map();
  for (const [file, dependencies] of graph) for (const dependency of dependencies) {
    if (!reverse.has(dependency)) reverse.set(dependency, new Set());
    reverse.get(dependency).add(file);
  }
  const affected = new Set(changedFiles.map(slash));
  const pending = [...affected];
  while (pending.length) for (const dependent of reverse.get(pending.pop()) ?? []) {
    if (!affected.has(dependent)) { affected.add(dependent); pending.push(dependent); }
  }
  return testFiles.filter(file => affected.has(file)).sort();
}

export function changedFiles(root, base = 'HEAD') {
  const git = args => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const outputs = [
    git(['diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`, '--']),
    git(['diff', '--name-only', '-z', '--no-renames', '--']),
    git(['diff', '--cached', '--name-only', '-z', '--no-renames', '--']),
    git(['ls-files', '--others', '--exclude-standard', '-z']),
  ];
  return [...new Set(outputs.flatMap(output => output.split('\0').filter(Boolean)))].sort();
}

export async function selectChangedTests(root, base, smokeFiles) {
  const changed = changedFiles(root, base);
  const tests = await discoverTests(root);
  const selected = affectedTests(await buildDependencyGraph(root), changed, tests);
  const fallback = changed.some(file => file === 'server.mjs' || file.startsWith('tools/testing/'));
  return { changed, fallback, files: [...new Set([...selected, ...(fallback ? smokeFiles : [])])].filter(file => tests.includes(file)).sort() };
}

export function parseTestArguments(args) {
  const [mode = 'smoke', ...options] = args;
  if (!['smoke', 'all', 'changed'].includes(mode)
    || (options.length && (mode !== 'changed' || options.length !== 2 || options[0] !== '--base' || !options[1] || options[1].startsWith('-')))) {
    throw new Error('Usage: node tools/testing/run-tests.mjs [smoke|all|changed [--base <ref>]]');
  }
  return { mode, base: options[1] ?? 'HEAD' };
}

export function repositoryContext(root, env = process.env) {
  // A linked worktree can be several directories below zoo-work. Resolve the
  // canonical checkout through Git rather than deriving paths from this file.
  const common = execFileSync('git', ['-c', 'core.autocrlf=false', 'rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const primaryRoot = dirname(resolve(root, common));
  const branch = execFileSync('git', ['-c', 'core.autocrlf=false', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const betaBranch = /^(?:codex\/formal-room-companion-beta|topic\/beta-.+|topic\/ingest-v2|wip\/beta-.+)$/.test(branch);
  const site = env.ZOO_TEST_SITE ?? (betaBranch || root.includes('正式内测') || primaryRoot.includes('正式内测') ? 'beta' : 'main');
  if (!['main', 'beta'].includes(site)) throw new Error('ZOO_TEST_SITE must be main or beta');
  return { primaryRoot, site, workRoot: env.ZOO_WORK_ROOT ? resolve(env.ZOO_WORK_ROOT) : resolve(primaryRoot, '..', 'zoo-work') };
}
