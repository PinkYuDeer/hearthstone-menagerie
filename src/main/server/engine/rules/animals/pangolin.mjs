/** 穿山甲：图鉴“禁上怪”，前两轮与发动者反弹例外，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { rounds, contains } from '#server/engine/rules/kernel/windows.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { firstRound: 1, lastRound: 2 };
export default defineAnimal({
  catalog: { id: 15, name: '穿山甲' },
  key: 'pangolin', status: 'released', archetype: 'entryConstraint',
  uses: ['minion.play', 'execution.confirmed'], activation: { kind: 'passive' },
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  execution: { rules: ['minion.noPlay', 'minion.mustPlay'], mode: 'notification', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'global', firstRound: params.firstRound } },
  present: { catalogKey: 'pangolin', formKey: null, texts: {} },
  window: (_activation, ctx) => rounds([ctx.params.firstRound, ctx.params.lastRound]),
  emit(activation, ctx) {
    const effects = [], needs = [];
    for (let gameRound = ctx.params.firstRound; gameRound <= ctx.params.lastRound; gameRound++) {
      if (!contains(activation.window, gameRound)) continue;
      const holders = animalHolderIds(ctx.instances, 'pangolin', gameRound);
      effects.push(...emitTargets(activation, 'minion.noPlay', ctx.players.filter(player => !holders.has(player.id))
        .map(player => player.id), gameRound).effects);
      for (const subject of holders) {
        const reflection = ctx.interactions.reflectionLayers(subject, gameRound);
        if (reflection.state === 'known' && reflection.value.length % 2)
          effects.push(...emitTargets(activation, 'minion.mustPlay', [subject], gameRound).effects);
      }
    }
    return { effects, needs };
  },
});
