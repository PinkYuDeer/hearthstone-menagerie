/**
 * 取证约束：
 * 招募阶段的一次叠甲或寒冰屏障，使选手从“开战时可被击杀（计入免疫与当回合伤害上限）且生命加护甲不超过 15”变为不满足；
 * 每次动作一条，同回合多次用次序区分。伴侣目前观察不到招募阶段的这类变化，只由裁判登记；没有登记就是没有发生。
 */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/facts/support/common.mjs';

export default defineFact({
  manual: manualInput({ title: '招募阶段失去可被击杀门槛',
    key: { playerId: playerField('选手'), gameRound: roundField(), occurrence: field('integer', '同回合次序', { min: 1, max: 100 }) },
    value: { cause: field('enum', '原因', { options: ['armor', 'ice_block'], optionLabels: { armor: '叠甲', ice_block: '寒冰屏障' } }) } }),
  kind: 'survival.thresholdLoss', scope: 'event', shape: { cause: 'armor|ice_block', gameRound: 'integer', occurrence: 'integer' },
  boundary: 'recruit', coverage: null, visibility: 'owner_private', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'survival-threshold-loss', authority: 'judge' } },
  // Only the judge's manual ledger can hold this fact; the query layer reads it before calling read().
  read: () => unknown('fact_missing', 'survival.thresholdLoss'), keys: () => [], sourceModule: import.meta.url,
});
