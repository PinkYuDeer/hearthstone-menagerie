/** @typedef {import('./room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./observation-record-types.js').ObservationAdmission} ObservationAdmission */
/** @typedef {import('./observation-record-types.js').ObservationScope} ObservationScope */
/** @typedef {import('./observation-record-types.js').ObservationWatermarks} ObservationWatermarks */
/** @typedef {import('./observation-record-types.js').ObservationLeafPatch} ObservationLeafPatch */

const clone = structuredClone;
const sameScope = (left, right) => left != null && right != null
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);

/** Append a real admission only after its source was staged and validated.
 * A new source scope starts a separate observation history; no old body or
 * aggregate projection is translated into an admission here.
 * @param {DraftRoom} room
 * @param {ObservationScope} scope
 * @param {ObservationAdmission} admission
 * @param {ObservationWatermarks} watermarks
 * @returns {ObservationLeafPatch} */
export function appendObservationAdmission(room, scope, admission, watermarks) {
  const records = room.current.records.observations, retained = sameScope(records.scope, scope);
  const firstBinding = records.scope?.gameUuid === null && typeof scope.gameUuid === 'string'
    && ['roomId', 'roomRound', 'attemptId'].every(key => records.scope?.[key] === scope[key]);
  const inherited = retained ? records.sources : firstBinding
    ? records.sources.filter(row => ['legacy_automatic', 'legacy_unique_formal', 'penalty_inputs', 'registration_inputs'].includes(row.kind)) : [];
  const sources = clone(inherited), reference = admission.document;
  if (!sources.some(row => row.documentHash === reference.documentHash && row.kind === reference.kind))
    sources.push(clone(reference));
  return {
    'current.records.observations.scope': clone(scope),
    'current.records.observations.sources': sources,
    'current.records.observations.admissions': [...clone(retained ? records.admissions : []), clone(admission)],
    'current.records.observations.watermarks': clone(watermarks),
  };
}
