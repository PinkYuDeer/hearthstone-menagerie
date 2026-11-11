/** 乌龟：玄甲回响使动物技能加分减半、扣分免疫，基础名次分与裁判修正不变。
 * 先按原交互顺序处理技能效果，再由护甲算法调整作用于自己的分数。
 * 依据：图鉴「玄甲回响」、架构 §6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyArmor } from '#server/engine/rules/interactions/armor.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
const catalog = {
  id: 5,
  name: '乌龟',
  title: '玄甲回响',
  status: '',
  skill: '玄甲回响',
  effect: '玄甲护体，额外加分减半',
  brief: '动物技能加分减半，动物技能扣分免疫。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效。作用于你的动物技能额外加分减半，动物技能扣分免疫；基础名次积分与裁判修正不受影响。',
  note: '先计算实际技能分，再将加分减半；扣分不计入结算。',
  position: '玄甲护身，化解惩罚并稳住收益。',
  interactions: [
    '臭鼬「反弹」覆盖作用于你的积分时，先反转正负再按玄甲结算：原负分反转后，你加一半，该效果的施加者加同额的一半；原正分反转后，你免疫扣分，施加者仍扣一半。',
    '原生乌龟与通过鹦鹉「复制」取得本技能的玩家，从开局起生效；首局上帝「共生」借用本技能，仍从第 9 回合起生效。',
  ],
  changedVersion: '1007',
  photo: {
    id: 5,
    src: 'assets/animal-photos/05.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Mauremys_reevesi_(2).jpg',
    author: 'Dinkun Chen',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '75% 50%',
  },
};

// 参数：额外技能加分使用固定除数，扣分免疫由公共护甲算法处理。
const params = {
  // 作用于主体的额外技能加分除数，单位：倍。
  bonusDivisor: 2,
};
const paramsSchema = { type: 'object', required: ['bonusDivisor'], additionalProperties: false,
  properties: { bonusDivisor: { type: 'number', minimum: 1 } } };

// 声明：自动生效，不接受发动申请、次数或目标。
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：护甲只调整已有技能效果，不额外读取事实。
const uses = [];

// 交互：护甲保护本身不再被免疫、反弹或护甲二次处理。
const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window' };

// 登记与核对：纯被动护甲没有专属登记，不伪造技能申请。
const registrations = [];

// 计分：公共护甲算法将正技能分除以原除数，负技能分归零。
export default defineAnimal({
  catalog, key: 'turtle', archetype: 'auraInterceptor', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations,
  intercept: { slot: 'armor', target: activation => activation.instance.subject, apply: applyArmor },
  // 文案与演示：保留原提示，无专属演示数据。
  present: { catalogKey: 'turtle', formKey: null, texts: {
    noTrigger: '玄甲回响：本局没有需要调整的技能分', outsideWindow: '玄甲回响未在有效回合生效',
  } },
});
