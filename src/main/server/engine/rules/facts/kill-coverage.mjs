/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { killCoverage, coverageKeys, coverageFor } from '#server/engine/rules/adapters/fact-readers/timing.mjs';

export default defineFact({
  manual: manualInput({ title: '基础战斗事实覆盖范围',
    key: { playerId: playerField('选手'), metric: field('enum', '事实类别', {
      options: ['kills', 'damage', 'battles', 'survival', 'courage', 'activities', 'selections'],
      optionLabels: { kills: '击杀', damage: '伤害', battles: '战斗结果', survival: '生还', courage: '生命与伤害',
        activities: '招募行为', selections: '主动选择' } }),
      fromRound: roundField('起始回合'), throughRound: roundField('已核对到回合') },
    value: { closed: field('boolean', '范围是否闭合'), complete: field('boolean', '该范围是否完整'),
      noTrigger: field('boolean', '该范围是否无记录') },
    check: (_room, key) => key.throughRound >= key.fromRound }),
  ...{"kind":"kill.coverage","scope":"game","shape":{"closed":"boolean","complete":"boolean","noTrigger":"boolean"},"boundary":"effectWindow","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat-complete","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto"},
  read: killCoverage, keys: coverageKeys, sourceModule: import.meta.url, readCoverage: coverageFor,
});
