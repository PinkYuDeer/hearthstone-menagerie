/** 熊：图鉴“巨型”；架构 §6，确认 2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';

export default defineAnimal({
  catalog: { id: 11, name: '熊' },
  key: 'bear', archetype: 'auraInterceptor', status: 'released', uses: [],
  interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
  params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'bear', formKey: null, texts: { noTrigger: '巨型：本局没有需要免疫的技能效果', outsideWindow: '巨型未在有效回合生效' } },
  intercept: { slot: 'immunity', target: activation => activation.instance.subject, apply: applyImmunity },
});
