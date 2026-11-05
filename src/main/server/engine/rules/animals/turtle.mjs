/** 乌龟：图鉴“玄甲回响”；架构 §6，确认 2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyArmor } from '#server/engine/rules/interactions/armor.mjs';

export default defineAnimal({
  key: 'turtle', archetype: 'auraInterceptor', status: 'released', uses: [],
  interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
  params: { bonusDivisor: 2 }, paramsSchema: { type: 'object', required: ['bonusDivisor'], additionalProperties: false,
    properties: { bonusDivisor: { type: 'number', minimum: 1 } } },
  present: { catalogKey: 'turtle', formKey: null, texts: { noTrigger: '玄甲回响：本局没有需要调整的技能分', outsideWindow: '玄甲回响未在有效回合生效' } },
  intercept: { slot: 'armor', target: activation => activation.instance.subject, apply: applyArmor },
});
