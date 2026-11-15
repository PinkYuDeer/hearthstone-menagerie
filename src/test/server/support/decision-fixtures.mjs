import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';

/** Author J inputs directly while preserving the independent D/S/F branches. */
export function setDecisionInputs(room, decisions = {}) {
  room.current.records ??= {};
  room.current.records.decisions = { ...createDecisionRecords(), ...decisions };
  return room;
}
