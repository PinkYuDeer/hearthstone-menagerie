/**
 * Test dependency record and selection (stage 08b task 6).
 *
 * `data/tmp/test-deps.json` (not in Git) holds, for every test file, the content
 * hash of each repository file it loaded or read (see test-deps-hook.mjs) in the
 * last green run, plus the Node version, the package manifests and a hash of every
 * non-code file. A test is selected when it is new or one of its files changed.
 * Every test is selected when the record is missing or corrupt, Node or the
 * packages changed, or a non-code file (JSON fixtures, catalog data, pages, docs)
 * was added or removed: directory listings the hook cannot see are covered that way.
 * An edited non-code file selects the tests that read it, like code.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repositoryRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const RECORD_FILE = join(repositoryRoot, 'data/tmp/test-deps.json');
export const HOOK = pathToFileURL(join(repositoryRoot, 'scripts/dev/test-deps-hook.mjs')).href;
export const RECORD_VERSION = 1;
const CODE = /\.(?:mjs|cjs|js|ts|mts|cts)$/;
const NON_CODE_ROOTS = ['src', 'scripts', 'config', 'docs/testing'];
const posix = path => path.split(sep).join('/');

export const hashFile = path => {
  try { return createHash('sha256').update(readFileSync(path)).digest('hex'); } catch { return null; }
};

/** Hash of every non-code file under the roots tests may read from disk. */
export function nonCodeSnapshot(root = repositoryRoot) {
  const result = {};
  const visit = directory => {
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') visit(path); }
      else if (entry.isFile() && !CODE.test(entry.name)) result[posix(relative(root, path))] = hashFile(path);
    }
  };
  for (const name of NON_CODE_ROOTS) visit(join(root, name));
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

export const packagesHash = (root = repositoryRoot) => createHash('sha256')
  .update(['package.json', 'package-lock.json'].map(name => hashFile(join(root, name)) ?? 'missing').join(':')).digest('hex');

/** Content seen by two processes of one test differed: never matches, so the test is selected again. */
export const CHANGED_DURING_RUN = 'changed-during-run';
/** Merge per-process outputs of test-deps-hook.mjs (a test and its child processes) into
 * `{ test: { file: hash } }`, keeping the hash each file had when it was read. */
export function readHookOutput(directory) {
  const tests = new Map();
  for (const name of existsSync(directory) ? readdirSync(directory) : []) {
    const output = JSON.parse(readFileSync(join(directory, name), 'utf8'));
    if (!tests.has(output.test)) tests.set(output.test, new Map());
    const files = tests.get(output.test);
    for (const [file, digest] of Object.entries(output.files))
      files.set(file, files.has(file) && files.get(file) !== digest ? CHANGED_DURING_RUN : digest);
  }
  return Object.fromEntries([...tests].map(([test, files]) => [test,
    Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)))]));
}

export function readRecord(file = RECORD_FILE) {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if (record?.version !== RECORD_VERSION || !record.tests || typeof record.tests !== 'object' || !record.nonCode) return null;
    return record;
  } catch { return null; }
}

/**
 * Pure selection. `current` = { node, packages, nonCode, tests: [paths], hash(path) }.
 * Returns { all: true, reason } or { all: false, files, reasons }.
 */
export function selectAffected(record, current) {
  if (!record) return { all: true, reason: 'dependency record missing or corrupt' };
  if (record.node !== current.node) return { all: true, reason: `Node changed (${record.node} → ${current.node})` };
  if (record.packages !== current.packages) return { all: true, reason: 'package.json or package-lock.json changed' };
  // A non-code file that was added or removed can change a directory listing no hook sees: select everything.
  // An edited one is selected like code, through the tests that read it; one no test read selects nothing.
  const nonCode = new Set([...Object.keys(record.nonCode), ...Object.keys(current.nonCode)]);
  const listed = [...nonCode].filter(path => Object.hasOwn(record.nonCode, path) !== Object.hasOwn(current.nonCode, path));
  if (listed.length) return { all: true, reason: `non-code files added or removed: ${listed.slice(0, 5).join(', ')}${listed.length > 5 ? ' …' : ''}` };
  const files = [], reasons = {}, hashes = new Map();
  const hash = path => { if (!hashes.has(path)) hashes.set(path, current.hash(path)); return hashes.get(path); };
  for (const test of current.tests) {
    const deps = record.tests[test];
    if (!deps) { files.push(test); reasons[test] = 'new test file'; continue; }
    const stale = Object.entries(deps).find(([path, digest]) => hash(path) !== digest);
    if (stale) { files.push(test); reasons[test] = `changed ${stale[0]}`; }
  }
  return { all: false, files, reasons };
}

/** Write a record; `tests` replaces the entries of the files that ran (all of them for a full run).
 * `nonCode` is the snapshot taken when the run started, so edits made during the run select all next time. */
export function writeRecord(tests, { full, nonCode, file = RECORD_FILE, root = repositoryRoot } = {}) {
  const previous = full ? null : readRecord(file);
  const record = { version: RECORD_VERSION, node: process.version, packages: packagesHash(root), recordedAt: new Date().toISOString(),
    nonCode: full ? nonCode ?? nonCodeSnapshot(root) : previous?.nonCode ?? nonCode ?? nonCodeSnapshot(root),
    tests: { ...(previous?.tests ?? {}), ...tests } };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  return record;
}

export const isFile = path => { try { return statSync(path).isFile(); } catch { return false; } };
