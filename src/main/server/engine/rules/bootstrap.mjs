/** Current definitions and startup validation live outside the pure kernel. */
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { assertRegistry as assertKernelRegistry, registryErrors as kernelRegistryErrors } from '#server/engine/rules/kernel/registry-check.mjs';
import { BETA_SOURCE_CATALOG } from '#server/engine/rules/adapters/source-catalog.mjs';
import { ANIMAL_IMPLEMENTATIONS } from '#server/engine/rules/animals/implementations.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';

export function registryErrors(ruleSet, { sourceCatalog = BETA_SOURCE_CATALOG, ...options } = {}) {
  return kernelRegistryErrors(ruleSet, { sourceCatalog, ...options });
}

export function assertRegistry(ruleSet, { sourceCatalog = BETA_SOURCE_CATALOG, ...options } = {}) {
  return assertKernelRegistry(ruleSet, { sourceCatalog, ...options });
}

export function loadRuleSet({ sourceCatalog = BETA_SOURCE_CATALOG, site = 'beta', requireFacts = true, ...definition } = {}) {
  const defaults = createRuleSet();
  const animals = defaults.animals.map(stub => ({ ...stub,
    ...ANIMAL_IMPLEMENTATIONS.find(animal => animal.key === stub.key) }));
  return assertRegistry(createRuleSet({ facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS, animals, ...definition }),
    { sourceCatalog, site, requireFacts });
}

export const RULE_SET = loadRuleSet();
