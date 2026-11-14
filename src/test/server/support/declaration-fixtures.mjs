import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';

/** Explicit S inputs for pure record-reader and kernel unit fixtures. */
export const submittedUse = input => ({
  ownerId: input.playerId, actorType: 'player', kind: 'use', payload: {}, revision: 0,
  origin: 'human', withdrawal: { active: false }, ...input,
});

/** S and J remain separate collections; callers author each layer directly. */
export function setDeclarations(room, uses = [], reviews = [], diceRolls = []) {
  room.current.records.declarations = { ...createDeclarationRecords(), uses, diceRolls };
  room.current.skills = reviews;
  return room;
}
