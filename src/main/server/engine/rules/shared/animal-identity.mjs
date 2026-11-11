import { hasAnimalModule } from '#server/engine/rules/animal-keys.mjs';

/** Identity is membership in the discovered module set, never a syntax-only guess. */
export const isAnimalKey = hasAnimalModule;
export function animalKeyOf(value) {
  if (!isAnimalKey(value)) throw new RangeError('Unknown animal identity');
  return value;
}
