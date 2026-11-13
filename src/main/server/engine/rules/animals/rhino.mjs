/** 犀牛：整局禁止非能力持有者叠甲，初始护甲与免死效果不受影响，不产生技能分。
 * 原生、复制与共生按实际授予窗口豁免；反弹将豁免和禁止互换，熊仍免疫。
 * 依据：主站 7be6c54e 图鉴与规则 1107；最后确认：2026-11-13。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { CONSTRAINT_INTERACTIONS, continuousConstraints } from '#server/engine/rules/shared/constraint-animal.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { archivedGlobalConstraint } from '#server/engine/rules/shared/archived-constraint.mjs';

// 图鉴：原样保留主站公开字段与照片署名，仅将照片路径改为稳定键。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 30,
  name: '犀牛',
  emoji: '🦏',
  title: '厚皮重甲',
  status: '新角色',
  skill: '铁皮铁甲',
  effect: '无人装甲',
  brief: '这身厚皮可不是谁都有的。本局只有你能叠甲，其他人的初始护甲照常保留。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效，整局有效，裁判开局提醒全场。除你之外，其他选手本局不能增加护甲（叠甲）；开局英雄初始护甲不受影响，寒冰屏障等免死效果不算叠甲。违规由裁判按场内限制修正，本技能不产生动物技能分。',
  note: '进入对局后由裁判确认已提醒全场，再自动生效；相关选手确认收到。',
  position: '无人装甲。',
  interactions: [
    "反弹作用于受限者时豁免叠甲限制，作用于本能力实际持有者（包括复制、共生）时则与其他人一样不能叠甲；每次有效场内反转 +0.5，偶数层恢复并按既有规则改号。",
    "复制取得铁皮铁甲时，原持有者与复制者都可叠甲，其余人受限；首局共生从第 9 回合起豁免共生者并限制其余人，英雄初始护甲比较不受影响。"
  ],
  changedVersion: '1107',
  photo: {
    id: 30,
    src: 'assets/animal-photos/rhino.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Indian_rhinoceros_(Rhinoceros_unicornis)_1.jpg',
    author: 'Charles J. Sharp',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 45%',
  },
};

// 参数：没有叠甲数值或计分参数，初始护甲不进入本能力判定。
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：开局自动生效，不接受主动申请、次数或目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：只有真实终局、人工执行凭据及已经到达的回合，绝不虚构叠甲采集事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实终局关闭整局限制的执行窗口。
  'game.terminal',
  // 唯一执行依据是当前语义摘要绑定的人工确认，不以通知或初甲代替。
  'execution.confirmed',
  // 反弹豁免仅在真实回合到达后产生非计分反弹收益。
  'game.clock',
];

// 交互：禁止和豁免互为反射逆，豁免不要求主动叠甲。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = CONSTRAINT_INTERACTIONS;
/** @satisfies {import('../declaration-types.js').ConstraintDefinition['compliance']} */
const compliance = { fact: 'execution.confirmed', check: value => value.confirmed === true ? 'satisfied' : 'unknown' };
/** @satisfies {import('../declaration-types.js').AnimalDefinition['constraints']} */
const constraints = [
  defineConstraint({ rule: 'armor.noGain', onReflect: { inverse: 'armor.gainExempt' }, compliance, exceptions: [], params: {},
    penalty: { requirement: 'do_not_gain_armor', delta: -3 }, notice: '本局不得增加护甲（初始护甲、免死效果除外）' }),
  defineConstraint({ rule: 'armor.gainExempt', onReflect: { inverse: 'armor.noGain' }, compliance, exceptions: [], params: {},
    penalty: { requirement: 'armor_gain_exempt', delta: -3 }, notice: '反弹豁免叠甲限制', exempt: true }),
];

// 登记与核对：使用现有通知、知晓和人工执行命令，不新增不存在的护甲事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'notify', kind: 'execution', actors: ['judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'notify_skill' },
  { id: 'acknowledge', kind: 'execution', actors: ['audience'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'acknowledge_skill_collaboration' },
  { id: 'notification-confirm', kind: 'execution', actors: ['owner', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'confirm_skill_notification' },
  { id: 'execution-confirm', kind: 'execution', actors: ['audience', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'complete_skill_collaboration' },
];

// 持有者窗口：合并同能力实际有效的原生、复制和共生授予，避免首局第九回合豁免追溯。
function holderWindows(activation, ctx, playerId) {
  const windows = [];
  for (let gameRound = activation.window.from; gameRound <= activation.window.until; gameRound++) {
    const holder = animalHolderIds(ctx.instances, 'rhino', gameRound).has(playerId);
    const previous = windows.at(-1);
    if (previous?.holder === holder) previous.throughRound = gameRound;
    else windows.push({ fromRound: gameRound, throughRound: gameRound, holder });
  }
  return windows;
}

// 计分：沿公共整局限制切片，仅在持有者奇数层反弹时发出豁免逆规则，最终变成本人禁止。
function emit(activation, ctx) {
  const windows = new Map(ctx.players.map(player => [player.id, holderWindows(activation, ctx, player.id)]));
  const emission = continuousConstraints(activation, ctx, 'armor.noGain', ctx.players.map(player => player.id));
  const effects = emission.effects.flatMap(effect => windows.get(effect.recipient).flatMap(window => {
    const fromRound = Math.max(effect.window.fromRound, window.fromRound);
    const throughRound = Math.min(effect.window.throughRound, window.throughRound);
    if (fromRound > throughRound) return [];
    if (window.holder) {
      const reflection = ctx.interactions.reflectionLayers(effect.recipient, fromRound);
      if (reflection.state !== 'known' || reflection.value.length % 2 === 0) return [];
    }
    const noticeThrough = Math.min(effect.notificationWindow.throughRound ?? activation.window.until, window.throughRound);
    return [{ ...effect, rule: window.holder ? 'armor.gainExempt' : effect.rule,
      key: `${effect.key}:holder-window:${fromRound}:${throughRound}`, round: fromRound,
      window: { fromRound, throughRound }, notificationWindow: {
        fromRound: Math.max(effect.notificationWindow.fromRound, window.fromRound),
        throughRound: noticeThrough === activation.window.until ? null : noticeThrough,
      } }];
  }));
  return { effects, needs: emission.needs };
}

export default defineAnimal({
  key: 'rhino', status: 'released', archetype: 'entryConstraint', activation: { kind: 'passive' }, catalog,
  params, paramsSchema, declare, uses, interactions, registrations, constraints,
  records: {
    preparation() { return false; },
    prepareEffect(room, _request, context) {
      const { deriveGrants, effectRound } = context;
      return archivedGlobalConstraint(room, context, {
        exemptPlayerIds: [...animalHolderIds(deriveGrants(room), 'rhino', effectRound)],
        label: ({ effectRound, protection }) => `${effectRound > 1 ? `第 ${effectRound} 回合起，` : '本局'}`
          + `除犀牛持有者外，全场其他选手不能增加护甲${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
        flipped: '可以叠甲',
        exemptFlipped: names => `${names.join('、')} 受臭鼬反弹，本人也不能叠甲`,
      });
    },
  },
  execution: { rules: constraints.map(row => row.rule), mode: 'two_step', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'global', omitWithoutTargets: true } },
  emit,
  // 文案与演示：被动能力无需声明表单；公开图鉴说明初甲、免死与反弹边界。
  present: { catalogKey: 'rhino', formKey: null, texts: {
    'armor.noGain': '铁皮铁甲：不得增加护甲，开局英雄初始护甲与免死效果除外',
    'armor.gainExempt': '铁皮铁甲：反弹豁免叠甲限制，不要求叠甲',
    outsideWindow: '铁皮铁甲尚未进入有效窗口',
  } },
});
