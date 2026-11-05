/** 兔子：图鉴“必升”与可靠资金例外，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedSchema, timedWindow,
  effectiveRound, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 1, maximumRound: 9, maximumEffectiveRound: 10, charges: 2 };
export default defineAnimal({
  key: 'rabbit', status: 'released', archetype: 'timedCommand',
  uses: ['tavern.upgrade', 'tavern.affordability', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, schema: timedSchema(params) },
  execution: { rules: ['tavern.mustUpgrade', 'tavern.noUpgrade'], mode: 'notification', audience: 'affected',
    applicantAcknowledges: true, acknowledgementBlocksProgress: false,
    notice: { targets: 'global', receipt: { kind: 'rabbit_upgrade', leadRounds: 1 } } },
  present: { catalogKey: 'rabbit', formKey: 'timed_constraint', texts: {} },
  window: timedWindow,
  resolve: () => ({ state: 'bound', value: null }),
  emit: (activation, ctx) => emitTargets(activation, 'tavern.mustUpgrade', ctx.players.map(player => player.id), effectiveRound(activation)),
});
