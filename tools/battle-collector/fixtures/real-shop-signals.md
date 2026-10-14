# 真实商店刷新与冻结抽样

`real-shop-refresh.powerlog` 和 `real-shop-freeze.powerlog` 来自本机 `Hearthstone_2026_10_12_20_31_26/Power.log`，分别保留完整 `20:37:47.4372809` 和 `20:39:08.1937116` 的 GameState 历史列表。个人 BattleTag 已替换为 `测试玩家#1000`。没有 PowerTaskList 的动画重复流，也没有补造 CREATE_GAME、回合或旧实体状态。因此需要测试者提供明确的招募视角和 dummy Controller=9，不能从这两段推断整局覆盖完整。

刷新发生在 `TB_BaconShop_8p_Reroll_Button` 的外层 PLAY 中。旧实体移除后新卡先以 `CONTROLLER=1 / ZONE=SETASIDE` 创建，然后转移 `CONTROLLER=9`，SHOW_ENTITY 写出 `ZONE=PLAY`，最后 `ZONE_POSITION` 从 0 变成 1..5。最终报价是：

- 3524 `BG_DEEP_015`，位置 1。
- 3523 `BG31_815`，位置 2。
- 3522 `BG36_369`，位置 3。
- 3521 `BG26_524`，位置 4。
- 3520 `BG36_624`，位置 5，`CARDTYPE=BATTLEGROUND_SPELL`。

这支持以下采集策略：

1. 商店卡片从原始 `CONTROLLER` 标签识别；不能用战斗中已映射成真实对手的 PlayerId。
2. 招募阶段只选 dummy 控制器、PLAY、位置大于 0 的 MINION 或 BATTLEGROUND_SPELL（数字 42）。发现选项与刚创建的 SETASIDE 实体不是已摆出的商店。
3. 一次刷新需要等外层 BLOCK_END 或下一次 DebugPrintOptions/历史列表边界之后再采集稳定快照。在 FULL_ENTITY、控制器转移或中间清空商店时采集会得到部分店铺，必须保留 `partial/coverage_gap` 等覆盖信息。
4. 自动换店、冻结、技能、购买等也改变报价。应根据商店实体变化标记 dirty，在稳定边界采集；不要只对手动刷新采集。
5. 空列表仅说明观测时没有满足归属条件的报价。只有完整初始化和边界证据才能称为真实空店，不应默认为最终结果。

冻结片段包含按钮 `TB_BaconShopLockAll_Button` 的 PLAY，以及 6 张报价逐一 `FROZEN=1`。保留每张牌原始 FROZEN 标签即可；按钮名字自身不区分冻结/解冻，不能仅凭“冻结”文本推断开关方向。战斗阶段 dummy 控制器已复用为对手战场，不能继续当成商店。
