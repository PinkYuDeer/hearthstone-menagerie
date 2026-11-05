/** 狐狸：图鉴“魅惑”，实际对手、下一回合窗口，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 1, maximumRound: 99, maximumEffectiveRound: 100, charges: 3 };
export default defineAnimal({
  key: 'fox', status: 'released', archetype: 'timedCommand',
  uses: ['opponent.actual', 'game.terminal', 'board.minionCount', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, schema: timedSchema(params) },
  execution: { rules: ['board.maxMinions'], mode: 'acknowledgement', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'foxTarget', omitWhenClosed: true } },
  present: { catalogKey: 'fox', formKey: 'timed_constraint', texts: {} },
  window: timedWindow,
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.useId, playerId: activation.instance.subject, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const binding = ctx.resolutions.find(row => row.kind === 'foxTarget');
    const observed = binding ?? ctx.facts.get('opponent.actual', key);
    if (observed.state !== 'known') return waiting(activation, 'fox.opponent', key, observed);
    const targetId = binding?.targetId ?? observed.value.opponentId;
    if (targetId === activation.instance.subject || !ctx.players.some(player => player.id === targetId))
      return waiting(activation, 'fox.opponent', key, { state: 'conflict', source: 'resolution', reason: 'invalid_actual_opponent' });
    return { state: 'bound', value: { targetId, refs: observed.refs ?? [], closed: binding?.closed === true } };
  },
  emit(activation, _ctx, resolved) {
    const result = emitTargets(activation, 'board.maxMinions', [resolved.targetId], effectiveRound(activation), resolved.refs);
    return { ...result, effects: result.effects.map(effect => ({ ...effect, windowClosed: resolved.closed })) };
  },
});
