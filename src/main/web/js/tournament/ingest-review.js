/** Current physical-source reviews have explicit keep/adopt/withdraw semantics. */
export function ingestReviewAction(form, data) {
  const kinds = ['combat', 'battle', 'rule', 'settlement', 'board', 'combat_evidence'];
  const { kind, review, digest } = form?.dataset ?? {};
  if (!kinds.includes(kind) || !review || !/^[a-f0-9]{64}$/.test(digest ?? '')) return null;
  const structured = form.dataset.canonical === 'true' || ['rule', 'settlement', 'board', 'combat_evidence'].includes(kind);
  const approved = data.get('approved'), note = String(data.get('note') ?? '').trim();
  if (!['true', 'false', ...(structured ? ['use_current'] : [])].includes(approved)) return null;
  const decision = structured ? { decision: approved === 'use_current' ? 'use_current' : approved === 'true' ? 'keep' : 'withdraw' }
    : { approved: approved === 'true' };
  const evidence = ['board', 'combat_evidence'].includes(kind) ? { evidenceDigest: digest } : { digest };
  return { type: kind === 'board' ? 'review_ingest_lion' : `review_ingest_${kind}`, reviewId: review, ...evidence, ...decision, note };
}
