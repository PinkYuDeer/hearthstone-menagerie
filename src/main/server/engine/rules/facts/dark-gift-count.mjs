import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const singleRound = row => integer(row.details?.effectFromRound)
  && row.details.effectFromRound === row.details.observedThroughRound;
const darkGiftKeys = room => (room.current?.formalExecutionEvidence ?? [])
  .filter(row => row.requirement === 'maximum_two_dark_gifts' && singleRound(row))
  .map(row => ({ playerId: row.playerId, gameRound: row.details.effectFromRound }));

function executionRows(room, key, requirements) {
  return (room.current?.formalExecutionEvidence ?? []).filter(row => selected({ ...row,
    gameRound: singleRound(row) ? row.details.effectFromRound : null }, key) && requirements.includes(row.requirement))
    .map(row => ({ ...row, status: row.verdict === 'conflict' || row.ingestHawk && row.ingestHawk.state !== 'active'
      ? 'conflict' : row.verdict === 'withdrawn' ? 'withdrawn' : 'approved' }));
}

function darkGiftCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_two_dark_gifts']), row => {
    const d = row.details;
    // Historical totals spanning several rounds cannot establish any one round's count.
    return integer(d?.used, 0, 1_000_000) && d.windowClosed === true
      && integer(d.effectFromRound) && d.effectFromRound === d.observedThroughRound
      ? { playerId: row.playerId, gameRound: d.effectFromRound, used: d.used,
        fromRound: d.effectFromRound, throughRound: d.effectFromRound, closed: true } : null;
  }, 'formalExecutionEvidence');
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '本回合黑暗之赐使用次数', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { used: countField('本回合使用次数') },
    project: (value, key) => ({ ...value, ...key, fromRound: key.gameRound, throughRound: key.gameRound, closed: true }) }),
  ...{"kind":"darkGift.count","scope":"turnPlayer","shape":{"used":"integer","closed":"boolean","fromRound":"integer","throughRound":"integer"},"boundary":"combatResult","coverage":"selections","visibility":"owner_private","sources":{"manual":{"formKey":"dark-gifts","authority":"judge"},"ingest":{"sections":["selections"]}},"merge":"humanOverAuto"},
  read: darkGiftCount, keys: darkGiftKeys, sourceModule: import.meta.url,
});
