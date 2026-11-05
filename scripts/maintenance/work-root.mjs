import * as layout from '#server/paths.mjs';
import { join, resolve } from 'node:path';

// Process artifacts live outside both repositories, beside them in the shared
// workspace parent (…/ChatGPT/zoo-work). ZOO_WORK_ROOT overrides the location.
export const repositoryRoot = layout.repositoryRoot;

export function workRoot(env = process.env) {
  return env.ZOO_WORK_ROOT ? resolve(env.ZOO_WORK_ROOT) : layout.temporaryRoot;
}

export const workPath = (...parts) => join(workRoot(), ...parts);
