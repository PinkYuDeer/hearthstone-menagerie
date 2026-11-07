import { CURRENT_LION_SELECTION, lionSelectionFor } from './lion-rule.mjs';
import { roleForSkill } from './skills.mjs';
import { roleIdForAnimal, isAnimal } from './animal-keys.mjs';

// 乌龟已重做为进入对局自动生效的被动玄甲，不再创建协作执行任务。
export const EXECUTION_ROLE_IDS = Object.freeze([1, 8, 9, 15, 16, roleIdForAnimal('rhino'), roleIdForAnimal('koala'), roleIdForAnimal('electric-eel')]);

export function isExecutionAbility(room, request) {
  const roleId = roleForSkill(room, request);
  // The accepted Lion timing change records only the activation round. Its
  // next-round target is derived from the last real elimination, so this new
  // form has no player notification or two-step execution. Keep legacy
  // directed declarations on the old execution path for archived rooms.
  if (roleId === 1 && request.payload?.targetId == null && lionSelectionFor(request) !== CURRENT_LION_SELECTION) return false;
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
    && ([8, 9, 15].includes(roleForSkill(room, request)) || ['rhino', 'koala'].some(key => isAnimal(roleForSkill(room, request), key)))
    && request.payload?.targetId == null;
}

// 考拉的沉睡回合须到公布时点才让全场知道。没有伴侣按时自动通知时，审批只
// 接受申报，由发动者本人或裁判在公布时点主动通知全场。
export function awaitingFieldAnnouncement(room, request) {
  return isGlobalNotificationAbility(room, request) && isAnimal(roleForSkill(room, request), 'koala')
    && !request.fieldAnnouncedAt && !request.collaboration;
}

export function collaborationAwaitingAcknowledgement(request) {
  const collaboration = request.collaboration;
  return collaboration?.mode === 'two_step' && !collaboration.completedAt
    && !collaboration.judgeNotificationConfirmation
    && collaboration.playerIds.some(id => !(collaboration.acknowledgedPlayerIds ?? []).includes(id));
}
