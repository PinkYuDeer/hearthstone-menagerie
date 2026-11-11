/** Full production assembly is separate from the pure, explicitly supplied rule set. */
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { assertRegistry as assertKernelRegistry, registryErrors as kernelRegistryErrors } from '#server/engine/rules/kernel/registry-check.mjs';
import { BETA_SOURCE_CATALOG } from '#server/engine/rules/adapters/source-catalog.mjs';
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

export const RULE_SET = loadRuleSet();
export const ANIMAL_KEYS = Object.freeze(RULE_SET.animals.map(animal => animal.key));
export const ANIMAL_NAMES = Object.freeze(Object.fromEntries(RULE_SET.animals.map(animal => [animal.key, animal.catalog.name])));
