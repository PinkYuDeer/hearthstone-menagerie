/** Execution queries consume animal metadata and the last projected obligation
 * snapshot. No animal whitelist or persisted collaboration state is authority. */
const kind = request => request?.kind ?? request?.payload?.mode;
export const isExecutionRequest = (definition, request) => kind(request) !== 'copy' && !!definition?.execution;
export const isTwoStepRequest = (definition, request) => isExecutionRequest(definition, request)
  && definition.execution.mode === 'two_step';
export const isGlobalNotificationRequest = (definition, request) => isExecutionRequest(definition, request)
  && definition.execution.notice?.targets === 'global';

export function collaborationAwaitingAcknowledgement(request, obligations = {}) {
  const root = request?.id ?? request?.instanceId;
  if (root == null) return false;
  return Object.values(obligations).some(row => row.kind === 'acknowledge' && row.state === 'open'
    && (row.useId ?? row.instanceId) === root && row.slot?.startsWith('execution:'));
}
