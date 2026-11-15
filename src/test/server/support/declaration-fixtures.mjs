import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';

/** Explicit S inputs for pure record-reader and kernel unit fixtures. */
export const submittedUse = input => ({
  ownerId: input.playerId, actorType: 'player', kind: 'use', payload: {}, revision: 0,
  origin: 'human', withdrawal: { active: false }, ...input,
});

/** Each author supplies independent S declarations, J reviews and Q executions. */
export function setDeclarations(room, { uses = [], reviews = [], diceRolls = [], executions = [] } = {}) {
  room.current.records.declarations = { ...createDeclarationRecords(), uses, diceRolls };
  room.current.records.decisions ??= createDecisionRecords();
  room.current.records.decisions.declarationReviews = reviews;
  room.current.records.receipts ??= createReceiptRecords();
  room.current.records.receipts.declarationReceipts = executions;
  return room;
}
