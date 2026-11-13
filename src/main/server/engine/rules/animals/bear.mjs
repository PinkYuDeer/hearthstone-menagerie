/** 熊：巨型免疫所有作用于自己的动物技能，真实战斗事实仍照常登记。
 * 被动保护只作用于能力有效窗口，不追溯生效前效果。
 * 依据：图鉴「巨型」、架构 §6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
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
    "爆炸时，巨型使受保护者免疫并幸存；多名幸存者继续比赛，按后续实际名次结算，不直接列为第 1 名。「连锁」「投毒」「窃取」「反弹」等不能选择受巨型保护者为技能作用目标，「团宠」技能分亦被"
      + "免疫。",
    "复制仍可选择巨型持有者取得本能力；名次竞猜与真实战斗、按真实名次命中的记录仍可保留，但受保护者不产生命中的技能分；共生保护不追溯生效前效果。"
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
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：自动生效，不接受发动申请、次数或目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：免疫处理既有技能效果，不额外读取事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：保护本身不再参与免疫、反弹或护甲；复制与共生沿原窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window' };

// 登记与核对：纯被动免疫没有专属登记，不伪造技能申请。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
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
