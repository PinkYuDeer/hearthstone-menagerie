/** 鼠鼠：赛前指定一人，结算时互换双方初始名次积分；目标冠军或自身第八名时整项不生效。
 * 依据：图鉴「偷梁换柱」、清单 2.6；最后确认：2026-11-11（结构整理，沿用现行规则与原分数）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 3,
  "name": "鼠鼠",
  "title": "投机取巧",
  "status": "已调整",
  "skill": "偷梁换柱",
  "effect": "偷换名次，积分互换",
  "brief": "指定一人，结算时交换双方名次积分。",
  "when": "赛前申报",
  "rules": "每局赛前指定一名其他玩家，结算时交换双方初始名次积分。目标最终第 1 名时免疫绑定，双方保留原分；你为第 8 名时整项互换也无效，目标为第 8 名不影响互换。每局限 1 次，连续两局不能指定同一人。",
  "note": "只交换初始名次积分，双方其他技能分与裁判修正各自计算。",
  "position": "以小博大，单车变摩托！",
  "interactions": [
    "复制或共生取得本技能时，按实际技能主体的最终名次判断第 8 名条件；与有效原生技能选择同一目标时，目标仅按原生技能互换，复制者仍采用目标的初始名次积分，原生主体第 8 名或未获批准时不"
      + "占优先级。",
    "互换两侧的技能差值分别处理，另一侧不随一侧反转；连续两局的目标限制按同一所有者与实际技能检查，原生与复制来源转换仍不能连续指定同一人。"
  ],
  "changedVersion": "1013",
  "photo": {
    "id": 3,
    "src": "assets/animal-photos/mouse.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Mus_musculus.jpg",
    "author": "Milica5500",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "50% 50%",
    "detailPosition": "50% 65%"
  }
};

// 参数：每项注明用途及原单位，不改变原值。
const params = {
  // 自身停用名次，单位：名次；处于该名次时整项互换不生效。
  disabledRank: 8,
  // 目标免疫名次，单位：名次；目标夺冠时双方保留原基础分。
  immuneTargetRank: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { disabledRank: { type: 'integer', minimum: 1 }, immuneTargetRank: { type: 'integer', minimum: 1 } } };

// 声明：赛前选择一名其他选手，每局一次；沿用连续两局不得同目标和绑定自身失效规则。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto',
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId', onBoundSelf: 'ineffective' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '互换目标',
        description: '选择另一名本房间选手，不可与前一局的目标相同。', placeholder: '请选择互换名次积分的选手' } } },
    crossGame: { noRepeatTarget: true } };

// 事实：只消费以下已声明来源，缺证与冲突继续等待原事实核对。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 双方真实最终名次，用于冠军、停用名次和互换基础分的判断。
  'placement.final',
  // 终局回合，用于晚授予能力的生效窗口与技能分时点。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制与共生策略，不更改实际名次或物理事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明已有命令入口，不自动批准或制造真实回执。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
];

// 计分：按图鉴原句逐步产生效果，函数内容只补中文说明而不改变表达式。
function nativePriority(activation, ctx, targetId) {
  if (activation.instance.sourceUseId == null) return { reserved: false, needs: [], refs: [] };
  const natives = ctx.instances.filter(instance => instance.animalKey === 'mouse' && instance.origin === 'native'
    && instance.state === 'active' && ctx.links.links.some(({ use, review, identity }) => identity?.instanceId === instance.instanceId
      && use.kind !== 'copy' && review?.status === 'approved' && !use.withdrawal?.active && use.payload?.targetId === targetId));
  const needs = [];
  for (const instance of natives) {
    const placement = ctx.placement.rankOf(instance.subject);
    if (placement.state !== 'known') needs.push(need(activation, placement,
      { kind: 'placement.final', key: { playerId: instance.subject }, slot: 'nativePriority' }));
    else if (placement.value !== ctx.params.disabledRank) {
      const { use } = ctx.links.links.find(({ use, review, identity }) => identity?.instanceId === instance.instanceId
        && use.kind !== 'copy'
        && review?.status === 'approved' && !use.withdrawal?.active && use.payload?.targetId === targetId);
      return { reserved: true, needs: [], refs: [...placement.refs,
        { kind: 'declaration', identity: { useId: use.id }, key: { instanceId: instance.instanceId },
          source: 'recorded', visibility: 'public' }] };
    }
  }
  return { reserved: false, needs, refs: [] };
}

export default defineAnimal({
  key: 'mouse', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    if (!ctx.players.some(player => player.id === targetId)) throw new TypeError('Invalid mouse target');
    // Prebinding self cancels the whole swap, before any placement/time need.
    if (targetId === subject) {
      if (activation.instance.origin !== 'symbiosis' || activation.use?.beforeBinding !== true)
        throw new TypeError('Invalid mouse self target');
      return { effects: [note(activation, 'swap', { label: { key: 'boundSelf' } })], needs: [] };
    }
    // 「目标冠军或自己第八名无效」：先取得双方真实名次，缺证时保留待补。
    const own = ctx.placement.rankOf(subject), target = ctx.placement.rankOf(targetId);
    const needs = [{ playerId: subject, outcome: own }, { playerId: targetId, outcome: target }]
      .filter(row => row.outcome.state !== 'known').map(row => need(activation, row.outcome,
        { kind: 'placement.final', key: { playerId: row.playerId } }));
    if (needs.length) return { effects: [], needs };
    if (target.value === ctx.params.immuneTargetRank || own.value === ctx.params.disabledRank) {
      const key = target.value === ctx.params.immuneTargetRank ? 'champion' : 'disabled';
      return { effects: [subject, targetId].map(recipient => note(activation, 'swap',
        { recipient, discriminator: recipient, refs: [...own.refs, ...target.refs], label: { key } })), needs: [] };
    }
    // 「同目标优先原生互换」：只保留有效原生的目标侧积分，复制者仍采用目标基础分。
    const priority = nativePriority(activation, ctx, targetId);
    if (priority.needs.length) return { effects: [], needs: priority.needs };
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    // 「交换双方初始名次积分」：发出等额正负差值，其他技能分与裁判修正不动。
    const difference = ctx.placement.base(target.value) - ctx.placement.base(own.value);
    const refs = [...own.refs, ...target.refs, ...priority.refs, ...timing.refs];
    return { effects: [score(activation, 'swap', subject, difference,
      { round: timing.round, eventTime: timing.eventTime, refs, label: { key: 'source', args: { targetId } } }),
    priority.reserved ? note(activation, 'swap', { recipient: targetId, discriminator: targetId,
      refs, label: { key: 'nativePriority' } }) : score(activation, 'swap', targetId, -difference,
      { round: timing.round, eventTime: timing.eventTime, refs, label: { key: 'target', args: { subject } } })], needs: [] };
  },
  // 文案与演示：保留既有提示模板，不新增专属演示或虚构说明。
  present: { catalogKey: 'mouse', formKey: 'mouse_declaration', inactiveNoticeKeys: ['boundSelf'], texts: {
    source: ({ targetId }) => `偷梁换柱：采用${targetId}的初始名次积分`,
    target: ({ subject }) => `偷梁换柱：采用${subject}的初始名次积分`,
    champion: '偷梁换柱：目标冠军，双方保留初始名次积分',
    disabled: '偷梁换柱：技能主体位于停用名次，双方保留初始名次积分',
    nativePriority: '偷梁换柱：同目标仅按有效原生鼠鼠互换结算',
    boundSelf: '偷梁换柱：预先指定的目标后来成为共生者，本次不生效',
    outsideWindow: '偷梁换柱：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { declarations({ others }) { return others.map(targetId => ({ targetId })); } },
});
