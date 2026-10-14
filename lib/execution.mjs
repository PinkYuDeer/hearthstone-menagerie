import { roleForSkill } from './skills.mjs';

// 乌龟已重做为进入对局自动生效的被动玄甲，不再创建协作执行任务。
export const EXECUTION_ROLE_IDS = Object.freeze([1, 8, 9, 15, 16]);

export function isExecutionAbility(room, request) {
  return (request.kind ?? request.payload?.mode) !== 'copy' && EXECUTION_ROLE_IDS.includes(roleForSkill(room, request));
}

export function isTwoStepExecution(room, request) {
  return request.collaboration?.mode === 'two_step'
    || request.executionWorkflowVersion === 2 && isExecutionAbility(room, request);
}

// Only the current, targetless rules notify the whole affected field. Saved
// directed declarations retain their separate judge execution check.
export function isGlobalNotificationAbility(room, request) {
  return isExecutionAbility(room, request)
    && [8, 9, 15].includes(roleForSkill(room, request))
    && request.payload?.targetId == null;
}

export function collaborationAwaitingAcknowledgement(request) {
  const collaboration = request.collaboration;
  return collaboration?.mode === 'two_step' && !collaboration.completedAt
    && !collaboration.judgeNotificationConfirmation
    && collaboration.playerIds.some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id));
}
