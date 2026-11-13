import type { FactDefinition } from '../declaration-types.js';

/** Declaration boundary only; runtime validation remains in the .mjs implementation. */
export function defineFact(definition: FactDefinition): Readonly<FactDefinition>;
