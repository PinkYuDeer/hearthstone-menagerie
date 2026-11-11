/** 鹦鹉：赛前复制另一名选手的动物能力，获批后授予独立实例，本体不重复计分。
 * 复制者沿所获能力的时机、限次与登记要求，不能复制鹦鹉。
 * 依据：图鉴「复制」、设计 §5.1；最后确认：2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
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
  note: '复制动物公开，具体声明沿用对应动物的可见范围；技能中的“自己”指复制者。',
  position: '灵活偷取别人的专属能力，打乱战局。',
  interactions: [
    '继承动物能力，同原动物一致。',
    '复制后以自己为技能主体，另行声明、独立计次，不继承原持有者的选择和使用记录。',
    '复制本身可选择熊「巨型」的持有者，也不受臭鼬「反弹」影响；实际取得的能力仍按原动物处理免疫与反弹。',
    '复制鼠鼠「偷梁换柱」并与有效原生技能选择同一目标时，目标优先与原生鼠鼠「偷梁换柱」互换；复制者仍采用目标的初始名次积分。',
    '复制鸳鸯「连锁」并绑定原配对任一方时，三人最终得分统一平分，不逐对平均；同一双方不重复领取第 7、8 名奖励。',
    '复制臭鼬「反弹」时，多层固定按原生臭鼬「反弹」→ 鹦鹉「复制」→ 上帝「共生」处理；积分层收益各自独立，场内层先前收益随之后各层反转换号。',
    '复制穿山甲「禁上怪」时，原持有者与复制者不受限制。',
    '复制雄鸡「五德」并达成五德时，计「伪·五德鸡」。',
    '上帝「共生」借用复制时，可复制共生者本人的原动物；仍不能复制鹦鹉，首局从第 9 回合起生效，不追溯此前效果。',
  ],
  changedVersion: '1007',
  photo: {
    id: 7,
    src: 'assets/animal-photos/07.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Ara_ararauna_portrait_Rhodes.jpg',
    author: 'Jebulon',
    license: 'CC0',
    licenseUrl: 'http://creativecommons.org/publicdomain/zero/1.0/deed.en',
    position: '50% 50%',
  },
};

// 参数：复制授予没有独立数值参数。
const params = {};
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：赛前一次选择其他选手；复制的目标与后续能力声明分别保留。
const declare = {
  stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { directed: false, allowSelf: false, count: 1, field: 'targetId' },
  schema: { type: 'object', required: ['targetId'], additionalProperties: false,
    properties: { targetId: { type: ['string', 'number'], minLength: 1, title: '复制目标',
      description: '选择另一名本房间选手复制其动物能力；可以选择熊。', placeholder: '请选择要复制的选手' } } },
};

// 事实：授予读取已保存的复制记录，不额外读取事实。
const uses = [];

// 交互：复制本身不产生效果分，不能被再次复制；共生保留原窗口。
const interactions = {
  targeting: 'bearBlocks', immunity: 'none', reflection: 'none',
  armor: 'none', copy: 'forbidden', symbiosis: 'window',
};

// 登记与核对：复制使用原声明命令，实际所获能力继续使用其自身登记能力。
const registrations = [
  { id: 'copy-declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-copy-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
];

// 计分：本体只授予实例，所有实际计分仍由被复制动物的原规则完成。
export default defineAnimal({
  catalog, key: 'parrot', archetype: 'meta', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations,
  grants({ choice, state, copies }) {
    // 复制保留发动者、共生者与窗口；撤回和重复批准只留下退役实例。
    return copies.map(copy => {
      if (copy.animalKey === 'parrot') throw new RangeError('Parrot cannot copy parrot');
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
