/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { minionPlay, minionKeys } from '#server/engine/rules/adapters/fact-readers/boards.mjs';

export default defineFact({
  manual: manualInput({ title: '开战阵容是否有随从', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { count: field('integer', '实际随从数', { min: 0, max: 7 }), cannotPlay: field('boolean', '是否客观无法上场') },
    project: (value, key) => ({ ...value, ...key, present: value.count > 0, closed: true }) }),
  ...{"kind":"minion.play","scope":"turnPlayer","shape":{"present":"boolean","count":"integer","cannotPlay":"boolean"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"minion-board","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["combatOpenings"]}},"merge":"humanOverAuto"},
  read: minionPlay, keys: minionKeys, sourceModule: import.meta.url,
});
