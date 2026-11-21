/** Full production assembly is separate from the pure, explicitly supplied rule set. */
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { assertRegistry as assertKernelRegistry, registryErrors as kernelRegistryErrors } from '#server/engine/rules/kernel/registry-check.mjs';
import { BETA_SOURCE_CATALOG } from '#server/engine/rules/beta-source-catalog.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';

export function registryErrors(ruleSet, { sourceCatalog = BETA_SOURCE_CATALOG, ...options } = {}) {
  return kernelRegistryErrors(ruleSet, { sourceCatalog, ...options });
}

export function assertRegistry(ruleSet, { sourceCatalog = BETA_SOURCE_CATALOG, ...options } = {}) {
  return assertKernelRegistry(ruleSet, { sourceCatalog, ...options });
}

export function loadRuleSet({ sourceCatalog = BETA_SOURCE_CATALOG, site = 'beta', requireFacts = true,
  animals = loadAllAnimals(), facts = FACT_DEFINITIONS, constraints = CONSTRAINT_DEFINITIONS, params } = {}) {
  return assertRegistry(createRuleSet(animals, { facts, constraints, ...(params === undefined ? {} : { params }) }),
    { sourceCatalog, site, requireFacts });
}

// The production rule set is assembled on first use: importing this module evaluates no animal, so a test that
// hands the engine its own small rule set never loads the others.
let production = null, keys = null, names = null;
export const productionRuleSet = () => production ??= loadRuleSet();
export const productionAnimalKeys = () => keys ??= Object.freeze(productionRuleSet().animals.map(animal => animal.key));
export const productionAnimalNames = () => names ??= Object.freeze(Object.fromEntries(productionRuleSet().animals
  .map(animal => [animal.key, animal.catalog.name])));
// Transitional: the eager values stay until every reader calls the functions above.
export const RULE_SET = productionRuleSet();
export const ANIMAL_KEYS = productionAnimalKeys();
export const ANIMAL_NAMES = productionAnimalNames();
