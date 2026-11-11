/** 蜘蛛：投毒目标真实死亡后按唯一实际击杀者计分，能力不随施法者死亡结束。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { combatReviewObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';
const params = { targetCount: 1, selfKillReward: 1, otherKillerPenalty: -2 };
function collect(activation, ctx) {
  const targetId = activation.use.payload.targetId, terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(targetId);
  if (typeof targetId !== 'string' || !ctx.players.some(player => player.id === targetId)) throw new TypeError('Spider requires one room target');
  const endpoints = [terminal, death].filter(row => row.state === 'known');
  const window = endpoints.length ? intersect(activation.window, until(Math.min(...endpoints.map(row => row.value)))) : activation.window;
  const key = { victimId: targetId }, observed = ctx.facts.observe('kill.cause', window, key);
  const needs = observed.items.filter(row => row.state !== 'known').map(row => need(activation, row,
    { kind: 'kill.cause', op: 'list', window, key }));
  if (terminal.state === 'conflict') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
  const deathNeeds = death.state === 'conflict' ? [need(activation, death, { kind: 'eliminationRound', key: { playerId: targetId } })] : [];
  return { targetId, terminal, death, window, observed, needs, deathNeeds, endpointKnown: endpoints.length > 0,
    event: observed.items.find(row => row.state === 'known')?.value };
}
function coverageRequest(activation, state) {
  const needs = [...state.needs, ...state.deathNeeds];
  return { slot: 'kills', factKind: 'kill', metric: 'kills', subjectId: state.targetId,
    key: { playerId: state.targetId, metric: 'kills' }, window: state.window, noTrigger: !state.event,
    ready: state.endpointKnown && !needs.length && !isEmpty(state.window),
    refs: [...state.observed.refs, ...[state.terminal, state.death].filter(row => row.state === 'known').flatMap(row => row.refs)], needs };
}
export default defineAnimal({
  catalog: { id: 18, name: '蜘蛛' },
  key: 'spider', status: 'released', archetype: 'declaredScore',
  uses: ['kill', 'kill.cause', 'game.terminal', 'eliminationRound'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { targetCount: { type: 'integer', minimum: 1 }, selfKillReward: { type: 'number', minimum: 0 }, otherKillerPenalty: { type: 'number', maximum: 0 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: params.targetCount, allowSelf: true, directed: true, field: 'targetId' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '投毒目标',
        description: '选择一名本房间选手作为投毒目标，可以选择自己。', placeholder: '请选择投毒的选手' } } } },
  present: { catalogKey: 'spider', formKey: 'spider_declaration', texts: {
    ownKill: ({ gameRound, targetId }) => `投毒：第${gameRound}回合亲手真正击杀${targetId}`,
    otherKill: ({ gameRound, targetId }) => `投毒：第${gameRound}回合真正击杀${targetId}`,
    protected: ({ gameRound, targetId }) => `投毒：第${gameRound}回合目标${targetId}受到保护，击杀事实仍保留`,
    noKills: '投毒：完整证据确认没有目标相关的真正击杀', deadBeforeGrant: '投毒：目标在能力生效前已真正淘汰',
  } },
  coverageRequests(activation, ctx) { const state = collect(activation, ctx); return isEmpty(state.window) ? [] : [coverageRequest(activation, state)]; },
  execution: { obligations(activation, ctx) {
    const state = collect(activation, ctx);
    // An already eliminated target has no kills inside this ability's lifetime.
    if (state.death.state === 'known' && state.death.value < activation.window.from) return [];
    return [combatReviewObligation(activation, ctx, { targetId: state.targetId, window: state.window,
      terminal: state.terminal.value, death: state.death.value,
      review: { triggerEvents: state.observed.items.filter(row => row.state === 'known').map(row => row.value),
        pending: { victimId: state.targetId } },
      observations: state.observed.items.map(row => ({ state: row.state, value: row.value })) })];
  } },
  emit(activation, ctx) {
    const state = collect(activation, ctx), { targetId, terminal, death, window, event } = state;
    if (state.needs.length) return { effects: [], needs: state.needs };
    if (event) {
      const protection = ctx.interactions.targetProtection(targetId, event.gameRound);
      if (protection.state !== 'known') return { effects: [], needs: [need(activation, protection,
        { kind: 'target.protection', key: { playerId: targetId, gameRound: event.gameRound } })] };
      const ownKill = event.killerId === activation.instance.subject;
      const options = { discriminator: event.id, round: event.gameRound,
        refs: [...state.observed.refs, ...protection.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
        label: { key: protection.value ? 'protected' : ownKill ? 'ownKill' : 'otherKill', args: { gameRound: event.gameRound, targetId } } };
      return { effects: [protection.value ? note(activation, 'protected', options) : score(activation, 'poison', event.killerId,
        ownKill ? ctx.params.selfKillReward : ctx.params.otherKillerPenalty, options)], needs: [] };
    }
    if (state.deathNeeds.length) return { effects: [], needs: state.deathNeeds };
    if (death.state === 'known' && death.value < activation.window.from) return { effects: [note(activation,
      'dead-before-grant', { refs: death.refs, label: { key: 'deadBeforeGrant' } })], needs: [] };
    const key = coverageRequest(activation, state).key, coverage = ctx.facts.coverage('kill', window, key);
    if (coverage.state !== 'known') {
      const needs = [need(activation, coverage, { kind: 'kill', op: 'coverage', window, key })];
      if (terminal.state !== 'known') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
      return { effects: [], needs };
    }
    return { effects: [note(activation, 'no-kills', { refs: [...coverage.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
      label: { key: 'noKills' } })], needs: [] };
  },
});
