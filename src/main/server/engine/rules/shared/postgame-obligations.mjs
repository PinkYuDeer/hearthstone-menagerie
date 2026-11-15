/** Postgame work declares its policy here; authenticated records prove completion.
 * Source: checklist 4.3 / G15–G16, confirmed 2026-11-05. */
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';

export function animalObligation(activation, { kind = 'postgameCheck', slot, content,
  audience = [activation.instance.owner], blocks = ['postgame->settlement', 'settlement->committed'],
  resolved = false, resolution = null }) {
  return defineObligation({ useId: activation.use?.id ?? activation.source?.legacyRequestId ?? null,
    instanceId: activation.instance.instanceId, kind, slot, audience, blocks,
    visibility: ['judge', activation.instance.owner], receiptRole: null,
    content: { animalKey: activation.instance.animalKey, subjectId: activation.instance.subject, ...content },
    resolved, resolution });
}

/** What a combat review attests, read from the obligation's own projected content: the range
 * of real kills and whether one triggered. A pufferfish blast ends the range at the projected
 * terminal and projected deaths; later real events do not count (user decision 2026-11-10). */
export function reviewScope(content) {
  // The range closes only at a known endpoint (terminal or a death); an open window is not finite.
  const ends = [content.terminal, content.death, content.subjectDeath].filter(Number.isSafeInteger);
  const until = Number.isSafeInteger(content.window?.until) ? [content.window.until] : [];
  return { fromRound: content.window?.from ?? null, throughRound: ends.length ? Math.min(...until, ...ends) : null,
    noTrigger: !(content.review?.triggerEvents?.length > 0) };
}
/** A recorded review settles the obligation only for the scope it currently asks about. */
export function matchesReviewScope(review, content) {
  const scope = reviewScope(content);
  return review.fromRound === scope.fromRound && review.throughRound === scope.throughRound && review.noTrigger === scope.noTrigger;
}

export function combatReviewObligation(activation, ctx, content) {
  const useId = activation.use?.id ?? activation.source?.legacyRequestId ?? null;
  const reviews = ctx.qualifiedCoverageReviews.filter(row => row.kind === 'postgameReview' && row.current === true
    && row.instanceId === activation.instance.instanceId && (row.useId == null || row.useId === useId)
    && matchesReviewScope(row, content));
  const approved = reviews.length === 1 && reviews[0].status === 'approved' ? reviews[0] : null;
  return animalObligation(activation, { slot: 'combat', content, resolved: !!approved, resolution: approved });
}
