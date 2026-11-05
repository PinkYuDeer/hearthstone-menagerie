import { immutable } from '#server/engine/rules/shared/immutable.mjs';

/** 唯一事实时间表。回合结束不代表本局结束；没有战斗也可淘汰或终局。
 * 来源：发布计划 R1.5 第二部分，用户确认于 2026-11-05。 */
export const FACT_TIMEPOINTS = immutable({
  gameStart: { lifecycle: 'game', label: '本局开局', meaning: '本局开始时的初始状态' },
  elimination: { lifecycle: 'game', label: '选手淘汰', meaning: '实际死亡或退出，不要求发生战斗' },
  gameEnd: { lifecycle: 'game', label: '本局终局', meaning: '本局结束；独立于最后一场战斗' },
  effectWindow: { lifecycle: 'game', label: '效果窗口结束', meaning: '声明的观察或执行窗口已闭合' },
  recruitStart: { lifecycle: 'round', label: '招募开始', meaning: '本回合开始的原子状态，并确认上一回合结果' },
  recruit: { lifecycle: 'round', label: '招募中', meaning: '招募期间实际发生的事件或观察' },
  combatStart: { lifecycle: 'round', label: '战斗开始', meaning: '锁定实际对位、阵容及酒馆等级' },
  combatResult: { lifecycle: 'round', label: '战斗结果', meaning: '本次战斗的胜负、结束护甲、击杀及被击杀' },
});

export function factTimepoint(boundary, lifecycle) {
  const point = FACT_TIMEPOINTS[boundary];
  if (!point || lifecycle !== undefined && point.lifecycle !== lifecycle)
    throw new TypeError('Fact requires a registered timepoint and matching lifecycle');
  return point;
}
