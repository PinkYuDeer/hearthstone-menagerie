import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Process artifacts live outside both repositories, beside them in the shared
// workspace parent (…/ChatGPT/zoo-work). ZOO_WORK_ROOT overrides the location.
export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function workRoot(env = process.env) {
  return env.ZOO_WORK_ROOT ? resolve(env.ZOO_WORK_ROOT) : resolve(repositoryRoot, '..', 'zoo-work');
}

export const workPath = (...parts) => join(workRoot(), ...parts);
