/** 鹦鹉：获批复制授予独立能力实例，本体不重复计分。
 * 来源：图鉴“复制”、设计§5.1；最后确认2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';

export default defineAnimal({
  key: 'parrot', archetype: 'meta', status: 'released', uses: [],
  params: {},
  paramsSchema: { type: 'object', additionalProperties: false },
  declare: {
    stages: ['pre'], charges: 1,
    targets: { directed: true, allowSelf: false, count: 1 },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: ['string', 'number'] } } },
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
