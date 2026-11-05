import { mergeRows, selected, integer, recordKeys, human } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const upgradeKeys = recordKeys('formalExecutionEvidence', row =>
  ['upgrade_tavern', 'do_not_upgrade_tavern'].includes(row.requirement));
export const affordabilityKeys = recordKeys('formalUpgradeAssessments');
export function tavernUpgrade(room, key) {
  const rows = (room.current?.formalExecutionEvidence ?? []).filter(row => selected(row, key)
    && ['upgrade_tavern', 'do_not_upgrade_tavern'].includes(row.requirement))
    .map(row => ({ ...row, status: row.verdict === 'conflict' ? 'conflict' : row.verdict === 'withdrawn' ? 'withdrawn' : 'approved' }));
  return mergeRows(rows, row => {
    const d = row.details;
    if (typeof d?.upgraded !== 'boolean' || !d.upgraded && d.windowClosed !== true) return null;
    return { playerId: row.playerId, gameRound: row.gameRound, upgraded: d.upgraded, fromTier: d.fromTier ?? null,
      toTier: d.toTier ?? null, closed: d.windowClosed === true, cannotUpgrade: d.cannotUpgrade === true };
  }, 'formalExecutionEvidence');
}
export function tavernAffordability(room, key) {
  const exceptions = (room.current?.skills ?? []).filter(request => request.status === 'approved'
    && !request.withdrawn && !request.withdrawnAt && !request.withdrawnWithRequestId).flatMap(request => {
    const revision = request.evidenceRevision ?? 0;
    return (request.judgeUpdates ?? []).filter(update => update.kind === 'rabbit_unable_to_upgrade'
      && request.collaboration?.verifiedCannotUpgradePlayerIds?.includes(update.playerId)
      && (update.evidenceRevision ?? 0) === revision
      && (request.replies ?? []).some(reply => (reply.evidenceRevision ?? 0) === revision && reply.attachments?.length
        && (reply.playerId === update.playerId || reply.evidenceForIds?.includes(update.playerId))))
      .map(update => ({ requestId: request.id, playerId: update.playerId,
        gameRound: update.gameRound ?? request.payload?.effectiveRound,
        source: 'judge', status: 'approved', canUpgrade: false, exceptionAccepted: true, confirmedException: true }));
  });
  const rows = [...(room.current?.formalUpgradeAssessments ?? []), ...exceptions].filter(row => selected(row, key));
  const manual = rows.filter(human), candidates = manual.length ? manual : rows;
  const valueOf = row => {
    if (row.confirmedException) return { playerId: row.playerId, gameRound: row.gameRound,
      canUpgrade: false, exceptionAccepted: true, shortfall: null };
    if (typeof row.canUpgrade !== 'boolean' || row.suspended || row.invalidatedAt) return null;
    const maximum = row.atMaximumTier === true || integer(row.maximumTavernTier, 1, 7) && row.tavernTier >= row.maximumTavernTier;
    const counts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
    if (!maximum && (!integer(row.upgradeCost, 0, 1000) || !integer(row.availableCoins, 0, 1000)
      || counts.some(field => !integer(row[field], 0, 1000)))) return null;
    return { ...Object.fromEntries(['playerId', 'gameRound', 'canUpgrade', 'trigger', 'upgradeCost', 'availableCoins', ...counts,
      'shortfall', 'tavernTier', 'maximumTavernTier', 'atMaximumTier', 'acceptedCannotUpgrade'].map(field => [field, row[field] ?? null])),
    exceptionAccepted: row.canUpgrade === false && row.acceptedCannotUpgrade !== false };
  };
  const assessments = candidates.filter(row => !row.confirmedException);
  const detail = mergeRows(assessments, valueOf, 'formalUpgradeAssessments');
  if (!candidates.some(row => row.confirmedException) || detail.state === 'conflict') return detail;
  // A screenshot establishes the same exception, without repeating the budget
  // fields. Compare the ruling, retaining the complete assessment when present.
  const result = mergeRows(candidates, row => {
    const value = valueOf(row);
    return value && { playerId: value.playerId, gameRound: value.gameRound,
      canUpgrade: value.canUpgrade, exceptionAccepted: value.exceptionAccepted };
  }, 'formalUpgradeAssessments');
  return result.state === 'known' ? { ...result, value: detail.state === 'known'
    ? detail.value : { ...result.value, shortfall: null } } : result;
}
