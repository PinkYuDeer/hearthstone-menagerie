import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const upgradeKeys = recordKeys('formalExecutionEvidence', row =>
  ['upgrade_tavern', 'do_not_upgrade_tavern'].includes(row.requirement));

function tavernUpgrade(room, key) {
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

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '战斗开始酒馆升级', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { upgraded: field('boolean', '是否发生升级'), fromTier: field('integer', '上回合等级', { min: 1, max: 7, nullable: true }),
      toTier: field('integer', '当前等级', { min: 1, max: 7, nullable: true }),
      explicitEvent: field('boolean', '是否有明确升级事件') },
    check: (_room, _key, value) => value.explicitEvent && value.upgraded
      || value.fromTier != null && value.toTier != null && value.upgraded === (value.toTier > value.fromTier),
    project: (value, key) => ({ ...key, ...value, closed: true, cannotUpgrade: false }) }),
  ...{"kind":"tavern.upgrade","scope":"turnPlayer","shape":{"upgraded":"boolean","fromTier":"integer|null","toTier":"integer|null"},"boundary":"combatStart","coverage":"activities","visibility":"judge","sources":{"manual":{"formKey":"upgrade","authority":"judge"},"ingest":{"claimKinds":["player.tavern_tier"],"sections":["players","activities"]}},"merge":"humanOverAuto"},
  read: tavernUpgrade, keys: upgradeKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('activities'),
});
