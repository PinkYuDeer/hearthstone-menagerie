/** 河豚：实际主体的真实致死触发；名次、淘汰和终点由同一纯投影产生。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyPufferPlacement } from '#server/engine/rules/interactions/puffer-placement.mjs';

export default defineAnimal({
  key: 'pufferfish', archetype: 'passivePlacement', status: 'released',
  uses: ['puffer.input'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'constraint',
    armor: 'none', copy: 'allowed', symbiosis: 'window' },
  params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  present: { catalogKey: 'pufferfish', formKey: null, texts: {
    triggered: ({ gameRound }) => `毒液飞溅：第${gameRound}回合真实被击杀引爆，按即时名次处理；受保护者继续比赛`,
    notTriggered: '毒液飞溅：未记录能力窗口内的真实击杀，本项不触发',
    outsideWindow: '本次死亡不在能力有效窗口内',
    notice: ({ rankingsConflict, awaitingRankings, protectedCount }) => {
      const progress = rankingsConflict ? '名次存在冲突，请裁判核对'
        : awaitingRankings ? '请先登记爆炸前真实即时名次' : '已登记爆炸出局顺序';
      return `河豚已引爆；${progress}，${protectedCount}位受保护选手继续比赛`;
    },
  } },
  placement: { slot: 'placement', apply: applyPufferPlacement },
});
