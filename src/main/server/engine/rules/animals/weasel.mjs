/** 黄鼠狼：每局局后指定一名其他玩家，自己加一分、目标减一分；不能连续两局指定同一目标。
 * 依据：图鉴「窃取」、清单 2.6；最后确认：2026-11-11（结构整理，沿用现行规则与原分数）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 6,
  "name": "黄鼠狼",
  "title": "釜底抽薪",
  "status": "",
  "skill": "窃取",
  "effect": "小偷小摸，一分到手。",
  "brief": "局后指定一名玩家，自己 +1 分、目标 −1 分。",
  "when": "局后申报",
  "rules": "每局局后可发动 1 次「窃取」：指定一名玩家，自己 +1 分、目标 −1 分。连续两局不能指定同一人。",
  "note": "积分结算前申报，由裁判确认。",
  "position": "躺赢潜力，战略偷分。",
  "interactions": [
    "窃取的自己 +1 分与目标 −1 分分别处理，一侧变化不改写另一侧。",
    "连续两局的目标限制按同一所有者与实际技能检查，原生与复制来源转换仍不能连续指定同一人。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 6,
    "src": "assets/animal-photos/weasel.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Mustela_sibirica_203783677.jpg",
    "author": "Wang.QG",
    "license": "CC BY 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/4.0",
    "position": "38% 45%"
  }
};

// 参数：每项注明用途及原单位，不改变原值。
const params = {
  // 每次窃取的绝对分值，单位：分；主体增加、目标减少同额。
  amount: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['amount'], additionalProperties: false,
    properties: { amount: { type: 'number', minimum: 0 } } };

// 声明：局后选择一名其他选手，每局一次；连续两局目标限制由声明层校验。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['post'], charges: 1, acceptance: 'auto',
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId' }, crossGame: { noRepeatTarget: true },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '窃取目标',
        description: '选择另一名本房间选手，不可与前一局的目标相同。', placeholder: '请选择窃取积分的选手' } } } };

// 事实：只消费以下已声明来源，缺证与冲突继续等待原事实核对。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 终局回合，用于确认局后能力处于其授予窗口内。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制与共生策略，不更改实际名次或物理事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明已有命令入口，不自动批准或制造真实回执。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['postgame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['postgame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
];

// 计分：按图鉴原句逐步产生效果，函数内容只补中文说明而不改变表达式。
export default defineAnimal({
  key: 'weasel', status: 'released', archetype: 'postgameAction', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    if (!ctx.players.some(player => player.id === targetId) || targetId === subject) throw new TypeError('Invalid weasel target');
    // 「每局局后发动一次」：保留真实终局时点，晚授予缺证时不产生单边积分。
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    // 「自己 +1、目标 −1」：两笔技能分同时产生，之后按接收者各自处理交互。
    return { effects: [score(activation, 'gain', subject, ctx.params.amount,
      { round: timing.round, eventTime: timing.eventTime, refs: timing.refs, label: { key: 'gain', args: { targetId } } }),
    score(activation, 'loss', targetId, -ctx.params.amount,
      { round: timing.round, eventTime: timing.eventTime, refs: timing.refs, label: { key: 'loss', args: { subject } } })], needs: [] };
  },
  // 文案与演示：保留既有提示模板，不新增专属演示或虚构说明。
  present: { catalogKey: 'weasel', formKey: 'weasel_declaration', texts: {
    gain: ({ targetId }) => `窃取：向 ${targetId} 窃取`, loss: ({ subject }) => `窃取：被 ${subject} 窃取`,
    outsideWindow: '窃取：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: {
    opening: { order: 4 },
    declarations({ others }) { return others.map(targetId => ({ targetId })); },
  },
});
