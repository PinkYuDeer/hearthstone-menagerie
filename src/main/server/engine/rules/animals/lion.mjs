/** 狮子：用户事实“10轮起声明，下轮存活末位”，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 10, maximumRound: 99, maximumEffectiveRound: 100, charges: 1 };
export default defineAnimal({
  catalog: { id: 1, name: '狮子' },
  key: 'lion', status: 'released', archetype: 'timedCommand', draft: { firstGameDrawable: false },
  uses: ['board.recruitStart', 'game.terminal', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '从第10回合起声明，下一回合生效。', placeholder: '请输入当前游戏回合（10–99）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '只能是声明回合的下一回合；不填时自动采用下一回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound !== gameRound + 1)
        throw new TypeError('Lion requires a declaration from round 10 and effect in the next round');
      return { gameRound, effectiveRound };
    } },
  execution: { rules: ['elimination.adjudicate'], mode: 'two_step', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'lionTarget' } },
  present: { catalogKey: 'lion', formKey: 'lion_declaration', texts: {} },
  window: timedWindow,
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.useId, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const observed = ctx.facts.get('board.recruitStart', key);
    if (observed.state !== 'known') return waiting(activation, 'lion.board', key, observed);
    const living = observed.value.players.filter(player => player.health > 0).toSorted((a, b) => a.place - b.place);
    if (!living.length) return waiting(activation, 'lion.board', key,
      { state: 'conflict', source: observed.source, reason: 'living_board_empty' });
    return { state: 'bound', value: { targetId: living.at(-1).playerId, refs: observed.refs } };
  },
  emit: (activation, _ctx, resolved) => emitTargets(activation, 'elimination.adjudicate', [resolved.targetId], effectiveRound(activation), resolved.refs),
});
