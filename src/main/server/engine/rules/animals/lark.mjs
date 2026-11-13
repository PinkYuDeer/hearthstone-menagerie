/** 百灵鸟：赛前秘密给另一人吟唱，按双方真实最终名次是否进入前四，分别结算两笔技能分。
 * 目标不在结算前公开；复制者与共生者独立选目标，预先目标后来成为共生者时整项失效。
 * 依据：master 7be6c54e「吟唱」图鉴与 LARK_SCORES；最后确认：2026-11-13。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：主站执行后公开条目和照片字段逐字保留，仅照片路径改为稳定动物键。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 29,
  name: '百灵鸟',
  emoji: '🐦',
  title: '倾喉而歌',
  status: '新角色',
  skill: '吟唱',
  effect: '这次，为你展喉',
  brief: '赛前偷偷选一人，唱首歌给他听。最后看双方各自是否进入前四，结算加减分。',
  when: '赛前申报',
  rules: '赛前秘密指定一名其他选手为吟唱对象，由裁判确认；目标在结算前保密。'
    + '结算时按双方最终实际名次判定（第 1–4 名为前四，第 5–8 名为后四）：'
    + '都前四，你 +1.5、其 +2；你后四其前四，你 +1、其 −1；都后四，你 −1、其 −1.5；你前四其后四，你 −0.5、其 +0.5。',
  note: '目标在结算前仅本人和裁判可见，无需通知目标；结算按双方最终实际名次自动计分。',
  position: '这次，为你展喉。',
  interactions: [
    "吟唱给你和目标的两条分分别属于各自的技能分；反弹按分数取反，给他人反弹者获反转后变化的一半；名次按最终真实名次判定，不受技能积分调换影响。",
    "复制取得吟唱时以复制者为主体并自选对象；共生以共生者名次判定，首局预选对象后来成为共生者本人时，整项失效。"
  ],
  changedVersion: '1107',
  photo: {
    id: 29,
    src: 'assets/animal-photos/lark.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Crested_lark_singing.jpg',
    author: 'Artemy Voikhansky',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 40%',
  },
};

// 参数：前四界线与四种组合的双方积分，顺序固定为「技能主体、吟唱目标」。
const params = {
  // 前四的最高实际名次，单位：名次。
  topFourRank: 4,
  // 双方均前四的积分，单位：分/人。
  bothTop: [1.5, 2],
  // 主体后四、目标前四的积分，单位：分/人。
  targetTop: [1, -1],
  // 双方均后四的积分，单位：分/人。
  bothBottom: [-1, -1.5],
  // 主体前四、目标后四的积分，单位：分/人。
  sourceTop: [-0.5, 0.5],
};
/** @satisfies {import('../declaration-types.js').Schema} */
const pairSchema = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } };
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = {
  type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: {
    topFourRank: { type: 'integer', minimum: 1, maximum: 8 },
    bothTop: pairSchema,
    targetTop: pairSchema,
    bothBottom: pairSchema,
    sourceTop: pairSchema,
  },
};

// 声明：赛前一次秘密指定其他选手，不创建对目标的通知或知晓回执。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = {
  stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: {
    count: 1, allowSelf: false, directed: true, field: 'targetId',
    onBoundSelf: 'ineffective', visibility: 'owner_private',
  },
  schema: {
    type: 'object', required: ['targetId'], additionalProperties: false,
    properties: {
      targetId: {
        type: 'string', minLength: 1, title: '吟唱对象',
        description: '秘密选择另一名本房间选手，结算前仅本人和裁判可见。',
        placeholder: '请选择吟唱对象',
      },
    },
  },
};

// 事实：只读双方真实名次与真实终局，不使用技能修改后的积分判定前四。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 双方最终实际名次，决定前四、后四组合。
  'placement.final',
  // 共生有效窗口与技能积分事件发生的终局时点。
  'game.terminal',
];

// 交互：两位接收者各自处理免疫、护甲与反弹，复制和共生均沿真实授予窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = {
  targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window',
};

// 登记与核对：声明与通用真实事实入口即可完成，不虚造额外人工审批或目标通知。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'placement', kind: 'fact-record', actors: ['judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'record_rule_fact', factKind: 'game.terminal' },
];

// 计分：保留主站四分支和接收者顺序，只发出两笔原始技能分交给共同交互管线。
export default defineAnimal({
  key: 'lark', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const subject = activation.instance.subject;
    const targetId = activation.use?.payload.targetId;
    if (!ctx.players.some(player => player.id === targetId)) throw new TypeError('Invalid lark target');
    if (targetId === subject) {
      if (activation.instance.origin !== 'symbiosis' || activation.use?.declaredBeforeBinding !== true) {
        throw new TypeError('Lark must sing for another player');
      }
      return { effects: [note(activation, 'song', { label: { key: 'boundSelf' } })], needs: [] };
    }
    // 「按双方最终实际名次」：任一方名次缺证或冲突都不猜测积分组合。
    const own = ctx.placement.rankOf(subject);
    const target = ctx.placement.rankOf(targetId);
    const needs = [{ playerId: subject, outcome: own }, { playerId: targetId, outcome: target }]
      .filter(row => row.outcome.state !== 'known').map(row => need(activation, row.outcome,
        { kind: 'placement.final', key: { playerId: row.playerId } }));
    if (needs.length) return { effects: [], needs };
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    // 「前四、后四」：四种名次组合分别采用主站原分值，不改实际名次或基础分。
    const sourceTop = own.value <= ctx.params.topFourRank;
    const targetTop = target.value <= ctx.params.topFourRank;
    const key = sourceTop ? targetTop ? 'bothTop' : 'sourceTop' : targetTop ? 'targetTop' : 'bothBottom';
    const [ownScore, targetScore] = ctx.params[key];
    const refs = [...own.refs, ...target.refs, ...timing.refs];
    const args = { ownRank: own.value, targetRank: target.value };
    return { effects: [
      score(activation, 'song', subject, ownScore,
        { round: timing.round, eventTime: timing.eventTime, discriminator: subject, refs, label: { key: 'own', args } }),
      score(activation, 'song', targetId, targetScore,
        { round: timing.round, eventTime: timing.eventTime, discriminator: targetId, refs, label: { key: 'target', args } }),
    ], needs: [] };
  },
  // 文案与演示：只显示名次判定和原分值，具体目标继续由统一隐私投影保护。
  present: {
    catalogKey: 'lark', formKey: 'lark_declaration',
    texts: {
      own: ({ ownRank, targetRank }) => `吟唱：本人第${ownRank}名、目标第${targetRank}名，按双方实际名次计分`,
      target: ({ ownRank, targetRank }) => `吟唱：主体第${ownRank}名、本人第${targetRank}名，按双方实际名次计分`,
      boundSelf: '吟唱：预先指定的对象后来成为共生者，整项技能不生效',
    },
  },
});
