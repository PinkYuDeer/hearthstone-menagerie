import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 臭鼬：赛前给一人反弹，逐笔反转技能效果，给他人时按原规则分享收益。
 * 多层按原生、复制、共生固定顺序处理，派生收益不递归反弹。
 * 依据：图鉴「反弹」、用户 D2；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyReflection } from '#server/engine/rules/interactions/reflection.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 12,
  name: '臭鼬',
  title: '逆转气场',
  status: '',
  skill: '反弹',
  effect: '反弹技能，收益共享',
  brief: '赛前给一人反弹：技能分反向，给他人时分享反转收益。',
  when: '赛前申报',
  rules:
    '赛前指定一名玩家，可选择自己，赋予本局「反弹」。动物技能积分逐条反向：加分变扣分，扣分变加分；指定场内效果反转。给自己时仅反转效果；给他人时，每条有效积分反转，自己获得反转后积分变化的一半，反转为正分就加分、反转为负分就扣分；每次有效场内反转则 +0.5 分。',
  note: '基础名次积分、裁判修正、0 分和被免疫的效果不参与反弹。给自己时无额外积分。',
  position: '改变效果去向，分担逆转收益。',
  interactions: [
    "同一作用人叠加反弹，固定按原生 → 复制 → 共生逐层处理；偶数层恢复原效果，各积分层分别按本层反转后的一半计分，先前积分收益不随之后各层翻回，派生分不递归反弹。场内反转初始每层 +0"
      + ".5 分，后续层使先前场内收益改号；三层依次为 +0.5、−0.5、+0.5；各能力的具体反转方式见对应交互说明。",
    "与最终得分平分同时作用时，先平分，再把第一次差值按反弹反转，最后再平分一次；第二次不再反弹或产生收益，全组同分（组内受护甲调整时除外）。"
  ],
  changedVersion: '1007',
  photo: {
    id: 12,
    src: 'assets/animal-photos/skunk.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Striped_Skunk_(Mephitis_mephitis)_02.jpg',
    author: 'Ryan Hodnett',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 50%',
  },
};

// 参数：积分反转分享与场内反转奖励各自沿用原值。
const params = {
  // 给他人反弹时分享本层反转后积分的除数，单位：倍。
  scoreShareDivisor: 2,
  // 每次有效场内反转的初始奖励，单位：分。
  nonScoreReward: 0.5,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['scoreShareDivisor', 'nonScoreReward'], additionalProperties: false,
  properties: { scoreShareDivisor: { type: 'number', minimum: 1 }, nonScoreReward: { type: 'number', minimum: 0 } } };

// 声明：赛前一次，选择本房间一名选手，可选自己。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 1, allowSelf: true, directed: true, field: 'targetId' },
  schema: { type: 'object', required: ['targetId'], additionalProperties: false,
    properties: { targetId: { type: ['string', 'number'], minLength: 1, title: '反弹目标',
      description: '选择一名本房间选手，可以选择自己。', placeholder: '请选择受到反弹作用的选手' } } } };

// 事实：反弹处理已有技能效果，不额外读取事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：发动目标遵循原免疫门禁，每笔反转与派生分享由公共管线处理。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：本人和上帝使用现有赛前声明命令，不新增反弹专用审批。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
];

// 计分：公共反弹算法逐层反转目标效果，保留原层序和奖励规则。
export default defineAnimal({
  catalog, key: 'skunk', archetype: 'declaredInterceptor', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations,
  // 选角：反弹允许上帝与选手同选，不影响首局抽取资格。
  draft: { godCanSharePick: true },
  // 只读归档中已经批准的旧无目标护甲记录；不为新声明提供另一种发动方式。
  records: {
    isArmorSkill(_room, request) { return declarationReview(_room, request)?.status === 'approved' && !request.payload?.targetId; },
  },
  intercept: { slot: 'reflection', target: activation => activation.use?.payload.targetId, apply: applyReflection },
  // 文案与演示：保留原提示函数与文字，不虚构专属演示数据。
  present: { catalogKey: 'skunk', formKey: 'skunk', texts: {
    noTrigger: '反弹：本局没有有效的反转', outsideWindow: '反弹未在有效回合生效',
    reward: ({ delta }) => `反弹分享：${delta > 0 ? '+' : ''}${delta}`,
    finalReward: ({ delta }) => `连锁平分变化的反弹分享：${delta > 0 ? '+' : ''}${delta}`,
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: {
    opening: { judgeGodOrder: 1 },
    declarations({ source, others, shuffle }) {
      return shuffle([...others, source.playerId].filter(Boolean)).map(targetId => ({ targetId }));
    },
  },
});
