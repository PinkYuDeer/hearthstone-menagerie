import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 大象：第 4–8 名按上浮两位的基础名次分结算，前 3 名不变，实际名次不变。
 * 庇护自动生效；晚授予只计算能力窗口内的真实淘汰，不凭缺失的死亡回合补造时点。
 * 依据：图鉴「庇护」、架构 §10、用户 D3；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';

// 图鉴：保留原公开条目的全部字段与照片署名，不改写规则文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 2,
  name: '大象',
  title: '厚甲庇护',
  status: '',
  skill: '庇护',
  effect: '厚甲保分，淘汰少扣',
  brief: '淘汰时按更高名次的基础分结算。',
  when: '淘汰时自动生效',
  rules: '淘汰时自动生效，无需选手申请或裁判确认。最终为第 4–8 名时，采用原名次上浮 2 位的初始名次积分；前 3 名不生效，实际名次不变。',
  note: '按真实淘汰名次结算；更正出局记录后重新计算。',
  position: '保分兜底，防止一波速八。',
  interactions: [
    "庇护增加的名次积分差值属于动物技能分，不改变实际名次；复制取得后同样自动生效。",
    "首局共生借用庇护，仅对第 9 回合起的淘汰生效。"
  ],
  changedVersion: '1007',
  photo: {
    id: 2,
    src: 'assets/animal-photos/elephant.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Sri_Lankan_elephant_(Elephas_maximus_maximus)_male_head.jpg',
    author: 'Charles J. Sharp',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 35%',
  },
};

// 参数：每项直接对应庇护的名次门槛与提升幅度。
const params = {
  // 达标后向前提升的名次数，单位：位；只改变基础积分取值。
  promote: 2,
  // 开始享受庇护的最低最终名次，单位：名次。
  minRank: 4,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['promote', 'minRank'], additionalProperties: false,
  properties: { promote: { type: 'integer', minimum: 1 }, minRank: { type: 'integer', minimum: 1 } } };

// 声明：被动自动生效，不接受选手发动、目标或表单字段。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：最终名次决定提升差额，淘汰时点决定晚授予是否处于有效窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 技能主体的真实最终名次，作为原名次与上浮名次的基础积分坐标。
  'placement.final',
  // 技能主体的真实淘汰回合，供晚授予窗口与积分事件时点使用。
  'eliminationRound',
];

// 交互：庇护差额仍是普通动物技能分，按接收者处理免疫、反弹和护甲。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：裁判登记原事实；晚授予才额外要求淘汰时点，不新增审批流程。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'elimination', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'eliminationRound', when: { activationFromAfter: 1 } },
];

// 计分：先核实名次，再检查适用门槛与授予时点，最后只发出上浮基础积分的差额。
export default defineAnimal({
  key: 'elephant', archetype: 'passiveTrigger', status: 'released', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  // 原始记录读取：首局共生时点仅按实际授予与淘汰核对，不重算归档分数。
  records: {
    eliminationRound(_room, request, { playerId, integer }) {
      return declarationReview(_room, request)?.status === 'approved' && request.origin !== 'server' && request.playerId === playerId
        && request.kind !== 'copy' && request.payload?.gameRound != null
        ? integer(request.payload.gameRound, 1, 100, '庇护确认淘汰回合') : undefined;
    },
    skillState(room, _request, { god, subjectId }) {
      const rank = subjectId ? (room.current.rankings ?? []).indexOf(subjectId) + 1 : 0;
      const observedTiming = room.current.ruleProjection?.physicalEliminations?.find(row => row.playerId === subjectId)?.outcome;
      const timing = observedTiming?.state === 'known' ? observedTiming.value : null;
      const firstGod = god && room.roundNumber === 1;
      const label = !subjectId && god ? room.phase === 'pregame' ? '无需发动' : '等待共生'
        : !rank ? '淘汰时自动生效' : rank < params.minRank ? '前 3 名不生效'
          : firstGod && timing == null ? '等待登记实际淘汰回合'
            : firstGod && timing < KERNEL_PARAMS.symbiosisFirstRound ? '本局未生效' : '已生效';
      return { status: rank >= params.minRank ? 'approved' : 'unnecessary', label };
    },
    requiredTimings(_room, _use, { input, host, ranks, hasGodImmunity }) {
      return ranks.indexOf(host) + 1 >= params.minRank && input.subjectId === host
        && (input.origin === 'symbiosis' || hasGodImmunity) ? [host] : [];
    },
    godEffectState(room, request, { effectStartRound, eliminationRoundFor }) {
      if (room.roundNumber !== 1) return {};
      const elimination = request.origin === 'server' ? eliminationRoundFor(room, request.playerId)
        : request.payload?.gameRound ?? eliminationRoundFor(room, request.playerId);
      return Number(elimination) < effectStartRound
        ? { ineffectiveReason: `庇护淘汰时机早于第 ${effectStartRound} 回合，本局不产生效果。` } : {};
    },
  },
  emit(activation, ctx) {
    const subject = activation.instance.subject;
    const placement = ctx.placement.rankOf(subject);
    // 「按真实淘汰名次结算」：名次缺证时等待事实，不猜测得分。
    if (placement.state !== 'known') return { effects: [], needs: [need(activation, placement,
      { kind: 'placement.final', key: { playerId: subject } })] };
    // 「前 3 名不生效」：保留原积分，不改变实际名次。
    if (placement.value < ctx.params.minRank) return { effects: [note(activation, 'promotion', { label: { key: 'top' } })], needs: [] };
    const elimination = ctx.timeline.eliminationRound(subject);
    // 「共生仅对第 9 回合起的淘汰生效」：晚授予需要真实时点，原生全局庇护不额外等死亡事实。
    if (activation.window.from > 1 && elimination.state !== 'known') return { effects: [], needs: [need(activation, elimination,
      { kind: 'eliminationRound', key: { playerId: subject } })] };
    // 「原名次上浮 2 位的初始名次积分」：只增加两档基础积分的差额，交互管线再处理这笔技能分。
    const rank = placement.value, promotedRank = rank - ctx.params.promote;
    return { effects: [score(activation, 'promotion', subject,
      ctx.placement.base(promotedRank) - ctx.placement.base(rank), {
        round: elimination.state === 'known' ? elimination.value : null,
        eventTime: factEventTime('eliminationRound', { playerId: subject }),
        label: { key: 'promote', args: { rank, promotedRank } }, refs: placement.refs ?? [],
      })], needs: [] };
  },
  // 文案与演示：沿用既有提示模板；尚无专属演示数据，不在这里虚构。
  present: { catalogKey: 'elephant', formKey: null, texts: {
    promote: ({ rank, promotedRank }) => `庇护：第${rank}名按第${promotedRank}名积分`,
    top: '庇护：最终名次无需提升', outsideWindow: '本次淘汰不在能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { opening: { visitorOrder: 1 } },
});
