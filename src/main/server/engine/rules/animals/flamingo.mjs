/** 火烈鸟“操纵”：1013/v2，用户D7；无完整证据不推定零击杀。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

const params = { killReward: 1.5, zeroKillPenalty: -1.5, shareDivisor: 2 };
const validRound = value => Number.isSafeInteger(value) && value >= GAME_ROUND_MIN && value <= GAME_ROUND_MAX;
function collect(activation, ctx) {
  const target = activation.use?.payload?.targetId, subject = activation.instance.subject;
  if (!ctx.players.some(player => player.id === target)) throw new TypeError('Invalid flamingo target');
  const boundSelf = target === subject && activation.instance.origin === 'symbiosis' && activation.use?.declaredBeforeBinding === true;
  if (target === subject && !boundSelf) throw new TypeError('Flamingo requires another player');
  // The target's death closes this window; the caster's death does not.
  const terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(target);
  const endpoints = [terminal, death].filter(row => row.state === 'known');
  if (endpoints.some(row => !validRound(row.value))) throw new TypeError('Invalid flamingo endpoint');
  const window = endpoints.length ? intersect(activation.window, until(Math.min(...endpoints.map(row => row.value)))) : activation.window;
  const refs = endpoints.flatMap(row => row.refs), needs = [];
  if (boundSelf) return { target, window, refs, needs, kills: [], inactive: true };
  if (terminal.state === 'conflict') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
  if (death.state === 'conflict') needs.push(need(activation, death, { kind: 'eliminationRound', key: { playerId: target } }));
  // Ending before a delayed grant is handled by the pipeline. A target already
  // dead at entry has no eligible kills; D7 still requires an explicit closure.
  const key = { killerId: target }, observed = ctx.facts.observe('kill', window, key), kills = [];
  for (const item of observed.items) {
    if (item.state !== 'known') { needs.push(need(activation, item, { kind: 'kill', op: 'list', window, key })); continue; }
    const event = item.value;
    if (!validRound(event.gameRound) || event.killerId !== target || event.victimId === target
      || !ctx.players.some(player => player.id === event.victimId)) throw new TypeError('Invalid flamingo kill');
    if (event.lethal !== true) continue;
    if (event.id == null || event.id === '') {
      needs.push(need(activation, { ...item, state: 'conflict', reason: 'kill_identity_missing' },
        { kind: 'kill', key: { killerId: target, victimId: event.victimId, gameRound: event.gameRound } })); continue;
    }
    if (!ctx.interactions.targetProtection(target, event.gameRound).value) kills.push(item);
  }
  return { target, window, refs, needs, kills, inactive: false, endpointKnown: endpoints.length > 0,
    penaltyRound: terminal.state === 'known' ? terminal.value : death.state === 'known' ? death.value : null };
}
function coverageRequest(activation, state) {
  return { slot: 'kills', factKind: 'kill', metric: 'kills', subjectId: state.target,
    key: { playerId: state.target, metric: 'kills' }, window: state.window,
    noTrigger: state.kills.length === 0, ready: !state.inactive && state.endpointKnown && !state.needs.length && !isEmpty(state.window),
    refs: [...state.refs, ...state.kills.flatMap(item => item.refs)], needs: state.needs };
}
export default defineAnimal({
  catalog: { id: 25, name: '火烈鸟' },
  key: 'flamingo', status: 'released', archetype: 'declaredScore',
  uses: ['kill', 'game.terminal', 'eliminationRound'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { killReward: { type: 'number', minimum: 0 }, zeroKillPenalty: { type: 'number', maximum: 0 },
      shareDivisor: { type: 'number', minimum: 1 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId',
      onBoundSelf: 'ineffective', visibility: 'owner_private' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '操纵目标',
        description: '秘密选择另一名本房间选手，根据目标的真实击杀计分。', placeholder: '请选择操纵的选手' } } } },
  present: { catalogKey: 'flamingo', formKey: 'flamingo_declaration', inactiveNoticeKeys: ['inactive'], texts: {
    kill: ({ gameRound, shared }) => `操纵：第${gameRound}回合目标真正击杀${shared ? '，操纵积分双方平分' : ''}`,
    noKills: '操纵：完整范围确认目标没有有效真击杀',
    inactive: '操纵：预先指定的目标后来成为共生者，本局不生效',
    outsideWindow: '操纵：击杀不在本次能力有效窗口内',
  } },
  coverageRequests(activation, ctx) { return [coverageRequest(activation, collect(activation, ctx))]; },
  emit(activation, ctx) {
    const state = collect(activation, ctx);
    if (state.inactive) return { effects: [note(activation, 'inactive', { label: { key: 'inactive' } })], needs: [] };
    if (state.needs.length) return { effects: [], needs: state.needs };
    const subject = activation.instance.subject, shared = state.kills.some(item => item.value.victimId === subject);
    if (state.kills.length) return { effects: state.kills.flatMap(item => (shared ? [subject, state.target] : [subject])
      .map(recipient => score(activation, 'manipulate', recipient, ctx.params.killReward / (shared ? ctx.params.shareDivisor : 1),
        { discriminator: { eventId: item.value.id, recipient }, round: item.value.gameRound,
          combatEventId: item.value.id, flamingoShared: shared, refs: [...item.refs, ...state.refs],
          label: { key: 'kill', args: { gameRound: item.value.gameRound, shared } } }))), needs: [] };
    if (!state.endpointKnown) return { effects: [], needs: [need(activation, { state: 'unknown', source: 'timeline',
      reason: 'kill_window_endpoint_missing', refs: state.refs }, { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const query = coverageRequest(activation, state), coverage = ctx.facts.coverage('kill', query.window, query.key);
    if (coverage.state !== 'known' || coverage.value?.closed !== true || coverage.value?.complete !== true)
      return { effects: [], needs: [need(activation, coverage.state === 'known'
        ? { ...coverage, state: 'unknown', reason: 'kill_coverage_incomplete' } : coverage,
      { kind: 'kill', op: 'coverage', key: query.key, window: query.window })] };
    return { effects: [score(activation, 'zero-kills', subject, ctx.params.zeroKillPenalty,
      { round: state.penaltyRound, refs: [...coverage.refs, ...state.refs], label: { key: 'noKills' } })], needs: [] };
  },
});
