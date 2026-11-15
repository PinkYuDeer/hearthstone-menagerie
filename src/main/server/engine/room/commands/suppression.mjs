/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Audit patch for an explicitly requested, already authorized cancellation.
 * This helper is not an executor hook: a derivation must never call it to write
 * its own interruption conclusions and trigger a second derivation. */
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

/** @type {(message: string) => never} */
const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
const identity = row => canonicalText({ useId: row.useId, instanceId: row.instanceId ?? null,
  sourceUseId: row.sourceUseId, sourceInstanceId: row.sourceInstanceId,
  targetId: row.targetId, gameRound: row.gameRound, scope: row.scope, consumesCharge: true });

/** @param {{ reviews: import('../records/decision-record-types.js').DeclarationReview[], cancellations: any[], at: string, id: () => string, actor: any }} input */
export function interruptionPatch({ reviews, cancellations, at, id, actor }) {
  const changed = structuredClone(reviews), seen = new Set();
  for (const cancellation of cancellations) {
    if (typeof cancellation.useId !== 'string' || typeof cancellation.sourceUseId !== 'string'
        || typeof cancellation.sourceInstanceId !== 'string' || cancellation.targetId == null
        || !Number.isSafeInteger(cancellation.gameRound) || cancellation.gameRound < 1 || cancellation.gameRound > 100
        || !cancellation.scope || cancellation.consumesCharge !== true) fail('取消输入缺少明确的技能与抑制回合');
    if (seen.has(cancellation.useId)) fail('同一取消输入不能重复指定技能');
    seen.add(cancellation.useId);
    const skill = changed.find(row => row.id === cancellation.useId);
    if (!skill) fail('要取消的声明不存在');
    if (skill.interruption) {
      if (identity(skill.interruption) !== identity(cancellation)) fail('声明已由其他取消输入处理');
      continue;
    }
    skill.interruption = { useId: cancellation.useId, instanceId: cancellation.instanceId ?? null,
      sourceUseId: cancellation.sourceUseId, sourceInstanceId: cancellation.sourceInstanceId,
      targetId: cancellation.targetId, gameRound: cancellation.gameRound,
      scope: structuredClone(cancellation.scope), consumesCharge: true,
      audit: { id: id(), at, actor: { id: actor.id, role: actor.role } } };
  }
  return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.declarationReviews': changed }
);
}

/** @param {DraftRoom} room */
function cancellationsFor(room, payload, ctx) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', 'useIds'].includes(key))
    || !Array.isArray(payload.useIds) || !payload.useIds.length || payload.useIds.length > 100
    || payload.useIds.some(value => typeof value !== 'string' || !value)
    || new Set(payload.useIds).size !== payload.useIds.length) fail('请明确指定不重复的已发生中断声明');
  const projected = room.current.ruleProjection?.suppression;
  if (!projected || canonicalText(projected.scope) !== canonicalText(ctx.scope)) fail('中断投影已失效，请刷新');
  return payload.useIds.map(useId => {
    const rows = projected.interruptions.filter(row => row.useId === useId
      && canonicalText(row.scope) === canonicalText(ctx.scope));
    if (rows.length !== 1) fail('声明不在当前可确认中断清单中');
    return rows[0];
  });
}

// A judge records the real cancellation explicitly. It is never a write-back of
// freshly derived output, and withdrawing its source later cannot refund it.
export const SUPPRESSION_COMMANDS = [{
  type: 'confirm_ability_interruptions', authority: ['judge'], phases: ['playing', 'postgame', 'settlement'],
  recordPaths: ['current.records.decisions.declarationReviews'],
/** @param {DraftRoom} room */
  validate(room, payload, ctx) { cancellationsFor(room, payload, ctx); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) {
    return { patch: interruptionPatch({ reviews: room.current.records.decisions.declarationReviews ?? [],
       cancellations: cancellationsFor(room, payload, ctx),
      at: ctx.at, id: ctx.id, actor: ctx.actor }) };
  },
}];
