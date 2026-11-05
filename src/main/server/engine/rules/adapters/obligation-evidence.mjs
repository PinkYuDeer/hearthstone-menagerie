/** Bind a persisted screenshot reply to the instruction it actually proves.
 * Called after upload authorization; no attachment paths enter public output. */
function evidenceReceipt(room, recorded, { key, digest, generation, replyId }, legacy) {
  const obligation = recorded?.[key];
  if (!obligation || obligation.kind !== 'evidence' || !['open', 'completed'].includes(obligation.state)
    || obligation.digest !== digest || obligation.generation !== generation) throw new RangeError('Evidence instruction is stale');
  const request = room.current?.skills?.find(row => row.id === obligation.useId && row.status === 'approved'
    && !row.withdrawn && !row.withdrawnAt && !row.withdrawnWithRequestId);
  const reply = request?.replies?.find(row => row.id === replyId);
  const revision = request?.evidenceRevision ?? 0;
  const bound = reply?.obligationBindings?.some(binding => binding.key === key && binding.digest === digest && binding.generation === generation);
  if (!bound && !legacy) throw new TypeError('Screenshot belongs to a different instruction');
  if (!reply || revision !== obligation.content.evidenceRevision || (reply.evidenceRevision ?? 0) !== revision
    || !reply.createdAt || !reply.attachments?.length || !obligation.audience.every(playerId => reply.playerId === playerId
      || reply.role === 'judge' && reply.evidenceForIds?.includes(playerId))) throw new TypeError('Screenshot does not prove this instruction');
  const attachmentRefs = reply.attachments.map(attachment => typeof attachment === 'string' ? attachment : attachment?.id ?? attachment?.url);
  if (!attachmentRefs.every(value => typeof value === 'string' && value.length > 0)) throw new TypeError('Screenshot reference is missing');
  return { id: `evidence:${reply.id}`, key, digest, generation, kind: 'evidence', at: reply.createdAt,
    actorId: reply.playerId ?? 'judge', actorRole: reply.role === 'judge' ? 'judge' : 'player',
    evidence: { replyId: reply.id, evidenceRevision: revision, attachmentRefs } };
}

export const obligationEvidenceReceipt = (room, recorded, reference) => evidenceReceipt(room, recorded, reference, false);

/** Unbound screenshots are admitted exactly once, by the migration adapter. */
export function legacyObligationEvidenceReceipt(room, recorded, reference) {
  if (room.current?.obligationsMigration?.legacyCollaboration === true) throw new RangeError('Legacy evidence migration is complete');
  return evidenceReceipt(room, recorded, reference, true);
}
