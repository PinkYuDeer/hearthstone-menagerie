import { observationInputs, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';

/** Only the already-validated, selected O boundary supplies source measurements.
 * Missing and rejected boundaries never fall back to an original document.
 * @param {import('../../../room/records/room-record-types.js').DraftRoom} room
 * @returns {import('../../../room/records/source-input-types.js').SourceInput[] | null} */
export function sourceInputs(room) {
  return observationInputs(room, observationScope(room)).value?.sourceInputs ?? null;
}
/** Returns original input references, not a reconstructed legacy field bag.
 * @template {import('../../../room/records/source-input-types.js').SourceInput['kind']} Kind
 * @param {import('../../../room/records/room-record-types.js').DraftRoom} room
 * @param {Kind} kind
 * @returns {Extract<import('../../../room/records/source-input-types.js').SourceInput, {kind: Kind}>[]} */
export function sourcesOf(room, kind) {
  /** @param {import('../../../room/records/source-input-types.js').SourceInput} input
   * @returns {input is Extract<import('../../../room/records/source-input-types.js').SourceInput, {kind: Kind}>} */
  const matches = input => input.kind === kind;
  return (sourceInputs(room) ?? []).filter(matches);
}

/** Proof values retain their original signature domain. The O boundary owns closure and path validation. */
export function sourceValue(room, pointer) {
  const boundary = observationInputs(room, observationScope(room)).value;
  if (!boundary || boundary.sourceInputs === null || typeof boundary.resolveSourceValue !== 'function')
    throw new TypeError('Source proof boundary unavailable');
  return boundary.resolveSourceValue(pointer);
}
export const sourceEvidence = (room, source) => source.reference.evidenceRefs.map(pointer => sourceValue(room, pointer));
export const originalSource = (room, source) => sourceValue(room, source.origin);

/** An inner scope is an independent claim, not a place to promote the envelope UUID. */
export function assessmentScopeMatches(claim, scope) {
  return claim?.kind === 'unscoped' || claim?.kind === 'coordinates'
    && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => claim.value[key] === scope[key]);
}
