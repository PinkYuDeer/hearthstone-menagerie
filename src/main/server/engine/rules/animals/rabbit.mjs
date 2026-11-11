/** 兔子：图鉴“必升”与可靠资金例外，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 1, maximumRound: 9, maximumEffectiveRound: 10, charges: 2 };
export default defineAnimal({
  catalog: { id: 9, name: '兔子' },
  key: 'rabbit', status: 'released', archetype: 'timedCommand',
  uses: ['tavern.upgrade', 'tavern.affordability', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '提前声明必升，生效回合不得超过第10回合。', placeholder: '请输入当前游戏回合（1–9）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '默认下一回合；启用预约回合时可选择更晚的回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound <= gameRound
        || ctx.room?.settings?.scheduledSkillRounds !== true && effectiveRound !== gameRound + 1)
        throw new TypeError('Rabbit requires a later effect by round 10, normally in the next round');
      return { gameRound, effectiveRound };
    } },
  execution: { rules: ['tavern.mustUpgrade', 'tavern.noUpgrade'], mode: 'notification', audience: 'affected',
    applicantAcknowledges: true, acknowledgementBlocksProgress: false,
    notice: { targets: 'global', receipt: { kind: 'rabbit_upgrade', leadRounds: 1 } } },
  present: { catalogKey: 'rabbit', formKey: 'timed_constraint', texts: {} },
  window: timedWindow,
  resolve: () => ({ state: 'bound', value: null }),
  emit: (activation, ctx) => emitTargets(activation, 'tavern.mustUpgrade', ctx.players.map(player => player.id), effectiveRound(activation)),
});
