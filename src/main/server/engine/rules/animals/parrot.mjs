/** 鹦鹉：赛前复制另一名选手的动物能力，获批后授予独立实例，本体不重复计分。
 * 复制者沿所获能力的时机、限次与登记要求，不能复制鹦鹉。
 * 依据：图鉴「复制」、设计 §5.1；最后确认：2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 7,
  name: '鹦鹉',
  title: '模仿研习',
  status: '',
  skill: '复制',
  effect: '复制一项技能，改写战局',
  brief: '赛前指定一名玩家，复制其角色技能。',
  when: '赛前申报复制',
  rules: '每局赛前指定一名其他玩家，复制其角色技能，限 1 次；不能复制自己或鹦鹉。复制获批后，按所复制技能的时机申报或生效，沿用其限次、目标限制与登记要求。',
  note: '通常公开复制动物；涉及保密形态时沿用其保密范围。具体声明沿用对应动物的可见范围，技能中的“自己”指复制者。',
  position: '灵活偷取别人的专属能力，打乱战局。',
  interactions: [
    "复制后以自己为主体，另行声明、独立计次，不继承原持有者的选择和使用记录，实际能力沿用其原交互；复制本身可选择免疫保护者且不受反弹。复制「偷梁换柱」与有效原生技能选择同一目标时，目标优先"
      + "与原生技能互换，复制者仍采用目标初始名次积分；复制「连锁」并绑定原配对任一方时三人统一平分，不逐对平均，同一双方不重复领取第 7、8 名奖励。",
    "复制「反弹」多层固定按原生 → 复制 → 共生处理，积分层收益独立，场内先前收益随后续反转换号；复制「禁上怪」时原持有者与复制者不受限制；复制「五德」并达成五德计「伪·五德鸡」。共生借"
      + "用复制可复制共生者本人的原能力，仍不可复制本复制能力；首局从第 9 回合起生效、不追溯此前效果。"
  ],
  changedVersion: '1007',
  photo: {
    id: 7,
    src: 'assets/animal-photos/parrot.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Ara_ararauna_portrait_Rhodes.jpg',
    author: 'Jebulon',
    license: 'CC0',
    licenseUrl: 'http://creativecommons.org/publicdomain/zero/1.0/deed.en',
    position: '50% 50%',
  },
};

// 参数：复制授予没有独立数值参数。
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：赛前一次选择其他选手；复制的目标与后续能力声明分别保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = {
  stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { directed: false, allowSelf: false, count: 1, field: 'targetId' },
  schema: { type: 'object', required: ['targetId'], additionalProperties: false,
    properties: { targetId: { type: ['string', 'number'], minLength: 1, title: '复制目标',
      description: '选择另一名本房间选手复制其动物能力；可以选择熊。', placeholder: '请选择要复制的选手' } } },
};

// 事实：授予读取已保存的复制记录，不额外读取事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：复制本身不产生效果分，不能被再次复制；共生保留原窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = {
  targeting: 'bearBlocks', immunity: 'none', reflection: 'none',
  armor: 'none', copy: 'forbidden', symbiosis: 'window',
};

// 登记与核对：复制使用原声明命令，实际所获能力继续使用其自身登记能力。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'copy-declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-copy-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
];

// 计分：本体只授予实例，所有实际计分仍由被复制动物的原规则完成。
export default defineAnimal({
  catalog, key: 'parrot', archetype: 'meta', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations, copyProvider: true,
  grants({ choice, state, copies }) {
    // 复制保留发动者、共生者与窗口；撤回和重复批准只留下退役实例。
    return copies.map(copy => {
      return {
        animalKey: copy.animalKey, owner: choice.owner, subject: choice.subject,
        origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy',
        state: copy.current ? state : 'revoked', grantWindow: choice.window, sourceUseId: copy.useId,
      };
    });
  },
  // 文案与演示：沿用原表单名；没有额外提示或演示数据。
  present: { catalogKey: 'parrot', formKey: 'copy', texts: {} },
});
