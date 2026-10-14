`replay-battle.powerlog` 是 2026-10-12 实际 Power.log 的连续战斗片段，共 127 行。来源为本机完整回放记录 `work/board-replay-fix-20261012/raw.jsonl` 的零基索引 7834–7960。仅替换玩家 BattleTag 与 `entityName` 显示名；保留实体 ID、卡牌 ID、标签、块嵌套、时间及原始顺序。

该片段开始于一场已经进行中的战斗，不含 CREATE_GAME、初始双方阵容或实体 429、655 的完整创建属性，因此不能当成完整对局，也不能根据片段自行补齐缺失属性。它包含 12 个完整 BLOCK_START/BLOCK_END 块，可验证以下观察顺序：

- 第 1 行 ATTACK 的 Target=0；第 3、4 行随后声明攻击者 429、目标 655。
- 第 20 行 META DAMAGE=2，第 24 行目标 655 的累计 DAMAGE=2。
- 第 34 行攻击者 429 的 DIVINE_SHIELD 变为 0，第 36 行 META DAMAGE=0；不能把 PREDAMAGE=2 当成此随从实际扣血。
- 第 70 行实体 655 的 ZONE 变为 GRAVEYARD。
- 第 82 行创建实体 680，CardID=BG25_001；随后 HEALTH=1、CREATOR=655、HAS_BEEN_REBORN=1，支持复生观察。

127 行时间戳全部为 `19:20:28.4053034`。播放器必须以事件 sequence/日志行顺序推进；日志时间不足以恢复真实动画时长。

可恢复的内容包括已观察攻击目标、属性变化、破盾、死亡、复生/召唤、卡牌变形与揭示、触发块顺序。TRIGGER 本身不代表亡语；EffectCardId 在该日志里经常是 CLR 类型名 `System.Collections.Generic.List`，不能当成效果卡牌 ID。伤害 META 与累计 DAMAGE 标签需分别保留。

无法从这些观察完整恢复游戏动画、音效、镜头、服务器随机种子、未公开选项或其他玩家的隐藏手牌与操作。应播放已记录结果，不能重新执行规则来猜测原局。
