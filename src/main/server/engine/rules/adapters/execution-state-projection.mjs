/** Execution DTOs are a view of this command's derivation, never persisted flags.
 * Source: beta completion stage 04 / record-and-projection contract. */
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { projectSkillNotices, projectionUses, needsForUse, godState } from '#server/engine/rules/adapters/notice-projection.mjs';

const active = row => ['open', 'completed'].includes(row.state);
const unique = values => [...new Set(values)];
const targetKinds = new Set(['lion.board', 'fox.opponent', 'opponent.next', 'opponent.actual', 'viper.target']);
const inactive = (instance, effects, terminal) => terminal.state === 'known' && terminal.value < instance.grantWindow.from
  || effects.length > 0 && effects.every(effect => effect.kind === 'note'
    && ['outsideWindow', ...(instance.definition.present.inactiveNoticeKeys ?? [])].includes(effect.label?.key));

function verdict(rows, groups) {
  const observations = [...rows.flatMap(row => row.resolution?.observations ?? []),
    ...groups.flatMap(row => row.observations ?? [])];
  return observations.some(row => row.state === 'violated') ? 'violation'
    : observations.length > 0 && observations.every(row => row.state === 'notApplicable') ? 'not_applicable' : 'confirmed';
}
function statusFor({ use, instance, effects, needs, work, groups, notice, god, ineffective, immune, awaitingTarget, awaitingArmor }) {
  if (use.withdrawn || use.withdrawnAt || use.withdrawnWithRequestId || use.status === 'rejected' || instance.state === 'revoked')
    return 'ineffective';
  if (ineffective && !immune) return 'ineffective';
  if (god.awaitingBinding) return 'awaiting_target';
  if (needs.some(row => row.state === 'conflict')
    || groups.some(row => row.observations?.some(observation => observation.state === 'conflict'))) return 'conflict';
  if (awaitingArmor) return 'awaiting_armor';
  if (awaitingTarget) return 'awaiting_target';
  if (immune) return 'immune';
  if (use.status !== 'approved') return 'pending_evidence';
  const executions = work.filter(row => row.kind === 'confirmExecution'), evidence = work.filter(row => row.kind === 'evidence');
  const notifications = work.filter(row => row.kind === 'notify');
  const completed = executions.length > 0 && executions.every(row => row.state === 'completed');
  if (completed && evidence.every(row => row.state === 'completed')) return verdict(executions, groups);
  if (notice?.windowClosed && !work.some(row => row.state === 'open' && row.blocks.length)) return 'window_closed';
  if (notifications.some(row => row.state !== 'completed')) return 'awaiting_notification';
  if (evidence.some(row => row.state !== 'completed')) return 'pending_evidence';
  if (executions.some(row => row.state !== 'completed')) {
    const mechanical = executions.some(row => row.content.mechanical || row.content.executionRange?.state !== undefined
      && row.content.executionRange.state !== 'known');
    return mechanical ? 'pending_evidence' : 'awaiting_execution';
  }
  if (needs.length) return 'pending_evidence';
  if (instance.definition.execution && !effects.some(row => row.kind === 'constraint')) return 'no_effect';
  return 'confirmed';
}

/** One row per canonical use/root. Callers may pass notices already projected from
 * this same derivation to avoid repeating even the shared clock query. */
export function projectExecutionStates(room, derivation, { notices } = {}) {
  notices ??= projectSkillNotices(room, derivation, { isJudge: true, includeClosed: true });
  const result = {}, obligations = Object.values(derivation.obligationState ?? {});
  for (const { use, instance, identity, effects } of projectionUses(derivation)) {
    const notice = notices.find(row => row.requestId === use.id);
    const needs = needsForUse(derivation, use, instance);
    const work = obligations.filter(row => row.useId === use.id && row.instanceId === instance.instanceId && active(row)
      && row.slot.startsWith('execution:'));
    const groups = (derivation.executionGroups ?? []).filter(row => row.useId === use.id && row.instanceId === instance.instanceId);
    const god = godState(instance, effects, derivation.terminal);
    const constraints = effects.filter(row => row.kind === 'constraint');
    const immune = notice?.immune === true || constraints.length > 0 && constraints.every(row => row.immune);
    const ineffective = use.withdrawn || !!use.withdrawnAt || !!use.withdrawnWithRequestId || use.status === 'rejected'
      || instance.state === 'revoked' || inactive(instance, effects, derivation.terminal) || notice?.ineffective === true && !immune;
    const awaitingTarget = !ineffective && !immune && needs.some(row => targetKinds.has(row.query.kind));
    const awaitingArmor = !ineffective && needs.some(row => row.query.kind === 'goshawk.armor');
    const targetIds = notice?.targetIds ?? unique(effects.filter(row => row.kind !== 'note' && !row.immune).map(row => row.recipient));
    const executionStatus = statusFor({ use, instance, effects, needs, work, groups, notice, god, ineffective, immune, awaitingTarget, awaitingArmor });
    const acknowledgements = work.filter(row => row.kind === 'acknowledge');
    const state = { ...(notice ?? {}), requestId: use.id, useId: use.id, instanceId: instance.instanceId,
      ownerId: instance.owner, origin: instance.origin, subjectId: instance.subject, animalKey: instance.animalKey,
      effectiveRoleId: legacyIdFor(instance.animalKey), targetIds, executionStatus,
      executionConfirmed: executionStatus === 'confirmed' || executionStatus === 'no_effect' || executionStatus === 'not_applicable',
      awaitingBinding: god.awaitingBinding === true,
      effectStartRound: notice?.effectStartRound ?? notice?.effectiveFromRound ?? instance.grantWindow.from,
      effectStatus: ineffective ? 'ineffective'
        : god.awaitingBinding ? 'awaiting_binding' : 'active',
      ineffectiveReason: ineffective ? god.ineffectiveReason || '本次声明不在能力有效窗口内' : '',
      immune, ineffective, awaitingTarget, awaitingArmor, windowClosed: notice?.windowClosed === true,
      awaitingAcknowledgement: acknowledgements.some(row => row.state !== 'completed'),
      evidenceRequired: work.some(row => row.kind === 'evidence'),
      requiredEvidenceFromIds: unique(work.filter(row => row.kind === 'evidence').flatMap(row => row.audience)),
      ...(notice?.receiptWindow ? { receiptWindow: notice.receiptWindow } : {}) };
    if (instance.animalKey === 'lion') Object.assign(state, { lionSelection: 'last_survivor_at_recruit_start',
      lionTargetState: ineffective ? 'not_applicable' : needs.some(row => row.query.kind === 'lion.board' && row.state === 'conflict')
        ? 'conflict' : constraints.length ? 'bound' : 'awaiting_board',
      ...(constraints.length ? { lionTargetId: constraints[0].originalRecipient ?? constraints[0].recipient } : {}) });
    if (instance.animalKey === 'fox') state.foxWindow = { closed: state.windowClosed,
      state: state.windowClosed ? 'closed' : awaitingTarget ? 'awaiting_target' : 'active',
      effectRound: notice?.effectRound ?? use.payload.effectiveRound ?? use.payload.gameRound + 1,
      targetIds: state.windowClosed ? [] : targetIds };
    if (identity.relationState) {
      state.executionStatus = identity.relationState === 'conflict' ? 'conflict' : 'pending_evidence';
      state.executionConfirmed = false;
    }
    result[use.id] = state;
  }
  return immutable(result);
}
