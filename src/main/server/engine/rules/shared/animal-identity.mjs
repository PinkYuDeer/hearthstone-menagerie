import { hasAnimalModule } from '#server/engine/rules/animal-keys.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

/** Identity is membership in the discovered module set, never a syntax-only guess. */
export const isAnimalKey = hasAnimalModule;
export function animalKeyOf(value) {
  if (!isAnimalKey(value)) throw new RangeError('Unknown animal identity');
  return value;
}

/** An explicitly supplied definition set is authoritative: missing entries are
 * not replaced by production definitions. Omitted sets load only this key. */
export function animalDefinitionFor(value, { animals } = {}) {
  const key = animalKeyOf(value);
  return animals === undefined ? loadAnimal(key) : animals.find(definition => definition.key === key);
}
export const isGrantProvider = (value, options) => typeof animalDefinitionFor(value, options)?.grants === 'function';
