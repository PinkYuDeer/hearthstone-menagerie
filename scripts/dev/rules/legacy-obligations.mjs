/** Explicit detached legacy receipt decoder for migration-copy tools only.
 * Never imported by the runtime engine or restore; no data is migrated here. */
import { reconcileObligations, recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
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

/** Unbound screenshots are admitted exactly once, by the migration adapter. */
function legacyObligationEvidenceReceipt(room, recorded, reference) {
  if (room.current?.obligationsMigration?.legacyCollaboration === true) throw new RangeError('Legacy evidence migration is complete');
  return evidenceReceipt(room, recorded, reference, true);
}


const setKey = values => JSON.stringify([...new Set(values)].sort());
function currentInstruction(request, rows) {
  const collaboration = request.collaboration;
  if (!collaboration || !['approved'].includes(request.status) || request.withdrawn || request.withdrawnAt
    || request.withdrawnWithRequestId || collaboration.suspendedAt || collaboration.waivedReason) return false;
  const executions = rows.filter(row => row.kind === 'confirmExecution');
  if (!executions.length || setKey(collaboration.playerIds ?? []) !== setKey(executions.flatMap(row => row.audience))) return false;
  if (executions.some(row => row.content.evidenceRevision !== (request.evidenceRevision ?? 0))) return false;
  const rounds = executions.flatMap(row => row.content.instructions.map(instruction => instruction.gameRound));
  const timed = request.payload?.effectiveRound ?? (request.payload?.gameRound == null ? null : request.payload.gameRound + 1);
  if (timed != null && (new Set(rounds).size !== 1 || rounds[0] !== timed)) return false;
  const layers = executions.flatMap(row => row.content.instructions.at(-1)?.layers ?? []);
  // The old aggregate signature cannot bind each player's changed instruction
  // in a multi-target reflection. Keep its audit, require current receipts.
  if (executions.length > 1 && layers.length) return false;
  let signature = null;
  if (request.runtimeEffectSignature != null) {
    try { signature = JSON.parse(request.runtimeEffectSignature); } catch { return false; }
    if (!layers.length && signature.reflectionRequestIds?.length) return false;
  }
  if (layers.length) {
    if (!signature || signature.immune || signature.ineffective || setKey(signature.targetIds ?? []) !== setKey(executions.flatMap(row => row.audience))
      || setKey(signature.reflectionRequestIds ?? []) !== setKey(layers.map(layer => layer.source.useId ?? layer.source.legacyRequestId))) return false;
  }
  return true;
}

export function migrateLegacyObligations(room, wanted) {
  let obligations = reconcileObligations(wanted, room.current?.obligations ?? {});
  const previous = room.current?.obligationsMigration;
  if (previous?.legacyCollaboration === true) return { obligations, migration: structuredClone(previous) };
  const importedUseIds = [], skippedUseIds = [];
  for (const request of room.current?.skills ?? []) {
    if (!request.collaboration) continue;
    const rows = wanted.filter(row => row.useId === request.id && row.slot.startsWith('execution:'));
    if (!currentInstruction(request, rows)) { skippedUseIds.push(request.id); continue; }
    const collaboration = request.collaboration;
    for (const row of rows) {
      const current = obligations[row.key];
      const add = (id, at, actorId, actorRole, extra = {}) => {
        if (!at) return;
        obligations = recordObligationReceipt(obligations, { id: `legacy:${id}`, at, actorId, actorRole,
          key: row.key, digest: row.digest, generation: current.generation, kind: row.kind, ...extra });
      };
      if (row.kind === 'notify') add(`notify:${request.id}`, collaboration.notifiedAt, 'legacy-delivery', 'system');
      if (row.kind === 'acknowledge') for (const receipt of collaboration.acknowledgements ?? [])
        if (row.audience.includes(receipt.playerId) && (!receipt.automatic || receipt.reason === 'own_declaration'))
          add(`ack:${receipt.playerId}`, receipt.acknowledgedAt, receipt.playerId, 'player', { legacyReason: receipt.reason ?? null });
      if (row.kind === 'confirmExecution') {
        const receipts = (collaboration.completions ?? []).filter(receipt => row.audience.includes(receipt.playerId)
          && receipt.completedAt && receipt.completedBy?.role === 'judge' && !receipt.automatic
          && !['notification_acknowledged', 'own_declaration', 'judge_notification_confirmation'].includes(receipt.reason));
        if (row.audience.every(id => receipts.some(receipt => receipt.playerId === id)))
          add(`execution:${request.id}`, receipts.map(receipt => receipt.completedAt).sort().at(-1), 'legacy-judge', 'judge');
      }
      if (row.kind === 'evidence') for (const reply of request.replies ?? []) {
        try {
          const receipt = legacyObligationEvidenceReceipt(room, obligations, { key: row.key, digest: row.digest,
            generation: current.generation, replyId: reply.id });
          obligations = recordObligationReceipt(obligations, receipt);
        } catch (error) { if (!(error instanceof TypeError || error instanceof RangeError)) throw error; }
      }
    }
    importedUseIds.push(request.id);
  }
  return { obligations, migration: { legacyCollaboration: true, importedUseIds, skippedUseIds } };
}
