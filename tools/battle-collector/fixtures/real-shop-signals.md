# 商店片段

- real-shop-refresh 与 real-shop-freeze 为脱敏 GameState 实采片段；无完整开局、回合或旧实体状态，测试须显式提供招募视角和 dummy Controller=9。
- 商店按原始 CONTROLLER、PLAY、正位置及 MINION/BATTLEGROUND_SPELL 识别；发现候选与 SETASIDE 不算报价。
- 刷新须等外层 BLOCK_END 或下一稳定历史边界，不能在实体创建、控制器转移或清空中途采完整快照。
- 商店实体变化标记 dirty，自动换店、技能和购买也须更新，不仅监听手动刷新。
- 空列表只代表当时未见匹配报价；完整初始化与稳定边界齐备才可认定空店。
- 冻结方向只认每张牌 FROZEN 标签，按钮名称或 PLAY 不能单独证明方向。
- 战斗时 dummy 控制器可能复用为对手战场，不再作为商店。
- 刷新片段稳定报价按位置为 BG_DEEP_015、BG31_815、BG36_369、BG26_524、BG36_624，最后一张为酒馆法术。
