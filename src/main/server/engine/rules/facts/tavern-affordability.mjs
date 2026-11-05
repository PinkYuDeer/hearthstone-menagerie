import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { human } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const affordabilityKeys = recordKeys('formalUpgradeAssessments');

function tavernAffordability(room, key) {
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

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '招募资源与升本能力', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { canUpgrade: field('boolean', '是否具备升本资源'), exceptionAccepted: field('boolean', '裁判是否确认不能升本'),
      shortfall: field('integer', '资源缺口', { min: 0, max: 1_000_000, nullable: true }) },
    check: (_room, _key, value) => !value.canUpgrade || !value.exceptionAccepted }),
  ...{"kind":"tavern.affordability","scope":"turnPlayer","shape":{"canUpgrade":"boolean","exceptionAccepted":"boolean","shortfall":"integer|null"},"boundary":"recruitStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"upgrade-affordability","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["affordability","selections"]}},"merge":"humanOverAuto"},
  read: tavernAffordability, keys: affordabilityKeys, sourceModule: import.meta.url,
});
