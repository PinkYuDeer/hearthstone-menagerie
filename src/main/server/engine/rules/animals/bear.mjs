/** 熊：巨型免疫所有作用于自己的动物技能，真实战斗事实仍照常登记。
 * 被动保护只作用于能力有效窗口，不追溯生效前效果。
 * 依据：图鉴「巨型」、架构 §6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
const catalog = {
  id: 11,
  name: '熊',
  title: '钢筋铁骨',
  status: '',
  skill: '巨型',
  effect: '熊不可撼动，技能全免疫',
  brief: '免疫动物技能，也不能成为技能效果目标。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效。免疫所有作用于自己的动物技能，包括场内限制、技能加分和扣分；不能被选择为技能效果的作用目标。',
  note: '免疫只影响技能效果，真实战斗记录仍如实登记。',
  position: '无视干扰，稳定上分。',
  interactions: [
    '河豚「毒液飞溅」爆炸时，巨型使受保护者免疫爆炸并幸存；有多名幸存者时继续比赛，按后续实际名次结算，不直接列为第 1 名。',
    '鸳鸯「连锁」、蜘蛛「投毒」、黄鼠狼「窃取」、臭鼬「反弹」等不能选择受巨型保护的玩家为作用目标；熊猫「团宠」造成的积分变化也会被免疫。',
    '鹦鹉「复制」仍可选择熊取得巨型；猴子「火眼金睛」可以竞猜熊的名次，裁判也可如实登记熊的战斗事实。',
    '蝮蛇「毒液」按指定回合的真实名次命中熊时，保留命中事实，但不产生技能分。',
    '上帝「共生」借用巨型时，按该技能的生效时点保护共生者，此前已经发生的效果不追溯。',
  ],
  changedVersion: '1007',
  photo: {
    id: 11,
    src: 'assets/animal-photos/bear.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Ursus_arctos_-_Norway.jpg',
    author: 'Taral Jansen/Soldatnytt',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0',
    position: '50% 15%',
  },
};

// 参数：巨型没有独立数值参数。
const params = {};
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：自动生效，不接受发动申请、次数或目标。
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：免疫处理既有技能效果，不额外读取事实。
const uses = [];

// 交互：保护本身不再参与免疫、反弹或护甲；复制与共生沿原窗口。
const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window' };

// 登记与核对：纯被动免疫没有专属登记，不伪造技能申请。
const registrations = [];

// 计分：不产生技能分；由公共免疫算法处理指向技能主体的效果。
export default defineAnimal({
  catalog, key: 'bear', archetype: 'auraInterceptor', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations,
  intercept: { slot: 'immunity', target: activation => activation.instance.subject, apply: applyImmunity },
  // 文案与演示：保留原提示，无专属演示数据。
  present: { catalogKey: 'bear', formKey: null, texts: {
    noTrigger: '巨型：本局没有需要免疫的技能效果', outsideWindow: '巨型未在有效回合生效',
  } },
});
