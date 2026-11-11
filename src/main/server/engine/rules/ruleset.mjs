import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';

export { GRANT_PRIORITY, RULES_VERSION, KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';
export { animalKeyOf, isAnimalKey } from '#server/engine/rules/shared/animal-identity.mjs';

/** A detached pure rule set contains only the definitions explicitly supplied. */
export function createRuleSet(animals = [], { facts = [], constraints = [], params = KERNEL_PARAMS } = {}) {
  if (!Array.isArray(animals)) throw new TypeError('RuleSet requires an animal definition array');
  return immutable({ animals, facts, constraints, params });
}
