/** Animal-owned write-time reducers return patches; authenticated commands apply them.
 * Original audit snapshots are never replayed or mutated by this runtime dispatch. */
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';

/** @param {Partial<import('./decision-record-types.js').DeclarationReview>} previous
 * @param {import('./decision-record-types.js').DecisionAuditRecord} update
 * @param {import('../../rules/declaration-types.js').AnimalDefinition|undefined|null} definition
 * @returns {object} */
export function recordAnimalReviewProof(previous, update, definition) {
  return definition?.records?.reviewProof?.(previous, update) ?? {};
}

/** Field permission follows the original declaration/copy FK, never a replacement live grant.
 * @param {import('./room-record-types.js').DraftRoom} room
 * @param {import('./decision-record-types.js').DeclarationReview} review
 * @param {{animals?: readonly import('../../rules/declaration-types.js').AnimalDefinition[]}} [options]
 * @returns {string[]} */
export function declarationReviewFields(room, review, options = {}) {
  const uses = room.current.records.declarations.uses.filter(use => use.id === review.id);
  if (uses.length > 1) return [];
  const resolved = uses.length ? resolveDeclarationIdentity(room, uses[0], options)
    : resolveAbilityReferenceIdentity(room, review, options);
  const identity = resolved.identity;
  if (!identity?.animalKey || identity.relationState) return [];
  return definitionRecordFields(animalDefinitionFor(identity.animalKey, options), 'declarationReview');
}

/** @param {import('../../rules/declaration-types.js').AnimalDefinition|undefined} definition
 * @param {string} site @returns {string[]} */
function definitionRecordFields(definition, site) {
  const fields = definition?.records?.recordFields?.(site) ?? [];
  if (!Array.isArray(fields) || fields.some(field => typeof field !== 'string' || !field)
    || new Set(fields).size !== fields.length) throw new TypeError('Animal record fields must be a finite unique field list');
  return fields;
}

/** Read metadata from the explicit definition set; only omitted sets use full production discovery.
 * No audit carrier is interpreted or rewritten, and an empty/subset set never loads missing animals.
 * @param {string} site
 * @param {{animals?: readonly import('../../rules/declaration-types.js').AnimalDefinition[]}} [options]
 * @returns {string[]} */
export function registeredRecordFields(site, { animals } = {}) {
  const definitions = animals === undefined ? loadAllAnimals() : animals;
  return [...new Set(definitions.flatMap(definition => definitionRecordFields(definition, site)))];
}
