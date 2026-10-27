import { readFile } from 'node:fs/promises';
import { ROLE_NAMES } from '../../lib/skills.mjs';
import { digest } from '../ingest/contracts.ts';

// These keys are an immutable mapping for the legacy rules release. Append new keys; never renumber history.
const KEYS = ['lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk', 'white-wolf', 'spider', 'mandarin-duck', 'panda', 'hedgehog', 'peacock', 'owl', 'rooster', 'flamingo', 'pufferfish', 'dog', 'koi'];
export async function legacyRuleset() {
  if (KEYS.length !== ROLE_NAMES.length - 1) throw new Error('Add a permanent animalKey before registering a new animal');
  const files = ['skills.mjs', 'tournament.mjs', 'rules-version.mjs', 'execution.mjs', 'pregame.mjs', 'postgame.mjs', 'standings.mjs', 'battletag.mjs'];
  const content = await Promise.all(files.map(name => readFile(new URL('../../lib/' + name, import.meta.url), 'utf8')));
  const manifest = { schemaVersion: 1, engineVersion: 'legacy-js-adapter-0.1', automationStatus: 'manual-adjudication', animals: KEYS.map((animalKey, index) => ({ animalKey, legacyRoleId: index + 1, displayName: ROLE_NAMES[index + 1], automaticScoring: false })), sourceDigests: Object.fromEntries(files.map((name, index) => [name, digest(content[index])])) };
  return { digest: 'sha256:' + digest(manifest), ...manifest };
}
