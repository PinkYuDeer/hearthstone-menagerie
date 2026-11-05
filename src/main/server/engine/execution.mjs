import { CURRENT_LION_SELECTION, lionSelectionFor } from "./lion-rule.mjs";
import { roleForSkill, runtimeSkillEffect } from "./skills.mjs";

// 乌龟已重做为进入对局自动生效的被动玄甲，不再创建协作执行任务。
export const EXECUTION_ROLE_IDS = Object.freeze([1, 8, 9, 15, 16]);

export function isExecutionAbility(room, request) {
  const roleId = roleForSkill(room, request);
  // A targetless Lion accepts the activation first. Only the next recruit
  // start's living last-place target opens the ordinary execution workflow.
  if (roleId === 1 && request.payload?.targetId == null && lionSelectionFor(request) !== CURRENT_LION_SELECTION && runtimeSkillEffect(room, request).awaitingTarget) return false;
  return (request.kind ?? request.payload?.mode) !== 'copy' && EXECUTION_ROLE_IDS.includes(roleId);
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
  if (collaboration?.closedAt) return false;
  if (collaboration?.receiptWindow?.kind === 'rabbit_upgrade' && !collaboration.receiptWindow.receiptRequired) return false;
  return collaboration?.mode === 'two_step' && !collaboration.completedAt
    && !collaboration.judgeNotificationConfirmation
    && collaboration.playerIds.some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id));
}
