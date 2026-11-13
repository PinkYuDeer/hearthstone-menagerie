import { hasAnimalModule } from '#server/engine/rules/animal-keys.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';

/** Explicit rule sets authorize their own identities; omitted sets use discovered modules. */
export const isAnimalKey = hasAnimalModule;
export function animalKeyOf(value, { animals } = {}) {
  if (!animals?.some(definition => definition.key === value) && !isAnimalKey(value)) throw new RangeError('Unknown animal identity');
  return value;
}

/** An explicitly supplied definition set is authoritative: missing entries are
 * not replaced by production definitions. Omitted sets load only this key. */
export function animalDefinitionFor(value, { animals } = {}) {
  const key = animalKeyOf(value, { animals });
  return animals === undefined ? loadAnimal(key) : animals.find(definition => definition.key === key);
}
export const isGrantProvider = (value, options) => animalDefinitionFor(value, options)?.copyProvider === true;
