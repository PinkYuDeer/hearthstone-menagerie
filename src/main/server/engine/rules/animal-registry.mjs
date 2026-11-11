import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ANIMAL_MODULES } from '#server/engine/rules/animal-keys.mjs';
import { validateAnimalDefinition } from '#server/engine/rules/define-animal.mjs';

const require = createRequire(import.meta.url);
const moduleDefault = url => require(fileURLToPath(url)).default;

/** Loading is synchronous on Node 26. Definition modules and their dependencies
 * must remain free of top-level await; mere registry import loads none of them. */
export function createAnimalRegistry(modules, { loadModule = moduleDefault } = {}) {
  const files = new Map(), loaded = new Map(), catalogIds = new Map();
  for (const entry of modules) {
    if (!entry || typeof entry.key !== 'string' || !entry.key || typeof entry.url !== 'string'
        || new URL(entry.url).pathname.split('/').at(-1) !== `${entry.key}.mjs` || files.has(entry.key))
      throw new TypeError('Animal module filenames and keys must be unique');
    files.set(entry.key, entry.url);
  }
  function loadAnimal(key) {
    if (!files.has(key)) throw new RangeError('Unknown animal identity');
    if (loaded.has(key)) return loaded.get(key);
    const definition = loadModule(files.get(key));
    validateAnimalDefinition(definition);
    if (definition.key !== key) throw new TypeError(`Animal filename/key mismatch: ${key}`);
    const catalog = definition.catalog;
    if (!Number.isSafeInteger(catalog?.id) || catalog.id < 1 || typeof catalog.name !== 'string' || !catalog.name.trim())
      throw new TypeError(`Animal catalog identity is required: ${key}`);
    if (catalogIds.has(catalog.id) && catalogIds.get(catalog.id) !== key)
      throw new TypeError(`Duplicate animal catalog id: ${catalog.id}`);
    catalogIds.set(catalog.id, key);
    loaded.set(key, definition);
    return definition;
  }
  const loadAnimals = keys => {
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Animal keys must be a unique array');
    return Object.freeze(keys.map(loadAnimal));
  };
  const loadAllAnimals = () => Object.freeze([...files.keys()].map(loadAnimal)
    .sort((left, right) => left.catalog.id - right.catalog.id));
  return Object.freeze({ loadAnimal, loadAnimals, loadAllAnimals });
}

const registry = createAnimalRegistry(ANIMAL_MODULES);
export const { loadAnimal, loadAnimals, loadAllAnimals } = registry;
