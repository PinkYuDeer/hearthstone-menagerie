# 战斗回放片段

- replay-battle 为 127 行连续实采战斗片段，仅替换显示名，保留实体、卡牌、标签、块嵌套、时间与顺序。
- 片段从战斗中途开始，无开局和实体429/655完整初始属性，不得补成完整对局。
- 首行 ATTACK Target=0，后续 PROPOSED_DEFENDER 确认429攻击655。
- META DAMAGE=2 与目标累计 DAMAGE=2 分别保留；429失去圣盾后 META DAMAGE=0，PREDAMAGE=2 不能算实际扣血。
- 655进入 GRAVEYARD；680以 BG25_001、HEALTH=1、CREATOR=655、HAS_BEEN_REBORN=1 创建，支持复生观察。
- 全片时间戳相同，播放按 sequence/行序，不能恢复真实动画时长。
- TRIGGER 不单独证明亡语，CLR 类型名 EffectCardId 不能当作卡牌 ID。
- 仅播放已观测结果，不重跑规则猜原局，不恢复隐藏手牌、操作、音效、镜头或随机种子。
