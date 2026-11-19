import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { factDefinitions } from '#server/engine/rules/facts/definitions.mjs';

export { defineFact };
export const FACT_DEFINITIONS = factDefinitions();
export function createFactCatalog(definitions = FACT_DEFINITIONS) {
  const catalog = new Map();
  for (const value of definitions) {
    const fact = defineFact(value);
    if (catalog.has(fact.kind)) throw new TypeError('Duplicate fact kind: ' + fact.kind);
    catalog.set(fact.kind, fact);
  }
  return Object.freeze({ definitions: Object.freeze([...catalog.values()]),
    get(kind) { if (!catalog.has(kind)) throw new RangeError('Unregistered fact kind: ' + kind); return catalog.get(kind); },
  });
}
