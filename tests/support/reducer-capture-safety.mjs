// Main synthetic capture only. No production imports, database or sample paths.
import { realpathSync, lstatSync } from 'node:fs';
import { resolve, relative, sep, dirname, isAbsolute } from 'node:path';
export const captureSources = ['live-test-automation.test.mjs', 'live-test-rankings.test.mjs', 'live-test-loadout.test.mjs'];
export const syntheticSource = source => captureSources.includes(source?.replace(/:\d+$/, ''));
export function noLinks(path) {
  for (let part = resolve(path);;) {
    try { if (lstatSync(part).isSymbolicLink()) throw new Error('Links in fixture paths forbidden'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(part); if (parent === part) break; part = parent;
  }
  return resolve(path);
}
export function confined(base, path) {
  const rel = relative(base, path);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Fixture path escapes permitted root');
}
export function workRoot() {
  return realpathSync(noLinks(process.env.ZOO_WORK_ROOT ?? 'C:/Users/pinky/Documents/ChatGPT/zoo-work'));
}
export function stage1Path(path, existing = true) {
  const work = workRoot(), base = realpathSync(noLinks(resolve(work, 'logs/optimization/round-20261026d/stage1')));
  confined(work, base); noLinks(path);
  const absolute = resolve(path), real = existing ? realpathSync(absolute) : resolve(realpathSync(dirname(absolute)), relative(dirname(absolute), absolute));
  confined(base, real);
  if (real === base) throw new Error('Expected capture file, not stage1 root');
  return real;
}
