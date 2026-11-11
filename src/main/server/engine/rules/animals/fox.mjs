/** 狐狸：图鉴“魅惑”，实际对手、下一回合窗口，确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

const params = { minimumRound: 1, maximumRound: 99, maximumEffectiveRound: 100, charges: 3 };

function preview({ use, instance, facts, nameFor }) {
  const gameRound = use.payload.effectiveRound ?? use.payload.gameRound + 1;
  const next = facts.get('opponent.next', { playerId: instance.subject, gameRound });
  if (next.state !== 'known') return null;
  return { originalTargetId: next.value.opponentId, targetIds: [next.value.opponentId],
    awaitingActualOpponent: true, ghost: next.value.ghost === true,
    summary: next.value.ghost ? `第${gameRound}回合预告对手为幽灵，不纳入魅惑违规判断`
      : `第${gameRound}回合，${nameFor(next.value.opponentId)}最多上场6个随从；等待战斗实际对位确认` };
}

export default defineAnimal({
  catalog: { id: 10, name: '狐狸' },
  key: 'fox', status: 'released', archetype: 'timedCommand',
  uses: ['opponent.next', 'opponent.actual', 'game.clock', 'game.terminal', 'board.minionCount', 'execution.confirmed'],
  interactions: CONSTRAINT_INTERACTIONS, params, paramsSchema: integerParamsSchema(params),
  declare: { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '至少提前一回合声明魅惑。', placeholder: '请输入当前游戏回合（1–99）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '可选择下一回合或更晚的回合，最晚第100回合；不填时采用下一回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound <= gameRound)
        throw new TypeError('Fox requires a later effect no later than round 100');
      return { gameRound, effectiveRound };
    } },
  execution: { rules: ['board.maxMinions'], mode: 'acknowledgement', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'foxTarget', omitWhenClosed: true, preview } },
  present: { catalogKey: 'fox', formKey: 'timed_constraint', texts: {} },
  window: timedWindow,
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.useId, playerId: activation.instance.subject, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const next = ctx.facts.get('opponent.next', key);
    if (next.state === 'conflict') return waiting(activation, 'opponent.next', key, next);
    const actual = ctx.facts.get('opponent.actual', key);
    const observed = actual;
    if (observed.state !== 'known') return waiting(activation, 'fox.opponent', key, observed);
    const targetId = observed.value.opponentId;
    if (targetId === activation.instance.subject || !ctx.players.some(player => player.id === targetId))
      return waiting(activation, 'fox.opponent', key, { state: 'conflict', source: 'resolution', reason: 'invalid_actual_opponent' });
    if (observed.value?.ghost === true) return { state: 'notApplicable' };
    if (next.state === 'known' && (next.value.opponentId !== targetId
      || next.value.ghost !== (observed.value?.ghost === true)))
      return waiting(activation, 'opponent.actual', key, { state: 'conflict', source: 'facts',
        reason: 'scheduled_actual_opponent_disagree', refs: [...next.refs, ...observed.refs] });
    const clock = ctx.facts.get('game.clock');
    const observedTerminal = terminal.state === 'known' && terminal.value >= gameRound
      && terminal.refs.some(ref => ref.kind === 'game.terminal' && ['human', 'ingest_auto'].includes(ref.source));
    const closed = observedTerminal || clock.state === 'known'
      && (clock.value.gameRound > gameRound || clock.value.phase === 'complete' && clock.value.gameRound >= gameRound);
    return { state: 'bound', value: { targetId, refs: [...(next.refs ?? []), ...(observed.refs ?? [])], closed } };
  },
  emit(activation, _ctx, resolved) {
    const result = emitTargets(activation, 'board.maxMinions', [resolved.targetId], effectiveRound(activation), resolved.refs);
    return { ...result, effects: result.effects.map(effect => ({ ...effect, windowClosed: resolved.closed })) };
  },
});
