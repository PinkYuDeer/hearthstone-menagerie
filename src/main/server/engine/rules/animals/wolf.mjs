/** 白狼：图鉴“狩猎”、清单2.6、D3/D4/D5；1013/v2，仅消费有效真击杀。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { intersect, until } from '#server/engine/rules/kernel/windows.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

const params = { targetCount: 3, killReward: 2, deathPenalty: -2 };
function targetsFor(activation, ctx) {
  const targets = activation.use?.payload?.targetIds, subject = activation.instance.subject;
  if (!Array.isArray(targets) || targets.length !== ctx.params.targetCount || new Set(targets).size !== targets.length
    || targets.some(id => !ctx.players.some(player => player.id === id))) throw new TypeError('Wolf requires three distinct room targets');
  const boundSelf = targets.includes(subject);
  if (boundSelf && (activation.instance.origin !== 'symbiosis' || activation.use?.declaredBeforeBinding !== true))
    throw new TypeError('Invalid wolf self target');
  return { targets: new Set(targets.filter(id => id !== subject)), boundSelf };
}
const validEvent = (event, ctx) => event && Number.isSafeInteger(event.gameRound)
  && event.gameRound >= GAME_ROUND_MIN && event.gameRound <= GAME_ROUND_MAX && event.killerId !== event.victimId
  && [event.killerId, event.victimId].every(id => ctx.players.some(player => player.id === id));
const eventIdentity = event => typeof event.id === 'string' && event.id || typeof event.id === 'number' && Number.isFinite(event.id);

export default defineAnimal({
  catalog: { id: 17, name: '白狼' },
  key: 'wolf', status: 'released', archetype: 'declaredScore', uses: ['kill', 'game.terminal'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { targetCount: { type: 'integer', minimum: 1 }, killReward: { type: 'number', minimum: 0 },
      deathPenalty: { type: 'number', maximum: 0 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'selfRegistered', crossGame: { noRepeatTarget: false },
    targets: { count: params.targetCount, allowSelf: false, directed: true, field: 'targetIds', onBoundSelf: 'omitSelf' },
    schema: { type: 'object', required: ['targetIds'], additionalProperties: false,
      properties: { targetIds: { type: 'array', minItems: params.targetCount, maxItems: params.targetCount, uniqueItems: true,
        title: '狩猎目标', description: '登记三名互不相同的本房间其他选手。', placeholder: '请选择三名狩猎目标',
        items: { type: 'string', minLength: 1, title: '目标选手',
          description: '一名本房间其他选手的标识。', placeholder: '请选择目标选手' } } } } },
  present: { catalogKey: 'wolf', formKey: 'wolf_declaration', texts: {
    kill: ({ gameRound, targetId }) => `狩猎：第${gameRound}回合真正击杀${targetId}`,
    death: ({ gameRound, targetId }) => `狩猎：第${gameRound}回合被${targetId}真正击杀`,
    boundSelf: '狩猎：预先指定的目标后来成为共生者，仅忽略该目标',
    noKills: '狩猎：完整证据中没有已选目标相关的真正击杀',
    outsideWindow: '狩猎：真击杀不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const { targets, boundSelf } = targetsFor(activation, ctx), subject = activation.instance.subject;
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    // Kills are shared physical facts. A different registrar/request still
    // describes the same event and must not disappear from this declaration.
    const observed = ctx.facts.list('kill', window);
    if (observed.state === 'conflict' || observed.state === 'unknown' && observed.items.length)
      return { effects: [], needs: [need(activation, observed, { kind: 'kill', op: 'list', window })] };
    const effects = boundSelf ? [note(activation, 'bound-self', { label: { key: 'boundSelf' } })] : [];
    for (const item of observed.items) {
      const event = item.value;
      if (!validEvent(event, ctx)) throw new TypeError('Invalid wolf kill fact');
      if (event.lethal !== true) continue;
      const killed = event.killerId === subject && targets.has(event.victimId);
      const died = event.victimId === subject && targets.has(event.killerId);
      if (!killed && !died) continue;
      if (!eventIdentity(event)) return { effects: [], needs: [need(activation,
        { ...observed, state: 'conflict', refs: item.refs, reason: 'kill_identity_missing' },
        { kind: 'kill', key: { killerId: event.killerId, victimId: event.victimId, gameRound: event.gameRound }, window })] };
      effects.push(score(activation, 'hunt', subject, killed ? ctx.params.killReward : ctx.params.deathPenalty,
        { discriminator: event.id, round: event.gameRound,
          refs: [...item.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
          label: { key: killed ? 'kill' : 'death', args: { gameRound: event.gameRound,
            targetId: killed ? event.victimId : event.killerId } } }));
    }
    if (effects.some(effect => effect.kind === 'score')) return { effects, needs: [] };
    const key = { playerId: subject, metric: 'kills' };
    const coverage = ctx.facts.coverage('kill', window, key);
    if (coverage.state !== 'known' || coverage.value?.closed !== true || coverage.value?.complete !== true) {
      const outcome = coverage.state === 'known' ? { ...coverage, state: 'unknown', reason: 'kill_coverage_incomplete' } : coverage;
      const needs = [need(activation, outcome, { kind: 'kill', op: 'coverage', key, window })];
      if (terminal.state !== 'known') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
      return { effects: [], needs };
    }
    effects.push(note(activation, 'no-kills', { refs: [...coverage.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
      label: { key: 'noKills' } }));
    return { effects, needs: [] };
  },
});
