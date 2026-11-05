/** Postgame work declares its policy here; authenticated records prove completion.
 * Source: checklist 4.3 / G15–G16, confirmed 2026-11-05. */
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';

export function animalObligation(activation, { kind = 'postgameCheck', slot, content,
  audience = [activation.instance.owner], blocks = ['postgame->settlement', 'settlement->committed'],
  resolved = false, resolution = null }) {
  return defineObligation({ useId: activation.use?.useId ?? activation.source?.legacyRequestId ?? null,
    instanceId: activation.instance.instanceId, kind, slot, audience, blocks,
    visibility: ['judge', activation.instance.owner], receiptRole: null,
    content: { animalKey: activation.instance.animalKey, subjectId: activation.instance.subject, ...content },
    resolved, resolution });
}

export function combatReviewObligation(activation, ctx, content) {
  const reviews = ctx.decisions.filter(row => row.kind === 'postgameReview' && row.current === true);
  const approved = reviews.length === 1 && reviews[0].status === 'approved' ? reviews[0] : null;
  return animalObligation(activation, { slot: 'combat', content, resolved: !!approved, resolution: approved });
}
