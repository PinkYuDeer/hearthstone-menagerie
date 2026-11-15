import { obligationEvidenceRevision } from '#server/engine/rules/shared/receipt-records.mjs';
import { declarationReceipt } from '#server/engine/rules/shared/receipt-records.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
/** A screenshot proves only the current instruction to which its upload was
 * authenticated and bound. Historical unbound imports live outside runtime. */
import { sameScope, roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
/** @param {import('../../room/records/room-record-types.js').DraftRoom} room
 * @param {import('../../room/records/receipt-record-types.js').RAMProjectedObligations} recorded
 * @param {{key:string,digest:string,generation:number,replyId:string}} input
 * @returns {Extract<import('../../room/records/receipt-record-types.js').ObligationReceipt,{kind:'evidence'}>} */
export function obligationEvidenceReceipt(room, recorded, { key, digest, generation, replyId }) {
  const obligation = recorded?.[key];
  if (!obligation || obligation.kind !== 'evidence' || !['open', 'completed'].includes(obligation.state)
      || obligation.digest !== digest || obligation.generation !== generation) throw new RangeError('Evidence instruction is stale');
  const declaration = declarationUses(room).find(row => row.id === obligation.useId
    && declarationReview(room, row)?.status === 'approved' && !declarationIsWithdrawn(row));
  const review = obligation.useId == null ? null : declarationReview(room, obligation.useId);
  const references = !declaration && review?.abilityRef ? abilityReferenceInputs(room, deriveGrants(room)) : null;
  const anchor = references && !references.diagnostics.some(row => row.useId === obligation.useId)
    && references.rows.find(row => row.useId === obligation.useId && row.instanceId === obligation.instanceId);
  const carrier = (declaration || anchor) && review?.status === 'approved'
    ? declarationReceipt(room, obligation.useId) : null;
  const reply = carrier?.replies?.find(row => row.id === replyId), revision = review?.evidenceRevision ?? 0;
  const bound = reply?.obligationBindings?.some(binding => binding.key === key && binding.digest === digest
    && binding.generation === generation && binding.useId === obligation.useId && binding.instanceId === obligation.instanceId
    && sameScope(binding.scope, roomScope(room)) && same(binding.audience, obligation.audience));
  if (!bound) throw new TypeError('Screenshot belongs to a different instruction');
  const judge = reply?.role === 'judge' && (room.judges ?? []).some(row => row.id === reply.actorId);
  const player = reply?.role === 'player' && (room.players ?? []).some(row => row.id === reply.playerId);
  if (!reply || !judge && !player || revision !== obligationEvidenceRevision(obligation.content) || reply.evidenceRevision !== revision
      || typeof reply.createdAt !== 'string' || !reply.createdAt || !reply.attachments?.length
      || !obligation.audience.every(playerId => player && reply.playerId === playerId
        || judge && reply.evidenceForIds?.some(id => id === playerId))) throw new TypeError('Screenshot does not prove this instruction');
  const attachmentRefs = reply.attachments.map(attachment => typeof attachment === 'string' ? attachment : attachment?.id ?? attachment?.url);
  if (!attachmentRefs.every(value => typeof value === 'string' && value.length > 0)) throw new TypeError('Screenshot reference is missing');
  const actorId = judge ? reply.actorId : reply.playerId;
  if (typeof actorId !== 'string' || !actorId) throw new TypeError('Screenshot does not prove this instruction');
  return { id: `evidence:${reply.id}`, key, digest, generation, kind: 'evidence', at: reply.createdAt,
    useId: obligation.useId, instanceId: obligation.instanceId, scope: roomScope(room), audience: [...obligation.audience],
    actorId, actorRole: judge ? 'judge' : 'player',
    evidence: { replyId: reply.id, evidenceRevision: revision, attachmentRefs } };
}
