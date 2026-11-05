/** Qualified current target records; binding ownership stays outside animal rules. */
import { currentLionBinding } from '#server/engine/lion-rule.mjs';

export function constraintTargetInputs(room, use, identity) {
  if (identity.animalKey === 'lion') {
    const binding = currentLionBinding(room, use);
    return [{ ...identity, kind: 'lionTarget', state: binding ? 'known'
      : use.lionTargetState === 'conflict' || use.lionTargetState === 'suspended' ? 'conflict' : 'unknown',
    source: 'target_binding', reason: binding ? null : 'lion_binding_missing',
    gameRound: binding?.gameRound ?? use.payload?.effectiveRound ?? Number(use.payload?.gameRound) + 1,
    targetId: binding?.targetId ?? null }];
  }
  if (identity.animalKey !== 'fox') return [];
  const base = { ...identity, kind: 'foxTarget', source: 'target_binding',
    closed: !!use.foxWindow?.closedAt, gameRound: use.payload?.effectiveRound };
  if (use.ingestFoxSuspended || use.formalTargetConflicts?.some(record => !record.reviewedAt))
    return [{ ...base, state: 'conflict', reason: 'opponent_binding_disputed', targetId: null }];
  const update = use.judgeUpdates?.findLast(update => update.kind === 'formal_fox_opponent_binding'
    && update.gameRound === base.gameRound && update.targetId === use.payload?.targetId);
  if (use.payload?.targetId != null && (update || use.ingestFoxManualTarget))
    return [{ ...base, state: 'known', targetId: use.payload.targetId }];
  return [];
}
