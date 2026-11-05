/** 小鹿：图鉴“联动”、清单2.6，1013/v2；采用目标初始名次分。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

const params = { disabledRank: 8 };
export default defineAnimal({
  key: 'deer', status: 'released', archetype: 'declaredScore',
  uses: ['placement.final', 'game.terminal'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: ['disabledRank'], additionalProperties: false,
    properties: { disabledRank: { type: 'integer', minimum: 1 } } },
  declare: { targets: { count: 1, allowSelf: false, directed: true }, schema: { type: 'object', required: ['targetId'],
    properties: { targetId: { type: 'string' } }, additionalProperties: false } },
  present: { catalogKey: 'deer', formKey: 'deer_declaration', texts: {
    linked: ({ targetId }) => `联动：采用 ${targetId} 的初始名次积分`,
    disabled: '联动：技能主体最终位于停用名次，保留自身初始名次积分',
    outsideWindow: '联动：终局不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    const declaredBeforeBinding = activation.instance.origin === 'symbiosis' && activation.use?.declaredBeforeBinding === true;
    if (!ctx.players.some(player => player.id === targetId) || targetId === subject && !declaredBeforeBinding)
      throw new TypeError('Invalid deer target');
    const own = ctx.placement.rankOf(subject);
    if (own.state !== 'known') return { effects: [], needs: [need(activation, own,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (own.value === ctx.params.disabledRank) return { effects: [note(activation, 'link',
      { label: { key: 'disabled' }, refs: own.refs })], needs: [] };
    const target = ctx.placement.rankOf(targetId);
    if (target.state !== 'known') return { effects: [], needs: [need(activation, target,
      { kind: 'placement.final', key: { playerId: targetId } })] };
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    return { effects: [score(activation, 'link', subject, ctx.placement.base(target.value) - ctx.placement.base(own.value),
      { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...target.refs, ...timing.refs], label: { key: 'linked', args: { targetId } } })], needs: [] };
  },
});
