/** 苍鹰：图鉴“鹰眼”，完整初甲且按每名受限者独立反弹，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, continuousConstraints, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

export default defineAnimal({
  catalog: { id: 16, name: '苍鹰' },
  key: 'goshawk', status: 'released', archetype: 'declaredDeferredTarget',
  uses: ['armor.initial', 'game.terminal', 'darkGift.count', 'darkGift.total', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: false, directed: false, deferred: true },
    schema: { type: 'object', properties: {}, additionalProperties: false } },
  execution: { rules: ['darkGift.maxUses'], mode: 'two_step', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'aggregate', omitWithoutTargets: true } },
  present: { catalogKey: 'goshawk', formKey: 'goshawk_armor', texts: {} },
  resolve(activation, ctx) {
    const key = { requestId: activation.use.useId }, observed = ctx.facts.get('armor.initial', key);
    if (observed.state !== 'known') return waiting(activation, 'goshawk.armor', key, observed);
    const armor = observed.value;
    if (ctx.players.some(player => !Number.isSafeInteger(armor[player.id]) || armor[player.id] < 0))
      return waiting(activation, 'goshawk.armor', key);
    return { state: 'bound', value: {
      targets: ctx.players.filter(player => armor[player.id] > armor[activation.instance.subject]).map(player => player.id),
      refs: observed.refs,
    } };
  },
  emit: (activation, ctx, resolved) => continuousConstraints(activation, ctx, 'darkGift.maxUses', resolved.targets, resolved.refs),
});
