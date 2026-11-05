/** 狮子：用户事实“10轮起声明，下轮存活末位”，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 10, maximumRound: 99, maximumEffectiveRound: 100, charges: 1 };
export default defineAnimal({
  key: 'lion', status: 'released', archetype: 'timedCommand',
  uses: ['board.recruitStart', 'game.terminal', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, schema: timedSchema(params) },
  execution: { rules: ['elimination.adjudicate'], mode: 'two_step', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'lionTarget' } },
  present: { catalogKey: 'lion', formKey: 'lion_declaration', texts: {} },
  window: timedWindow,
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.useId, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const binding = ctx.resolutions.find(row => row.kind === 'lionTarget');
    if (binding?.state !== 'known') return waiting(activation, 'lion.board', key, binding ?? undefined);
    const observed = ctx.facts.get('board.recruitStart', key);
    if (observed.state !== 'known') return waiting(activation, 'lion.board', key, observed);
    const living = observed.value.players.filter(player => player.health > 0).toSorted((a, b) => a.place - b.place);
    if (!living.length || binding.gameRound !== gameRound || living.at(-1).playerId !== binding.targetId)
      return waiting(activation, 'lion.board', key, { state: 'conflict', source: 'resolution', reason: 'binding_board_mismatch' });
    return { state: 'bound', value: { targetId: binding.targetId, refs: observed.refs } };
  },
  emit: (activation, _ctx, resolved) => emitTargets(activation, 'elimination.adjudicate', [resolved.targetId], effectiveRound(activation), resolved.refs),
});
