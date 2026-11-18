import { createHash } from 'node:crypto';
import { declarationIsActive, declarationReview, declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

/** Only the confirmed faces are public. Never publish the triggering operation, private ability, owner or symbiosis host.
 * @param {import('../records/room-record-types.js').DraftRoom} room
 * @returns {NonNullable<import('./public-page.js').PageDisplay['postgame']>} */
export function postgameDisplay(room, rules = {}) {
  const locks = Map.groupBy(room.current.records.declarations.diceRolls, roll => roll.useId);
  const uses = declarationUses(room);
  const rolls = [];
  for (const [useId, group] of locks) {
    const review = declarationReview(room, useId), use = uses.find(row => row.id === useId);
    if (group.length !== 1 || review?.status !== 'approved' || review.interruption) continue;
    if (use && (use.kind === 'copy' || !declarationIsActive(room, use))) continue;
    const { identity, diagnostics } = use ? resolveDeclarationIdentity(room, use, rules) : resolveAbilityReferenceIdentity(room, review, rules);
    if (!identity?.animalKey || identity.relationState || diagnostics.length) continue;
    const random = animalDefinitionFor(identity.animalKey, rules)?.random;
    const [{ dice, authority }] = group;
    if (!random || !['server', 'recorded'].includes(authority) || !Array.isArray(dice) || dice.length !== random.dice
      || dice.some(face => !Number.isSafeInteger(face) || face < random.minimum || face > random.maximum)) continue;
    // Some historical ids identify a source. A stable display key lets clients animate new results without forwarding those ids.
    const id = createHash('sha256').update(JSON.stringify([room.id, room.meta.gameNumber, useId])).digest('hex').slice(0, 24);
    rolls.push({ id, dice: [...dice] });
  }
  return { rolls };
}
