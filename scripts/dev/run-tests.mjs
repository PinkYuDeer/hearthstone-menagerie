import { readdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { repositoryRoot } from '#server/paths.mjs';

const smoke = process.argv.includes('--smoke');
const root = join(repositoryRoot, 'src/test');
const files = [];
async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Test link is forbidden: ${path}`);
    if (entry.isDirectory()) await visit(path);
    else if (entry.name.endsWith('.test.mjs') && (!smoke || relative(root, path).split(/[\\/]/).includes('smoke'))) files.push(path);
  }
}
await visit(root);
if (!files.length) throw new Error('No tests selected');
const budget = smoke ? 30_000 : 180_000;
const start = performance.now();
const child = spawn(process.execPath, ['--test', '--test-concurrency', String(Math.min(8, availableParallelism())), ...files.sort()], { cwd: repositoryRoot, stdio: 'inherit' });
let timedOut = false;
const timer = setTimeout(() => { timedOut = true; child.kill(); }, budget);
child.on('error', error => { clearTimeout(timer); console.error(error); process.exitCode = 1; });
child.on('exit', code => {
  clearTimeout(timer);
  console.log(JSON.stringify({ suite: smoke ? 'smoke' : 'full', files: files.length, elapsedMs: Math.round(performance.now() - start), budgetMs: budget, timedOut }));
  process.exitCode = timedOut ? 124 : code ?? 1;
});
