/** 变色龙：选角后锁定三只候选，经裁判确认取得其中一只的完整能力，本局出场身份仍为变色龙。
 * 原生、复制与共生沿用所选动物的声明、登记和结算，不另设伪装评分。
 * 依据：主站版本7be6c54e的图鉴1107与伪装、技能实现；最后确认：2026-11-13。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';

// 图鉴：原样保留主站 34 号的全部文案与署名，只把照片路径改为稳定键。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 34,
  name: '变色龙',
  emoji: '🦎',
  title: '千面伪装者',
  status: '新角色',
  skill: '伪装',
  effect: '猜猜我这次是谁？',
  brief: '全动物池随机给你三选一，披上新身份，连技能一起学走。先替自己保个密，结算时再揭晓。',
  when: '赛前申报（选角后三选一变身）',
  rules: '八人选角完成后、赛前申报前，服务器从全部动物（变色龙除外，无视 BAN、可与已选重复）随机抽 3 只，结果锁定，刷新、重连不重投。'
    + '你从中选一只变身，完全取得其技能，沿用其时机、目标、限次与登记，按原生动物结算。'
    + '变身仅你和裁判可见，结算时公开；所选动物的效果触发可能让全场提前知道。本局计为「变色龙」出场。',
  note: '选角完成后在本人页面三选一并由裁判确认；之后按所选动物正常申报与登记。',
  position: '你看到的我，未必是我。',
  interactions: [
    "复制本能力时直接取得已确认的变身动物；共生可以借用伪装（含首局），自行三选一变身，首局效果仍从第 9 回合起；变身过程不参与反弹，后续按变身后能力处理。",
    "变身取得「五德」时，达成五德计「伪·五德鸡」，第 8 名出局照常计「八面落尘」。"
  ],
  changedVersion: '1107',
  photo: {
    id: 34,
    src: 'assets/animal-photos/chameleon.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Blue-nosed_chameleon_(Calumma_linotum)_male_Montagne_d%E2%80%99Ambre.jpg',
    author: 'Charles J. Sharp',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 50%',
  },
};

// 参数：伪装不产生数值参数；三选一数量属于共享选择策略，而非计分参数。
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：仅描述 meta 的赛前入口；真实技能声明在共享选择器解析后使用所选动物的契约。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = {
  stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 0, allowSelf: false, directed: false },
  schema: { type: 'object', additionalProperties: false, properties: {} },
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['selection']} */
const selection = { count: 3, excludeSelf: true, ignoreBans: true };

// 事实：候选和确认记录由通用命令持久化；伪装本身不读取战斗或计分事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：变身不作用于他人，也不参与反弹或评分；实际能力的交互由确认形态接管。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = {
  targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window',
};

// 登记与核对：锁定一次候选、本人提议、裁判确认，全部复用共享选择命令。
/** @satisfies {import('../declaration-types.js').Schema['properties']} */
const ownerField = { ownerId: { type: 'string', minLength: 1 } };
/** @satisfies {import('../declaration-types.js').Schema['properties']} */
const choiceField = { animalKey: { type: 'string' } };
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'prepare-choice', kind: 'execution', actors: ['owner', 'judge'], phases: ['pregame'],
    command: 'prepare_animal_choice', visibility: 'owner_private',
    schema: { type: 'object', additionalProperties: false, properties: ownerField } },
  { id: 'choose-form', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'choose_animal_form', visibility: 'owner_private',
    schema: { type: 'object', required: ['animalKey'], additionalProperties: false,
      properties: { ...ownerField, ...choiceField } } },
  { id: 'confirm-form', kind: 'review', actors: ['judge'], phases: ['pregame'],
    command: 'confirm_animal_form', visibility: 'judge',
    schema: { type: 'object', required: ['ownerId'], additionalProperties: false,
      properties: { ...ownerField, ...choiceField } } },
];

// 授予：共享选择器已将选择替换成确认形态；本体不叠加实例、声明或评分壳。
export default defineAnimal({
  key: 'chameleon', status: 'released', archetype: 'meta', catalog,
  params, paramsSchema, declare, selection, uses, interactions, registrations,
  grants() {
    return [];
  },
  // 文案与演示：保留伪装入口标识，真实能力的表单与提示使用确认形态的定义。
  present: { catalogKey: 'chameleon', formKey: 'animal_choice', texts: {} },
});
