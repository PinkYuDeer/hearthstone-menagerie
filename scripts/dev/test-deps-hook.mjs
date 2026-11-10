/**
 * Preload for dependency recording (stage 08b task 6). Inside each `node --test`
 * file process it collects every repository file the test depends on and writes
 * the list to `ZOO_TEST_DEPS_DIR` when the process exits:
 *   - modules loaded (test file, support, production code), through a module hook;
 *   - files under src/, scripts/, config/ and docs/ opened for reading through
 *     `fs` (pages served to HTTP tests, the browser catalog evaluated in a VM);
 *   - the same from child processes the test spawns: the hook passes itself on
 *     through NODE_OPTIONS and they record under the test file's name.
 * Each file is hashed when it is first loaded or read, so a file edited while the
 * suite runs keeps the content the test actually saw. Files that are only written
 * are recorded too when opened through `fs.open`; the extra entry only makes
 * selection wider. Not recorded: stat/exists/readdir/copyFile, worker threads, and
 * processes killed before exit; non-code files are covered by the run's snapshot.
 */
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import fs, { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve, sep } from 'node:path';

const directory = process.env.ZOO_TEST_DEPS_DIR;
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const ROOTS = ['src', 'scripts', 'config', 'docs'].map(name => join(root, name) + sep);
const key = path => relative(root, path).split(sep).join('/');

// The per-file child of `node --test` starts recording; its descendants inherit the
// test name; the parent runner (no NODE_TEST_CONTEXT, no inherited name) records nothing.
let test = process.env.ZOO_TEST_DEPS_TEST;
if (directory && !test && process.env.NODE_TEST_CONTEXT && process.argv[1]) {
  test = key(resolve(process.argv[1]));
  process.env.ZOO_TEST_DEPS_TEST = test;
  const hook = `--import=${JSON.stringify(import.meta.url)}`;
  if (!process.env.NODE_OPTIONS?.includes(hook)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} ${hook}`.trim();
}

if (directory && test) {
  // A plain reference taken before the fs watch below: syncBuiltinESMExports() rebinds ESM
  // imports to the watched function, and hashing must not record (and re-hash) itself.
  const read = fs.readFileSync;
  const hash = path => { try { return createHash('sha256').update(read(path)).digest('hex'); } catch { return null; } };
  const loaded = new Map();
  const note = path => {
    if (path.includes(`${sep}node_modules${sep}`) || loaded.has(path)) return;
    loaded.set(path, null); loaded.set(path, hash(path));
  };
  if (process.argv[1] && test === key(resolve(process.argv[1]))) note(resolve(process.argv[1]));
  registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith('file:')) { const path = fileURLToPath(url); if (path.startsWith(root + sep)) note(path); }
      return nextLoad(url, context);
    },
  });
  const pathOf = value => {
    try {
      if (value instanceof URL) return fileURLToPath(value);
      if (Buffer.isBuffer(value)) return resolve(value.toString());
      if (typeof value === 'string') return value.startsWith('file:') ? fileURLToPath(value) : resolve(value);
    } catch { /* not a path */ }
    return null;
  };
  const watch = (target, name) => {
    const original = target[name];
    target[name] = function recorded(path, ...rest) {
      const file = pathOf(path);
      if (file && ROOTS.some(prefix => file.startsWith(prefix))) note(file);
      return original.call(this, path, ...rest);
    };
  };
  for (const name of ['readFileSync', 'readFile', 'createReadStream', 'open', 'openSync']) watch(fs, name);
  for (const name of ['readFile', 'open']) watch(fs.promises, name);
  syncBuiltinESMExports();
  process.on('exit', () => {
    const files = Object.fromEntries([...loaded].map(([path, digest]) => [key(path), digest]).sort(([a], [b]) => a.localeCompare(b)));
    const name = `${createHash('sha256').update(test).digest('hex').slice(0, 16)}-${process.pid}.json`;
    writeFileSync(join(directory, name), JSON.stringify({ test, files }));
  });
}
