/** Registration checks grow with the implemented facets.
 * Source: architecture §15.7 / checklist 1.9, 1013/v2, 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceErrors } from '#server/engine/rules/source-catalog.mjs';
import { animalDefinitionErrors } from '#server/engine/rules/define-animal.mjs';
import { constraintRegistryErrors } from '#server/engine/rules/constraints/catalog.mjs';
import { isDeepStrictEqual } from 'node:util';

export function registryErrors(ruleSet, { site = 'beta', requireFacts = true, sourceCatalog } = {}) {
  const errors = [], keys = new Set(), facts = new Set(), slots = new Map();
  if (!ruleSet || !Array.isArray(ruleSet.animals) || !Array.isArray(ruleSet.facts)) return ['Invalid RuleSet shape'];
  for (const animal of ruleSet.animals) {
    if (!animal || typeof animal.key !== 'string' || !animal.key || keys.has(animal.key)) errors.push('Animal keys must be nonempty and unique');
    keys.add(animal?.key);
  }
  for (const fact of ruleSet.facts) {
    if (!fact || typeof fact.kind !== 'string' || !fact.kind || facts.has(fact.kind)) errors.push('Fact kinds must be nonempty and unique');
    facts.add(fact?.kind);
    try { defineFact(fact); }
    catch (error) { errors.push(`Fact ${fact?.kind}: ${error.message}`); continue; }
    for (const field of ['scope', 'shape', 'boundary', 'coverage', 'visibility', 'sources', 'merge'])
      if (!Object.hasOwn(fact ?? {}, field)) errors.push(`Fact ${fact?.kind} is missing ${field}`);
    if (!['turn', 'turnPlayer', 'player', 'game', 'event'].includes(fact?.scope)) errors.push(`Fact ${fact?.kind} has invalid scope`);
    if (!['public', 'judge', 'owner_private'].includes(fact?.visibility)) errors.push(`Fact ${fact?.kind} has invalid visibility`);
    errors.push(...sourceErrors(sourceCatalog, fact, site));
  }
  // During migration, legacy catalog stubs have no archetype. An authored
  // archetype opts into the entire definition contract, without partial defaults.
  for (const animal of ruleSet.animals) if (Object.hasOwn(animal ?? {}, 'archetype')) {
    errors.push(...animalDefinitionErrors(animal).map(error => `Animal ${String(animal.key)}: ${error}`));
    if (Array.isArray(animal.uses)) for (const kind of animal.uses)
      if (!facts.has(kind)) errors.push(`Animal ${String(animal.key)} uses an unregistered fact: ${String(kind)}`);
    for (const declared of Array.isArray(animal.constraints) ? animal.constraints : []) {
      const registered = ruleSet.constraints?.find(constraint => constraint.rule === declared?.rule);
      if (!registered || !isDeepStrictEqual(registered, declared))
        errors.push(`Animal ${String(animal.key)} constraint is not registered unchanged: ${String(declared.rule)}`);
    }
    for (const rule of animal.execution?.rules ?? [])
      if (!ruleSet.constraints?.some(constraint => constraint.rule === rule))
        errors.push(`Animal ${String(animal.key)} uses an unregistered constraint: ${String(rule)}`);
    for (const facet of ['placement', 'intercept', 'finalize']) if (animal[facet]) {
      const hook = animal[facet], key = `${facet}:${hook.slot}`;
      if (slots.has(key) && slots.get(key) !== hook.apply) errors.push(`Conflicting implementation for ${key}`);
      slots.set(key, hook.apply);
    }
  }
  if (requireFacts && !facts.size) errors.push('RuleSet must register its fact catalog');
  errors.push(...constraintRegistryErrors(ruleSet.constraints ?? [], ruleSet.facts));
  return errors;
}

export function assertRegistry(ruleSet, options) {
  const errors = registryErrors(ruleSet, options);
  if (errors.length) throw Object.assign(new Error(`RuleSet registration failed: ${errors.join('; ')}`), { code: 'rules_registry', errors });
  return ruleSet;
}
