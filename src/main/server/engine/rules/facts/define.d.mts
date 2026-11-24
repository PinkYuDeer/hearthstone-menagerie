import type { FactDefinition, ManualInputDefinition } from '../declaration-types.js';

/** Declaration boundary only; runtime validation remains in the .mjs implementation. */
export function defineFact<const Kind extends string, const Manual extends ManualInputDefinition | undefined = undefined>(
  definition: FactDefinition & { kind: Kind; manual?: Manual },
): Readonly<Omit<FactDefinition, 'kind' | 'manual'> & { kind: Kind } &
  (Manual extends ManualInputDefinition ? { manual: Manual } : { manual?: never })>;
