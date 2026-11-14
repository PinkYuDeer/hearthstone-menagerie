import { spawnSync } from 'node:child_process';
import { sourceFiles, sourceName } from './source-files.mjs';

const files = (await sourceFiles()).filter(file => /\.(?:[cm]?js|ts)$/.test(file) && !/\.d\.[cm]?ts$/.test(file));
let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0) { failures++; console.error(`${sourceName(file)}\n${result.stderr || result.error?.message}`); }
}
console.log(`Node syntax: ${files.length} files, ${failures} failures.`);
process.exitCode = failures ? 1 : 0;
