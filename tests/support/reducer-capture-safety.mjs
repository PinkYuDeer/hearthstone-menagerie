// Optional synthetic fixture reproduction guards; no production imports.
import { realpathSync, lstatSync } from 'node:fs';
import { resolve, relative, sep, dirname } from 'node:path';
export const syntheticSource = source => /^(?:formal-[^/]+\.test\.mjs|live-test-(?:automation|loadout|room)\.test\.mjs|new-lion-survivor\.test\.mjs|public-combat-memory\.test\.mjs|helpers\/rabbit-round-fixture\.mjs|platform\/bridge\.test\.mjs)(?::\d+)?$/.test(source);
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
  if (rel === '..' || rel.startsWith('..' + sep) || /^[A-Za-z]:/.test(rel)) throw new Error('Fixture path escapes permitted root');
}
export function workRoot() {
  return realpathSync(noLinks(process.env.ZOO_WORK_ROOT ?? 'C:/Users/pinky/Documents/ChatGPT/zoo-work'));
}
export function stage0Path(path, existing = true) {
  const work = workRoot(), base = realpathSync(noLinks(resolve(work, 'logs/optimization/round-20261026d/stage0')));
  confined(work, base); noLinks(path);
  const absolute = resolve(path), real = existing ? realpathSync(absolute) : resolve(realpathSync(dirname(absolute)), relative(dirname(absolute), absolute));
  confined(base, real);
  if (real === base) throw new Error('Expected fixture file, not stage0 root');
  return real;
}
