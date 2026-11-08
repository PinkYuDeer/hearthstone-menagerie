/** A screenshot proves only the current instruction to which its upload was
 * authenticated and bound. Historical unbound imports live outside runtime. */
import { sameScope, roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export function obligationEvidenceReceipt(room, recorded, { key, digest, generation, replyId }) {
  const obligation = recorded?.[key];
  if (!obligation || obligation.kind !== 'evidence' || !['open', 'completed'].includes(obligation.state)
      || obligation.digest !== digest || obligation.generation !== generation) throw new RangeError('Evidence instruction is stale');
  const request = room.current?.skills?.find(row => row.id === obligation.useId && row.status === 'approved'
    && !row.withdrawn && !row.withdrawnAt && !row.withdrawnWithRequestId);
  const reply = request?.replies?.find(row => row.id === replyId), revision = request?.evidenceRevision ?? 0;
  const bound = reply?.obligationBindings?.some(binding => binding.key === key && binding.digest === digest
    && binding.generation === generation && binding.useId === obligation.useId && binding.instanceId === obligation.instanceId
    && sameScope(binding.scope, roomScope(room)) && same(binding.audience, obligation.audience));
  if (!bound) throw new TypeError('Screenshot belongs to a different instruction');
  const judge = reply?.role === 'judge' && (room.judges ?? []).some(row => row.id === reply.actorId);
  const player = reply?.role === 'player' && (room.players ?? []).some(row => row.id === reply.playerId);
  if (!reply || !judge && !player || revision !== obligation.content.evidenceRevision || reply.evidenceRevision !== revision
      || typeof reply.createdAt !== 'string' || !reply.createdAt || !reply.attachments?.length
      || !obligation.audience.every(playerId => player && reply.playerId === playerId
        || judge && reply.evidenceForIds?.includes(playerId))) throw new TypeError('Screenshot does not prove this instruction');
  const attachmentRefs = reply.attachments.map(attachment => typeof attachment === 'string' ? attachment : attachment?.id ?? attachment?.url);
  if (!attachmentRefs.every(value => typeof value === 'string' && value.length > 0)) throw new TypeError('Screenshot reference is missing');
  return { id: `evidence:${reply.id}`, key, digest, generation, kind: 'evidence', at: reply.createdAt,
    useId: obligation.useId, instanceId: obligation.instanceId, scope: roomScope(room), audience: [...obligation.audience],
    actorId: judge ? reply.actorId : reply.playerId, actorRole: judge ? 'judge' : 'player',
    evidence: { replyId: reply.id, evidenceRevision: revision, attachmentRefs } };
}
