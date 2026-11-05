import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const minionKeys = recordKeys('formalExecutionEvidence', row =>
  ['maximum_six_minions', 'play_minion', 'do_not_play_minion'].includes(row.requirement));

function executionRows(room, key, requirements) {
  return (room.current?.formalExecutionEvidence ?? []).filter(row => selected(row, key) && requirements.includes(row.requirement))
    .map(row => ({ ...row, status: row.verdict === 'conflict' || row.ingestHawk && row.ingestHawk.state !== 'active'
      ? 'conflict' : row.verdict === 'withdrawn' ? 'withdrawn' : 'approved' }));
}

function minionCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_six_minions', 'play_minion', 'do_not_play_minion']), row => {
    const fox = row.requirement === 'maximum_six_minions', details = row.details;
    // The saved fox contract predates boardComplete and permits counts through 100.
    // Pangolin requires an explicitly complete board; neither uses recruit PLAY history.
    return details?.windowClosed === true && (fox || details.boardComplete === true)
      && integer(details.observedCount, 0, fox ? 100 : 7)
      ? { playerId: row.playerId, gameRound: row.gameRound, count: details.observedCount,
        cannotPlay: details.cannotPlay === true, closed: true } : null;
  }, 'formalExecutionEvidence');
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '完整开战阵容数量', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { count: field('integer', '实际随从数', { min: 0, max: 7 }), cannotPlay: field('boolean', '是否客观无法上场') },
    project: (value, key) => ({ ...value, ...key, closed: true }) }),
  ...{"kind":"board.minionCount","scope":"turnPlayer","shape":{"count":"integer","cannotPlay":"boolean"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"minion-board","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["combatOpenings"]}},"merge":"humanOverAuto"},
  read: minionCount, keys: minionKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('activities'),
});
