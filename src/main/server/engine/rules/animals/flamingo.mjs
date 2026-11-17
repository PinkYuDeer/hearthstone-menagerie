/** 火烈鸟：赛前秘密指定另一人，按目标真实击杀加分，已证明零击杀才扣分。
 * 目标击杀发动者时平分本项全部击杀加分；发动者死亡不关闭目标的观察窗口。
 * 依据：原图鉴与已提交 1013/v2 规则；最后确认：2026-11-11（只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';

// 图鉴：执行原公开资料后的完整字段与照片逐项保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 25,
  name: "火烈鸟",
  emoji: "🦩",
  title: "幕后操盘",
  status: "新角色",
  skill: "操纵",
  effect: "押中猎手赚分，押错反扣",
  brief: "秘密指定一人；其每次击杀你 +1.5 分，零击杀你 −1.5 分。",
  when: "赛前申报",
  rules: "赛前秘密指定一名其他玩家为操纵目标，结算时公开。目标每次真正淘汰一名玩家，你 +1.5 分；整局零有效击杀，你 −1.5 分，普通战斗胜利不计。若目标本局击杀你，双方平分本项「操纵」整局的全部击杀加分，击杀你的这一条也计入。",
  note: "结算前仅发动者与裁判可见目标。按真实击杀结算，平分后每条双方各 +0.75 分；只平分本项操纵加分。",
  position: "藏身幕后，借猎杀获利，也承担押错人的风险。",
  interactions: [
    "操纵技能分逐人处理，目标保密、真实击杀及整局平分条件不变；目标后来受到免疫保护时，其保护窗口内的击杀不计入操纵。",
    "首局共生只统计第 9 回合起的有效击杀；该窗口内无有效击杀仍扣 1.5 分。"
  ],
  changedVersion: "1012",
  photo: {
    id: 25,
    src: "assets/animal-photos/flamingo.webp",
    source: "https://commons.wikimedia.org/wiki/File:Greater_flamingo,_Camargue.jpg",
    author: "Photograph by Chris Down",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    position: "50% 12%"
  }
};

// 参数：沿用原阈值和分值，每项注明含义与单位。
const params = {
  // 每条有效真击杀带来的操纵奖励，单位：分。
  killReward: 1.5,
  // 完整有效窗口确认零击杀时的惩罚，单位：分。
  zeroKillPenalty: -1.5,
  // 目标击杀发动者后双方平分的除数，单位：份。
  shareDivisor: 2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { killReward: { type: 'number', minimum: 0 }, zeroKillPenalty: { type: 'number', maximum: 0 },
      shareDivisor: { type: 'number', minimum: 1 } } };

// 声明：赛前一次秘密选择另一名玩家；声明后目标成为共生者本人时整项失效。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId',
      onBoundSelf: 'ineffective', visibility: 'owner_private' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '操纵目标',
        description: '秘密选择另一名本房间选手，根据目标的真实击杀计分。', placeholder: '请选择操纵的选手' } } } };

// 事实：只声明原有依赖，缺证不补造完成。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 操纵目标的真实致死事件、回合与被击杀者。
  'kill',
  // 真实或推导终局，关闭目标击杀观察窗口。
  'game.terminal',
  // 操纵目标的真实出局回合，作为观察范围的另一终点。
  'eliminationRound',
];

// 交互：保留原免疫、反弹、护甲、复制和共生策略。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明现有真实命令，不执行审批或保存完成状态。
const killParticipant = selected => selected.use.payload.targetId;
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill' },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill' },
  { id: 'kills', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_combat', factKind: 'kill',
    form: ({ selected }) => ({ type: 'object', properties: { killerId: { type: 'string', enum: [killParticipant(selected)] } } }),
    validate(fields, { selected, fail }) {
      if (fields.killerId !== killParticipant(selected)) fail('操纵只能登记被操纵者的真实击杀');
      return fields;
    }},
  { id: 'kill-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'resolve_combat_report', factKind: 'kill' },
  { id: 'kill-coverage', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'kills' },
  { id: 'kill-fact', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill' },
];

// 计分：先核对真实事实及有效窗口，再按原顺序产生每笔技能分。
const validRound = value => Number.isSafeInteger(value) && value >= GAME_ROUND_MIN && value <= GAME_ROUND_MAX;
// 收集目标真实击杀与终点；原始事件只读，不在技能中登记或修正事实。
function collect(activation, ctx) {
  const target = activation.use?.payload?.targetId, subject = activation.instance.subject;
  if (!ctx.players.some(player => player.id === target)) throw new TypeError('Invalid flamingo target');
  const boundSelf = target === subject && activation.instance.origin === 'symbiosis' && activation.use?.beforeBinding === true;
  if (target === subject && !boundSelf) throw new TypeError('Flamingo requires another player');
  // 目标出局关闭观察窗口；发动者出局不提前关闭。
  const terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(target);
  const endpoints = [terminal, death].filter(row => row.state === 'known');
  if (endpoints.some(row => !validRound(row.value))) throw new TypeError('Invalid flamingo endpoint');
  const window = endpoints.length ? intersect(activation.window, until(Math.min(...endpoints.map(row => row.value)))) : activation.window;
  const refs = endpoints.flatMap(row => row.refs), needs = [];
  if (boundSelf) return { target, window, refs, needs, kills: [], inactive: true };
  if (terminal.state === 'conflict') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
  if (death.state === 'conflict') needs.push(need(activation, death, { kind: 'eliminationRound', key: { playerId: target } }));
  // 延迟授予之前的终局由管线处理；入场前目标已出局时仍须证明无有效击杀。
  const key = { killerId: target }, observed = ctx.facts.observe('kill', window, key), kills = [];
  for (const item of observed.items) {
    if (item.state !== 'known') {
      needs.push(need(activation, item, { kind: 'kill', op: 'list', window, key }));
      continue;
    }
    const event = item.value;
    if (!validRound(event.gameRound) || event.killerId !== target || event.victimId === target
      || !ctx.players.some(player => player.id === event.victimId)) throw new TypeError('Invalid flamingo kill');
    if (event.lethal !== true) continue;
    if (event.id == null || event.id === '') {
      needs.push(need(activation, { ...item, state: 'conflict', reason: 'kill_identity_missing' },
        { kind: 'kill', key: { killerId: target, victimId: event.victimId, gameRound: event.gameRound } }));
      continue;
    }
    // 熊保护窗口内的目标击杀不计操纵，但真实击杀事实保留。
    if (!ctx.interactions.targetProtection(target, event.gameRound).value) kills.push(item);
  }
  return { target, window, refs, needs, kills, inactive: false, endpointKnown: endpoints.length > 0,
    penaltyRound: terminal.state === 'known' ? terminal.value : death.state === 'known' ? death.value : null };
}
// 核对只描述本次有限击杀范围，不用核对结果反过来证明其自身。
function coverageRequest(activation, state) {
  return { slot: 'kills', factKind: 'kill', metric: 'kills', subjectId: state.target,
    key: { playerId: state.target, metric: 'kills' }, window: state.window,
    noTrigger: state.kills.length === 0, ready: !state.inactive && state.endpointKnown && !state.needs.length && !isEmpty(state.window),
    refs: [...state.refs, ...state.kills.flatMap(item => item.refs)], needs: state.needs };
}

export default defineAnimal({
  key: 'flamingo', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  coverageRequests(activation, ctx) { return [coverageRequest(activation, collect(activation, ctx))]; },
  emit(activation, ctx) {
    const state = collect(activation, ctx);
    if (state.inactive) return { effects: [note(activation, 'inactive', { label: { key: 'inactive' } })], needs: [] };
    if (state.needs.length) return { effects: [], needs: state.needs };
    // 目标击杀发动者后，平分本项整局所有有效击杀奖励，包括该次击杀。
    const subject = activation.instance.subject, shared = state.kills.some(item => item.value.victimId === subject);
    if (state.kills.length) return { effects: state.kills.flatMap(item => (shared ? [subject, state.target] : [subject])
      .map(recipient => score(activation, 'manipulate', recipient, ctx.params.killReward / (shared ? ctx.params.shareDivisor : 1),
        { discriminator: { eventId: item.value.id, recipient }, round: item.value.gameRound,
          combatEventId: item.value.id, flamingoShared: shared, refs: [...item.refs, ...state.refs],
          label: { key: 'kill', args: { gameRound: item.value.gameRound, shared } } }))), needs: [] };
    // 没有有效击杀时，先闭合真实观察终点，再证明完整范围；未知不扣零击杀分。
    if (!state.endpointKnown) return { effects: [], needs: [need(activation, { state: 'unknown', source: 'timeline',
      reason: 'kill_window_endpoint_missing', refs: state.refs }, { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const query = coverageRequest(activation, state), coverage = ctx.facts.coverage('kill', query.window, query.key);
    if (coverage.state !== 'known' || coverage.value?.closed !== true || coverage.value?.complete !== true)
      return { effects: [], needs: [need(activation, coverage.state === 'known'
        ? { ...coverage, state: 'unknown', reason: 'kill_coverage_incomplete' } : coverage,
      { kind: 'kill', op: 'coverage', key: query.key, window: query.window })] };
    // 完整范围确认零击杀后，才产生原固定惩罚。
    return { effects: [score(activation, 'zero-kills', subject, ctx.params.zeroKillPenalty,
      { round: state.penaltyRound, refs: [...coverage.refs, ...state.refs], label: { key: 'noKills' } })], needs: [] };
  },
  // 成就：归档真击杀须与同次操纵的有效结算明细逐条关联。
  achievements: {
    definitions: [{ id: 'mastermind_flamingo', title: '幕后凶手',
      description: '火烈鸟操纵的目标在同一局真实击杀至少 3 名选手。', order: 20 }],
    forUse({ results, instance, data, trace, fromRound, finalRound, ownerName, helpers }) {
      if (!results.has(data.targetId) || data.targetId === instance.subject) return [];
      const kills = new Set(helpers.combatEvents.filter(event => event.id && event.lethal !== false &&
        event.killerId === data.targetId && event.victimId !== event.killerId && results.has(event.victimId) &&
        event.gameRound >= fromRound && event.gameRound <= finalRound &&
        trace.some(entry => entry.combatEventId === event.id && entry.effectRound === event.gameRound &&
          /^(?:上帝共生 · )?火烈鸟·操纵：第 /.test(entry.label ?? ''))).map(event => event.victimId));
      return kills.size >= 3 ? [{ name: ownerName, id: 'mastermind_flamingo' }] : [];
    },
  },
  // 文案与演示：保留原提示函数与文字，不虚构专属演示步骤。
  present: { catalogKey: 'flamingo', formKey: 'flamingo_declaration', inactiveNoticeKeys: ['inactive'], texts: {
    kill: ({ gameRound, shared }) => `操纵：第${gameRound}回合目标真正击杀${shared ? '，操纵积分双方平分' : ''}`,
    noKills: '操纵：完整范围确认目标没有有效真击杀',
    inactive: '操纵：预先指定的目标后来成为共生者，本局不生效',
    outsideWindow: '操纵：击杀不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { declarations({ others }) { return others.map(targetId => ({ targetId })); } },
});
