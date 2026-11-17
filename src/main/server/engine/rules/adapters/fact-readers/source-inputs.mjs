import { observationInputs, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { readAdmittedSnapshotClock } from '#server/ingest/integration/ingest-snapshot-clock.mjs';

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

/** Actual saved clock: no journal, display-stage or room-round inference. */
export function currentSourceClock(room) {
  const boundary = observationInputs(room, observationScope(room)).value;
  const admission = boundary?.selectedSnapshotAdmission;
  const selected = row => !admission || row.origin.source.kind === admission.document.kind
    && row.origin.source.documentHash === admission.document.documentHash;
  const context = sourcesOf(room, 'context').find(selected)?.data;
  if (!context || context.version !== 2 || context.roomRound !== room.meta?.gameNumber
    || typeof context.gameUuid !== 'string' || !context.gameUuid.trim() || context.gameUuid.length > 256) return null;
  const value = sourcesOf(room, 'clock').find(selected)?.data, binding = value?.binding;
  const snapshot = admission && sourcesOf(room, 'snapshot').find(row => row.data.digest === binding?.snapshotDigest
    && row.origin.source.kind === admission.document.kind
    && row.origin.source.documentHash === admission.document.documentHash);
  // A modern seal stores witnesses, not a computed clock. Re-evaluate the
  // physical observation with that admission's frozen roster, never the live one.
  const clock = snapshot ? readAdmittedSnapshotClock(snapshot.data, { ...room, roster: { ...room.roster, players: admission.players } }).clock : value?.clock;
  if (!clock || binding?.roomRound !== context.roomRound || binding?.gameUuid !== context.gameUuid
    || !Number.isSafeInteger(value.revision) || value.revision < 1
    || !Number.isSafeInteger(clock.gameRound) || clock.gameRound < 1 || clock.gameRound > 100
    || !['recruit', 'combat', 'complete'].includes(clock.phase)
    || typeof clock.evidenceFactId !== 'string' || !clock.evidenceFactId.trim() || clock.evidenceFactId.length > 256) return null;
  return { gameRound: clock.gameRound, phase: clock.phase, evidenceFactId: clock.evidenceFactId };
}
