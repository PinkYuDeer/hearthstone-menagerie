/** Temporary collaboration DTO for stage 4; removed with its consumers in 5.6. */
const unique = values => [...new Set(values)];
const latest = values => values.filter(Boolean).sort().at(-1) ?? null;
const scope = row => JSON.stringify([row.instanceId, row.slot]);

export function projectCollaboration(recorded, useId, { at, prompt = '', receiptWindow,
  executionConfirmations = [], roomScope, judgeIds = [] } = {}) {
  const all = Object.values(recorded).filter(row => row.useId === useId && ['open', 'completed'].includes(row.state)
    && row.slot.startsWith('execution:'));
  const deliveries = all.filter(row => row.kind === 'notify' && row.state === 'completed');
  const delivered = new Set(deliveries.map(scope));
  const rows = all.filter(row => delivered.has(scope(row)));
  const executions = rows.filter(row => row.kind === 'confirmExecution');
  // Compatibility treats collaboration as a delivered instruction. Deriving
  // required work never claims that anybody has already been notified.
  if (!executions.length) return null;
  const acknowledgements = rows.filter(row => row.kind === 'acknowledge'), evidence = rows.filter(row => row.kind === 'evidence');
  const playerIds = unique(executions.flatMap(row => row.audience)).sort();
  const acknowledgedPlayerIds = playerIds.filter(id => acknowledgements.filter(row => row.audience.includes(id))
    .every(row => row.resolution?.kind === 'ownDeclaration' || row.receipts.some(receipt => receipt.actorId === id)));
  const sameValues = (left, right) => JSON.stringify([...(left ?? [])].sort()) === JSON.stringify([...(right ?? [])].sort());
  const partial = row => executionConfirmations.filter(event => event.state === 'active' && event.kind === 'executionConfirmation'
    && event.source === 'complete_skill_collaboration' && event.key === row.key && event.digest === row.digest
    && event.generation === row.generation && event.useId === row.useId && event.instanceId === row.instanceId
    && (!row.content.executionRange || row.content.executionRange.state === 'known'
      && JSON.stringify(event.executionRange) === JSON.stringify(row.content.executionRange))
    && sameValues(event.audience, row.audience) && event.actor?.role === 'judge' && judgeIds.includes(event.actor.id)
    && roomScope && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => (event.scope?.[key] ?? null) === (roomScope[key] ?? null))
    && typeof event.at === 'string' && event.at && Array.isArray(event.playerIds) && event.playerIds.length
    && new Set(event.playerIds).size === event.playerIds.length && event.playerIds.every(id => row.audience.includes(id)));
  const completedPlayerIds = playerIds.filter(id => executions.filter(row => row.audience.includes(id))
    .every(row => row.state === 'completed' || partial(row).some(event => event.playerIds.includes(id)))
    && evidence.filter(row => row.audience.includes(id)).every(row => row.state === 'completed'));
  const completed = completedPlayerIds.length === playerIds.length;
  const receiptTime = (row, playerId) => {
    const dependency = row.resolution?.kind === 'acknowledgement' ? recorded[row.resolution.key] : null;
    const declarationDelivery = row.resolution?.kind === 'ownDeclaration'
      ? deliveries.find(delivery => delivery.instanceId === row.instanceId && delivery.slot === row.slot) : null;
    const ownReceipts = row.kind === 'acknowledge' && playerId != null
      ? row.receipts.filter(receipt => receipt.actorId === playerId) : row.receipts;
    return latest([...ownReceipts.map(receipt => receipt.at), row.resolution?.at,
      dependency ? receiptTime(dependency, playerId) : null,
      ...(declarationDelivery?.receipts ?? []).map(receipt => receipt.at)]);
  };
  // A fact proves completion without supplying the time it was first observed.
  // The command caller may pass that time; a read-only replay must leave it null.
  const completionRows = [...executions, ...evidence];
  const completedAt = completed ? latest(completionRows.map(row => receiptTime(row))) ?? at ?? null : null;
  const mode = executions[0].content.mode === 'acknowledgement' ? 'acknowledgement' : 'two_step';
  const confirmations = acknowledgements.filter(row => row.resolution?.kind === 'notificationConfirmation').map(row => row.resolution);
  const confirmation = confirmations.toSorted((left, right) => String(left.at).localeCompare(String(right.at))).at(-1);
  const deliveryId = deliveries.flatMap(row => row.receipts).map(receipt => receipt.sourceDeliveryId).filter(Boolean).at(-1);
  return { ...(deliveryId ? { deliveryId } : {}),
    ...(confirmation ? { judgeNotificationConfirmation: { confirmedAt: confirmation.at,
      confirmedBy: { role: confirmation.actor.role, id: confirmation.actor.id },
      missingPlayerIds: playerIds.filter(id => !acknowledgedPlayerIds.includes(id)) } } : {}),
    playerIds, evidencePlayerIds: evidence.length ? unique(evidence.flatMap(row => row.audience)).sort() : playerIds,
    acknowledgedPlayerIds, completedPlayerIds, completedAt, mode, prompt,
    ...(receiptWindow ? { receiptWindow } : {}),
    autoCompleteOnAcknowledgement: executions.every(row => ['notification', 'acknowledgement'].includes(row.content.mode)
      && !row.content.mechanical && !row.content.requireEvidence), requireEvidence: evidence.length > 0,
    notifiedAt: latest(deliveries.map(row => receiptTime(row))),
    acknowledgements: acknowledgedPlayerIds.map(playerId => ({ playerId, acknowledgedAt:
      // The acknowledgement time is the player's own receipt. A later command may
      // resolve the same instruction (judge confirmation, regenerated delivery);
      // those timestamps must never rewrite when the player actually acknowledged.
      latest(acknowledgements.filter(row => row.audience.includes(playerId))
        .flatMap(row => row.receipts.filter(receipt => receipt.actorId === playerId).map(receipt => receipt.at))) })),
    completions: completedPlayerIds.map(playerId => ({ playerId, completedAt:
      latest([...completionRows.filter(row => row.audience.includes(playerId)).map(row => receiptTime(row, playerId)),
         ...executions.flatMap(row => partial(row).filter(event => event.playerIds.includes(playerId)).map(event => event.at))]) ?? at ?? null })) };
}
