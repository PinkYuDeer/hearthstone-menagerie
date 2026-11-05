/** 黄鼠狼：图鉴“窃取”、清单2.6，1013/v2；跨局选择限制属于声明。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

export default defineAnimal({
  key: 'weasel', status: 'released', archetype: 'postgameAction',
  uses: ['game.terminal'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: { amount: 1 }, paramsSchema: { type: 'object', required: ['amount'], additionalProperties: false,
    properties: { amount: { type: 'number', minimum: 0 } } },
  declare: { targets: { count: 1, allowSelf: false, directed: true }, schema: { type: 'object', required: ['targetId'],
    properties: { targetId: { type: 'string' } }, additionalProperties: false },
  crossGame: { kind: 'differentPreviousTarget', field: 'targetId', animalKey: 'weasel', owner: 'actor', previousGameOnly: true } },
  present: { catalogKey: 'weasel', formKey: 'weasel_declaration', texts: {
    gain: ({ targetId }) => `窃取：向 ${targetId} 窃取`, loss: ({ subject }) => `窃取：被 ${subject} 窃取`,
    outsideWindow: '窃取：终局不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    if (!ctx.players.some(player => player.id === targetId) || targetId === subject) throw new TypeError('Invalid weasel target');
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    return { effects: [score(activation, 'gain', subject, ctx.params.amount,
      { round: timing.round, eventTime: timing.eventTime, refs: timing.refs, label: { key: 'gain', args: { targetId } } }),
    score(activation, 'loss', targetId, -ctx.params.amount,
      { round: timing.round, eventTime: timing.eventTime, refs: timing.refs, label: { key: 'loss', args: { subject } } })], needs: [] };
  },
});
