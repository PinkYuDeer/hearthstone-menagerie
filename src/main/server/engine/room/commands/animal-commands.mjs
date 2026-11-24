/** Assemble the room handlers explicitly declared by the selected animal definitions. */
import { animalDamageCommand } from '#server/engine/room/commands/playing-combat.mjs';
import { animalObservationCommand } from '#server/engine/room/commands/playing-facts.mjs';
import { animalTargetConfirmationCommand } from '#server/engine/room/commands/ingest.mjs';
import { animalDecisionCommand } from '#server/engine/room/commands/postgame-decisions.mjs';
import { animalIngestReviewCommand, boardIngestReviewCommand } from '#server/engine/room/commands/ingest-reviews.mjs';

/** @param {import('#server/engine/rules/declaration-types.js').AnimalDefinition} animal */
const registrationsOf = animal => animal.registrations ?? [];

/** @param {{animals: readonly import('#server/engine/rules/declaration-types.js').AnimalDefinition[]}} ruleSet */
export function animalRoomCommands(ruleSet) {
  const registrations = ruleSet.animals.flatMap(registrationsOf), commands = [];
  for (const registration of registrations) {
    const authority = [...new Set(registration.actors.map(actor => actor === 'judge' ? 'judge' : 'player'))];
    if (registration.observe) commands.push(animalObservationCommand(registration, authority));
    if (registration.decisionAudit) commands.push(animalDecisionCommand(registration, authority));
    if (registration.targetConfirmationAudit) commands.push(animalTargetConfirmationCommand(registration, authority));
    if (registration.reviewCategory) commands.push(animalIngestReviewCommand(registration, authority));
    if (registration.damageAction) commands.push(animalDamageCommand(registration, authority));
  }
  if (!registrations.some(registration => registration.reviewCategory === 'board')) commands.push(boardIngestReviewCommand());
  return commands;
}
