import type { AnimalDefinition } from './declaration-types.js';

/** Declaration boundary only; runtime validation remains in the .mjs implementation. */
export function defineAnimal(definition: AnimalDefinition): Readonly<AnimalDefinition>;
