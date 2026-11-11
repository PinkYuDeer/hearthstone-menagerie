/** 鹦鹉：获批复制授予独立能力实例，本体不重复计分。
 * 来源：图鉴“复制”、设计§5.1；最后确认2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';

export default defineAnimal({
  catalog: { id: 7, name: '鹦鹉' },
  key: 'parrot', archetype: 'meta', status: 'released', uses: [],
  params: {},
  paramsSchema: { type: 'object', additionalProperties: false },
  declare: {
    stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { directed: false, allowSelf: false, count: 1, field: 'targetId' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: ['string', 'number'], minLength: 1, title: '复制目标',
        description: '选择另一名本房间选手复制其动物能力；可以选择熊。', placeholder: '请选择要复制的选手' } } },
  },
  interactions: {
    targeting: 'bearBlocks', immunity: 'none', reflection: 'none',
    armor: 'none', copy: 'forbidden', symbiosis: 'window',
  },
  present: { catalogKey: 'parrot', formKey: 'copy', texts: {} },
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
});
