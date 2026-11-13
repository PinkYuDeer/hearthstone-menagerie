import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { isDeepStrictEqual } from 'node:util';
import { constraintDefinitionErrors } from '#server/engine/rules/constraints/define.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';

export { GRANT_PRIORITY, RULES_VERSION, KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';
export { animalKeyOf, isAnimalKey } from '#server/engine/rules/shared/animal-identity.mjs';

/** A detached pure rule set contains only the definitions explicitly supplied. */
export function createRuleSet(animals = [], { facts = [], constraints = [], params = KERNEL_PARAMS } = {}) {
  if (!Array.isArray(animals)) throw new TypeError('RuleSet requires an animal definition array');
  if (!Array.isArray(constraints)) throw new TypeError('RuleSet constraints must be an array');
  const registered = new Map();
  for (const definition of [...constraints, ...animals.flatMap(animal => animal.constraints ?? [])]) {
    const errors = constraintDefinitionErrors(definition);
    if (errors.length) throw new TypeError(`Invalid constraint: ${errors.join('; ')}`);
    const previous = registered.get(definition.rule);
    if (previous && !isDeepStrictEqual(previous, definition))
      throw new TypeError(`Conflicting constraint rule: ${definition.rule}`);
    if (!previous) registered.set(definition.rule, definition);
  }
  return immutable({ animals, facts, constraints: [...registered.values()], params });
}
