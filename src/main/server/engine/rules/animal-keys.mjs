import { readdirSync } from 'node:fs';

/** Only filenames are discovered here; importing identity helpers evaluates no animal definitions. */
const directory = new URL('./animals/', import.meta.url);
export const ANIMAL_MODULES = Object.freeze(readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
  .map(entry => Object.freeze({ key: entry.name.slice(0, -4), url: new URL(entry.name, directory).href }))
  .sort((left, right) => left.key.localeCompare(right.key)));
const keys = new Set(ANIMAL_MODULES.map(entry => entry.key));
export const hasAnimalModule = key => typeof key === 'string' && keys.has(key);

/** Resolve a discovered definition URL without evaluating its behavior module. */
export function animalKeyForModule(url) {
  const entry = ANIMAL_MODULES.find(candidate => candidate.url === url);
  if (!entry) throw new RangeError('Unknown animal module URL');
  return entry.key;
}
