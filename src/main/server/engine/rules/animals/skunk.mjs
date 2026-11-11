/** 臭鼬：图鉴“反弹”；用户 D2，确认 2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyReflection } from '#server/engine/rules/interactions/reflection.mjs';

export default defineAnimal({
  catalog: { id: 12, name: '臭鼬' },
  key: 'skunk', archetype: 'declaredInterceptor', status: 'released', uses: [],
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 1, allowSelf: true, directed: true, field: 'targetId' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: ['string', 'number'], minLength: 1, title: '反弹目标',
        description: '选择一名本房间选手，可以选择自己。', placeholder: '请选择受到反弹作用的选手' } } } },
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore', armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: { scoreShareDivisor: 2, nonScoreReward: 0.5 },
  paramsSchema: { type: 'object', required: ['scoreShareDivisor', 'nonScoreReward'], additionalProperties: false,
    properties: { scoreShareDivisor: { type: 'number', minimum: 1 }, nonScoreReward: { type: 'number', minimum: 0 } } },
  present: { catalogKey: 'skunk', formKey: 'skunk', texts: {
    noTrigger: '反弹：本局没有有效的反转', outsideWindow: '反弹未在有效回合生效',
    reward: ({ delta }) => `反弹分享：${delta > 0 ? '+' : ''}${delta}`,
    finalReward: ({ delta }) => `连锁平分变化的反弹分享：${delta > 0 ? '+' : ''}${delta}`,
  } },
  intercept: { slot: 'reflection', target: activation => activation.use?.payload.targetId, apply: applyReflection },
});
