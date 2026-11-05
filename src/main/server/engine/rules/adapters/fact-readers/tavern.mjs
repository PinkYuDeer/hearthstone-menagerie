import { mergeRows, selected, integer, recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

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
  const rows = (room.current?.formalUpgradeAssessments ?? []).filter(row => selected(row, key));
  return mergeRows(rows, row => {
    if (typeof row.canUpgrade !== 'boolean' || row.suspended || row.invalidatedAt) return null;
    const maximum = row.atMaximumTier === true || integer(row.maximumTavernTier, 1, 7) && row.tavernTier >= row.maximumTavernTier;
    const counts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
    if (!maximum && (!integer(row.upgradeCost, 0, 1000) || !integer(row.availableCoins, 0, 1000)
      || counts.some(field => !integer(row[field], 0, 1000)))) return null;
    return Object.fromEntries(['playerId', 'gameRound', 'canUpgrade', 'trigger', 'upgradeCost', 'availableCoins', ...counts,
      'shortfall', 'tavernTier', 'maximumTavernTier', 'atMaximumTier', 'acceptedCannotUpgrade'].map(field => [field, row[field] ?? null]));
  }, 'formalUpgradeAssessments');
}
