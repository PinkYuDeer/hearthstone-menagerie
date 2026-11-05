/** Temporary collaboration DTO for stage 4; removed with its consumers in 5.6. */
const unique = values => [...new Set(values)];
const latest = values => values.filter(Boolean).sort().at(-1) ?? null;

export function projectCollaboration(recorded, useId, { at, prompt = '' } = {}) {
  const rows = Object.values(recorded).filter(row => row.useId === useId && ['open', 'completed'].includes(row.state)
    && row.slot.startsWith('execution:'));
  const executions = rows.filter(row => row.kind === 'confirmExecution');
  if (!executions.length) return null;
  const acknowledgements = rows.filter(row => row.kind === 'acknowledge'), evidence = rows.filter(row => row.kind === 'evidence');
  const playerIds = unique(executions.flatMap(row => row.audience)).sort();
  const acknowledgedPlayerIds = playerIds.filter(id => acknowledgements.filter(row => row.audience.includes(id))
    .every(row => row.state === 'completed' || row.receipts.some(receipt => receipt.actorId === id)));
  const completedPlayerIds = playerIds.filter(id => [...executions, ...evidence].filter(row => row.audience.includes(id))
    .every(row => row.state === 'completed'));
  const completed = completedPlayerIds.length === playerIds.length;
  const receiptTime = row => latest([...row.receipts.map(receipt => receipt.at), row.resolution?.at]);
  const completedAt = completed ? latest(executions.map(receiptTime)) ?? at : null;
  if (completed && !completedAt) throw new TypeError('A completed projection needs its observed transaction time');
  const mode = executions[0].content.mode === 'acknowledgement' ? 'acknowledgement' : 'two_step';
  return { playerIds, evidencePlayerIds: unique(evidence.flatMap(row => row.audience)).sort(),
    acknowledgedPlayerIds, completedPlayerIds, completedAt, mode, prompt,
    autoCompleteOnAcknowledgement: executions.every(row => ['notification', 'acknowledgement'].includes(row.content.mode)
      && !row.content.mechanical && !row.content.requireEvidence), requireEvidence: evidence.length > 0,
    notifiedAt: latest(rows.filter(row => row.kind === 'notify').map(receiptTime)),
    acknowledgements: acknowledgedPlayerIds.map(playerId => ({ playerId, acknowledgedAt:
      latest(acknowledgements.filter(row => row.audience.includes(playerId)).map(receiptTime)) })),
    completions: completedPlayerIds.map(playerId => ({ playerId, completedAt:
      latest(executions.filter(row => row.audience.includes(playerId)).map(receiptTime)) ?? at })) };
}
