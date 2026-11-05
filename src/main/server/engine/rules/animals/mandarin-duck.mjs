/** 鸳鸯：图鉴连锁。真实绑定去重，先苦命奖励，再按连通组一次平均。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { emitSharing, applySharing } from '#server/engine/rules/interactions/sharing.mjs';

const params = { unluckyRanks: [7, 8], unluckyReward: 1 };
export default defineAnimal({
  key: 'mandarin-duck', status: 'released', archetype: 'finalizer',
  uses: ['placement.final', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { unluckyRanks: { type: 'array', items: { type: 'integer', minimum: 1 } }, unluckyReward: { type: 'number' } } },
  declare: { targets: { count: 1, allowSelf: false, directed: false },
    schema: { type: 'object', required: ['targetId'], properties: { targetId: { type: 'string' } }, additionalProperties: false } },
  present: { catalogKey: 'mandarin-duck', formKey: 'duck_declaration', inactiveNoticeKeys: ['boundSelf'], texts: {
    unlucky: '连锁：真实绑定双方分别第7、8名，先各获得苦命鸳鸯奖励',
    shared: ({ average }) => `连锁：相连成员统一平均为${average}分`,
    boundSelf: '连锁：预先指定目标后来成为共生者，本次不生效',
    outsideWindow: '连锁：终局不在本次能力有效窗口内',
  } },
  emit: emitSharing,
  finalize: { slot: 'share', apply: applySharing },
});
