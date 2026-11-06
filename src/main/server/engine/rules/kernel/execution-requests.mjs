/** Request-level execution queries used by the room orchestration. Animal
 * identity is already resolved by the caller (new engine grants/instances),
 * so this module no longer reads legacy numeric roles.
 * Source: beta-completion 02-engine-switch step 1 missing interface. */

/** Execution workflow animals: lion, cat, rabbit, pangolin, goshawk. */
export const EXECUTION_ANIMAL_KEYS = Object.freeze(['lion', 'cat', 'rabbit', 'pangolin', 'goshawk']);
export const GLOBAL_NOTIFICATION_ANIMAL_KEYS = Object.freeze(['cat', 'rabbit', 'pangolin']);

const kind = request => request?.kind ?? request?.payload?.mode;
export const isExecutionRequest = (animalKey, request) =>
  kind(request) !== 'copy' && EXECUTION_ANIMAL_KEYS.includes(animalKey);
export const isTwoStepRequest = (animalKey, request) =>
  request?.collaboration?.mode === 'two_step'
  || request?.executionWorkflowVersion === 2 && isExecutionRequest(animalKey, request);
export const isGlobalNotificationRequest = (animalKey, request) =>
  isExecutionRequest(animalKey, request) && GLOBAL_NOTIFICATION_ANIMAL_KEYS.includes(animalKey)
  && request?.payload?.targetId == null;

/** Two-step collaboration still needs at least one acknowledgement before the
 * judge's notification confirmation or completion can close it. */
export function collaborationAwaitingAcknowledgement(request) {
  const collaboration = request?.collaboration;
  if (collaboration?.closedAt) return false;
  if (collaboration?.receiptWindow?.kind === 'rabbit_upgrade' && !collaboration.receiptWindow.receiptRequired) return false;
  return collaboration?.mode === 'two_step' && !collaboration.completedAt
    && !collaboration.judgeNotificationConfirmation
    && collaboration.playerIds.some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id));
}
