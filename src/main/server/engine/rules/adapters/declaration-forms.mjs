/** Public declaration descriptors for the room page (stage 09 task 2).
 *
 * The page builds every skill form from these: the animal file's `declare`
 * (stages, charges, targets, schema with titles, descriptions and
 * placeholders) plus `present.formKey`, which names one of the page's
 * dedicated components only for the complex forms. Functions (`validate`)
 * stay on the server; the server validates every declaration again. */
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

const plain = value => JSON.parse(JSON.stringify(value ?? null));

export function declarationForm(animal) {
  const declare = animal.declare ?? { stages: [], charges: 0, targets: { count: 0 }, schema: { type: 'object', properties: {} } };
  return Object.freeze({
    roleId: legacyIdFor(animal.key), animalKey: animal.key, formKey: animal.present.formKey,
    stages: [...(declare.stages ?? [])], charges: declare.charges ?? 0,
    // A passive never declares and has no execution to notify; an entry constraint (no
    // declaration, but an execution notice) is neither passive nor declarable.
    passive: (declare.charges ?? 0) === 0 && !animal.execution,
    targets: plain(declare.targets ?? { count: 0 }), targeting: animal.interactions?.targeting ?? null,
    schema: plain(declare.schema ?? { type: 'object', properties: {} }),
    execution: animal.execution ? { mode: animal.execution.mode, audience: animal.execution.audience ?? null,
      notice: animal.execution.notice?.targets ?? null, rules: [...(animal.execution.rules ?? [])],
      receipt: animal.execution.notice?.receipt?.kind ?? null } : null,
    // A server-random declaration (koi dice) carries an operation id so a retry replays its lock.
    random: !!animal.random,
  });
}

let cached = null;
/** `{ [legacyRoleId]: descriptor }` for every animal of the current rule set. */
export function declarationForms() {
  cached ??= Object.freeze(Object.fromEntries(RULE_SET.animals.map(animal => [legacyIdFor(animal.key), declarationForm(animal)])));
  return cached;
}
