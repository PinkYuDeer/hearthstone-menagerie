/** Pure reads over the selected current or historical carrier. The boundary resolves source documents once. */
/** @import { FactScope } from '../../room/records/fact-record-types.js' */
/** @import { ObservationRecords } from '../../room/records/observation-record-types.js' */
/** @import { ObservationInputs, ObservationInputRoom, ObservationInputResult, SealedRuleSnapshot
 * } from '../../room/records/observation-input-types.js' */

/** Original coordinates only. A historical caller selects its own section before deriving the scope.
 * @param {{id:string,meta?:{gameNumber?:number|null},current?:{records?:{observations?:ObservationRecords}}}} room
 * @returns {FactScope} */
export function observationScope(room) {
  const original = room.current?.records?.observations;
  return { roomId: room.id, roomRound: room.meta?.gameNumber ?? 0,
    attemptId: original?.attempt?.id ?? original?.scope?.attemptId ?? null, gameUuid: original?.scope?.gameUuid ?? null };
}

/** @param {FactScope | null | undefined} value */
const completeScope = value => !!value && typeof value.roomId === 'string' && Number.isSafeInteger(value.roomRound)
  && value.roomRound >= 0 && (value.attemptId === null || typeof value.attemptId === 'string')
  && (value.gameUuid === null || typeof value.gameUuid === 'string');

/** @param {FactScope | null | undefined} left @param {FactScope | null | undefined} right */
export function sameObservationAttempt(left, right) {
  return completeScope(left) && completeScope(right) && !!left && !!right
    && left.roomId === right.roomId && left.roomRound === right.roomRound && left.attemptId === right.attemptId;
}

/** @param {FactScope | null | undefined} left @param {FactScope | null | undefined} right */
export function sameObservationScope(left, right) {
  return sameObservationAttempt(left, right) && left?.gameUuid === right?.gameUuid;
}

/** The caller selects a historical round's carrier explicitly. There is no fallback to the current round.
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope
 * @returns {ObservationInputResult<ObservationInputs>} */
export function observationInputs(room, expectedScope) {
  const value = room?.observationInputs;
  if (!completeScope(expectedScope)) return { value: null, diagnostics: [{ code: 'observation_scope_missing' }] };
  if (!value) return { value: null, diagnostics: [{ code: 'observation_inputs_missing', expectedScope }] };
  const diagnostics = [...value.diagnostics];
  if (!value.scope) return { value: null, diagnostics: [...diagnostics,
    { code: 'observation_scope_missing', expectedScope, actualScope: null }] };
  if (!sameObservationScope(value.scope, expectedScope)) return { value: null, diagnostics: [...diagnostics,
    { code: 'observation_scope_mismatch', expectedScope, actualScope: value.scope }] };
  return { value, diagnostics };
}

/** No snapshot is a valid direct-only input. Original digest and all original rows remain untouched.
 * @param {ObservationInputRoom | null | undefined} room @param {FactScope} expectedScope
 * @returns {ObservationInputResult<SealedRuleSnapshot>} */
export function observationSnapshot(room, expectedScope) {
  const input = observationInputs(room, expectedScope), value = input.value?.snapshot ?? null;
  if (value && !sameObservationScope(value, expectedScope)) return { value: null, diagnostics: [...input.diagnostics,
    { code: 'observation_snapshot_scope_mismatch', expectedScope, actualScope: value }] };
  return { value, diagnostics: input.diagnostics };
}
