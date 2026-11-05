/** 小猫：图鉴“禁升”，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedSchema, timedWindow,
  effectiveRound, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 1, maximumRound: 9, maximumEffectiveRound: 10, charges: 2 };
export default defineAnimal({
  key: 'cat', status: 'released', archetype: 'timedCommand',
  uses: ['tavern.upgrade', 'tavern.affordability', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, schema: timedSchema(params) },
  execution: { rules: ['tavern.noUpgrade', 'tavern.mustUpgrade'], mode: 'notification', audience: 'affected', notice: { targets: 'global' } },
  present: { catalogKey: 'cat', formKey: 'timed_constraint', texts: {} },
  window: timedWindow,
  resolve: () => ({ state: 'bound', value: null }),
  emit: (activation, ctx) => emitTargets(activation, 'tavern.noUpgrade', ctx.players.map(player => player.id), effectiveRound(activation)),
});
