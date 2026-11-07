/** 穿山甲：图鉴“禁上怪”，前两轮与发动者反弹例外，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { rounds, contains } from '#server/engine/rules/kernel/windows.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { firstRound: 1, lastRound: 2 };
export default defineAnimal({
  key: 'pangolin', status: 'released', archetype: 'entryConstraint',
  uses: ['minion.play', 'execution.confirmed'], activation: { kind: 'passive' },
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  execution: { rules: ['minion.noPlay', 'minion.mustPlay'], mode: 'notification', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'global', firstRound: params.firstRound } },
  present: { catalogKey: 'pangolin', formKey: null, texts: {} },
  window: (_activation, ctx) => rounds([ctx.params.firstRound, ctx.params.lastRound]),
  emit(activation, ctx) {
    const effects = [], needs = [];
    for (let gameRound = ctx.params.firstRound; gameRound <= ctx.params.lastRound; gameRound++) {
      if (!contains(activation.window, gameRound)) continue;
      effects.push(...emitTargets(activation, 'minion.noPlay', ctx.players.filter(player => player.id !== activation.instance.subject)
        .map(player => player.id), gameRound).effects);
      const own = ctx.interactions.reflectionLayers(activation.instance.subject, gameRound);
      if (own.state === 'known' && own.value.length % 2)
        effects.push(...emitTargets(activation, 'minion.mustPlay', [activation.instance.subject], gameRound).effects);
    }
    return { effects, needs };
  },
});
