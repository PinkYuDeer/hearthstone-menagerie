# 单视角观测其他玩家随从类型：hsai 与示例项目调查

日期：2026-11-02（America/New_York）。需求为调查读取方法，本轮不实施采集或发布。

## 结论

如果“随从类型”指游戏榜单上的“野兽 4／混编战团”，单视角客户端有独立的逐玩家种族摘要缓存。HsAiAssistant 直接读取此缓存，不通过随从实体逐张统计。读取机制本身不依赖先交战；未交战玩家的缓存是否已到达，仍需单视角实测。

这证明了读取路径与数据含义；本轮没有运行插件或读取游戏进程，不能据此宣称真实普通局、私人房间和双打都已实测八人覆盖，也不能保证缓存实时对应招募中的当前阵容。该路径不提供每张随从的 cardId、身材或完整阵容。

当前正式内测尚未接入原生种族摘要内存路径。现有“随从类型”来自日志开战阵容推导，不能把已经接入的八人公开战斗历史当作八人种族摘要。

## 新版样本与复查范围

本轮重新反编译磁盘上的当前文件，没有直接沿用 10-23 的旧 DLL 结论。

- `C:/Users/pinky/AppData/Roaming/HearthstoneDeckTracker/Plugins/HsAiAssistant.dll`：SHA256 `0FDD0A46DB5686852D759C3346C67287B5D3E0D294F5467C4046C2CB58E113EC`。
- `C:/Program Files (x86)/Hearthstone/Hearthstone_Data/Managed/Assembly-CSharp.dll`：SHA256 `2408C5EAE3D5AB083B8B290A7278147159E79A3C6E72E1D922EF44028ED16AFB`。
- 同目录 `blizzard.bgsclient.dll`：SHA256 `457BA351F6373C9B9E2F14ACCDD87360832AD82A1278A9914025AB9AC7AFC67D`。
- 新导出和指纹索引保存于共享 `zoo-work/evidence/single-view-warband-20261102/`；不提交第三方反编译源码。

## hsai 如何读取

新导出 `hsai-ab.cs:60` 使用 `Scry.connect(processId)` 建立 MonoScry，`:76` 获取 MonoImage。`hsai-aa.cs:1271` 的 `ao()` 是 GetBattlegroundsInfo 入口：

1. `:1287` 定位 `PlayerLeaderboardManager.s_instance`。
2. `:1481` 的 `ReadPlayerTiles` 先读旧布局 `m_playerTiles._items`；异常时枚举 `m_teams._items → m_playerLeaderboardCards._items`。当前游戏本身使用 `m_teams`，这不只是双打分支。
3. `:1242` 从每个头像英雄实体的 tags 查 tag 30（PLAYER_ID），关联对应玩家。英雄卡 ID、显示名和排行位置不能代替 PlayerID。
4. `:1558` 的 `GetRaceCounts` 读取 `playerTile.m_overlay.m_raceCounts`，另有直连 `playerTile.m_raceCounts` 的兼容分支。
5. `:1346` 起按 Map 的 `count / keySlots / valueSlots` 读取种族枚举与数量，写入 `raNus`。这份 Map 可以包含多个种族计数，原生面板再从中选择摘要。
6. `:1340` 还读取近期战斗面板的 `m_singleTribeWithCountName.m_Text` 和 `m_singleTribeWithCountNumber.m_Text`，填入 `tribeName / tribeCount`。

应复用数据路径并独立实现。hsai 的循环、默认值、UI 文本与缓存策略不应原样照搬。

## 为什么单视角有其他人的类型

当前游戏程序集的实际链路是：

```text
PlayerRealTimeBattlefieldRaces（packet 36，PlayerId + Races[Race, Count]）
  → Gameplay.OnPlayerRealTimeBattlefieldRaces
  → PlayerLeaderboardManager.UpdatePlayerRaces
  → 按 PlayerId 找到 PlayerLeaderboardCard
  → PlayerLeaderboardPlayerOverlay.UpdateRacesCount
  → m_raceCounts（清空后覆盖）
  → PlayerLeaderboardRecentCombatsPanel.SetRaces（显示原生摘要）
```

本轮新导出的证据位置：

- `game-player-races-packet.cs:6`、`game-race-count.cs:5`：消息只有 PlayerId 和种族计数，没有回合号、卡牌列表或独立随从总数。
- `game-gameplay.cs:870`：收到消息后直接交给榜单管理器；此回调不限制为当前交战对手。
- `game-leaderboard-manager.cs:888`、`:975`：遍历榜单成员按 PLAYER_ID 定位，再更新对应头像；头像未就绪则写 `m_pendingRaceCountUpdates`。仅据字段存在不能假定待处理缓存已展示或足够新鲜。
- `game-leaderboard-team.cs:65`、`:87`、`:200`：当前布局含 `m_playerLeaderboardCards`；实际初始化成员通过 `m_teamMembers[].Entry` 关联。新读取器要过滤未初始化槽位，按 List 实际长度读取，不能把 `_items` 容量当玩家数。
- `game-leaderboard-card.cs:133`：转发到 Overlay。
- `game-leaderboard-overlay.cs:1400`：收到 Races 后覆盖 `m_raceCounts`，并标记 UI 待更新；读取原始 Map 不依赖先悬停该玩家。
- `game-recent-combats.cs:213`：原生 SetRaces 的完整显示规则。

因此，来源是客户端为榜单持有的各玩家摘要。静态实现支持读取其他玩家缓存，但服务端实际发给某种模式的玩家范围及发送时机仍需要真实样本确认。packet 名中的 RealTime 不能作为“每次买卖后立即更新”的证据。packet 31 是本局可用种族，语义不同。

## 必须保留的语义边界

- 原生显示会把 ALL 数量加入具体种族候选；唯一最高显示种族和数量；并列或仅 ALL 的正数情况启用无数量分支；全零隐藏摘要。不要给混编或未读取状态伪造数量。
- 无数量分支只隐藏 with-count 控件，不清空它的旧文字。只读 hsai 的 `tribeName / tribeCount` 可能读到陈旧值。优先读原始 Map 并严格复现原生分支，或同时核对控件实际活动分支。
- hsai 在 `hsai-aa.cs:1349` 将各族数量求和并封顶 7，作为 `minionCount`；`hsai-leaderboard.cs:1299` 显示“共 N”。这是插件推导值，双种族、ALL 和无种族会影响总和，不能当原生随从总数。
- Map 没有来源回合或服务端更新时间。采样时间只能说明本机何时读到它；数值不变也不能证明没有新消息。没有时序证据前，不能标“本回合阵容”或固定“上一回合”。
- 玩家使用 gameUuid + PlayerID 关联，再以精确账号 hi/lo 对应网站席位；榜单会排序，不能复用数组索引作为身份。切局清空，缺字段返回未知。

## 其他示例项目的区别

- HDT 本机源码 commit `3e4ba05`：`work/research-hdt/Hearthstone Deck Tracker/Hearthstone/BattlegroundsBoardState.cs:19` 只克隆当前实际对手的场上随从，`:33` 按玩家保存 LastKnownBoardState 和回合。悬停其他人读取的是先前交战快照。
- HSTracker 本机源码 commit `58643b0`：`work/research-hstracker/HSTracker/Hearthstone/BattlegroundsBoardState.swift:20` 使用同类历史缓存，不能证明 Mac 已有全员原生种族读取。
- HearthMirror：`work/research-hdt-user/mirror-decompiled/HearthMirror/Reflection.cs:3127` 读取当前 opposing PlayZone；`:3600` 的队友接口读取 TeammateBoardViewer。二者都不能外推成其他七人的当前完整阵容。
- BgTool：`work/research-bgtool/decompiled/BgTool/HearthMirrorClient.cs:176` 的 FetchLobbyPlayers 调用 GetBattlegroundsLobbyInfo，仅使用账号、英雄等名单信息。已核对路径未发现 hsai 同等的种族 Map 读取。

上述 `work/` 路径均以共享 `zoo-work/workspaces/动物园里有什么/` 为根。

## 现有伴侣的具体缺口

以下路径以正式内测工作区为根：

- `tools/battle-collector/src/Zoo.Collector.IdentityBridge/Program.cs:387` 调 PublicCombatCacheReader；`PublicCombatCacheReader.cs:79` 读取 `m_combatHistory`，尚无 `m_raceCounts` 读取。
- `tools/battle-collector/src/Zoo.Collector.Core/CollectorEngine.cs:930` 的 CaptureBoard 从日志实体提取本人／实际对手场上随从。
- `services/ingest/extractors.mjs:166` 的 boardTribe 计算种族；`:378` 对完整 combat_setup_complete board 生成 player.tribe。这是日志推导，单来源每场最多覆盖本人和实际对手。
- `lib/ingest-room-projection.mjs:119` 保存最新 tribe 和 tribeRound；`dist/js/formal-companion.js:328` 只把 tribe 传给控件，`dist/js/roster-record.js:121` 不显示观测回合。因此旧对手摘要可能继续呈现，不能据 UI 有值判断已读到当前原生摘要。

## 建议的下一阶段（尚未实施）

1. 在现有 IdentityBridge 中新增独立 NativeWarbandSummaryReader，复用只读 Mono 根和 UUID／精确账号映射校验；读取当前榜单已初始化成员的原始 Map，双读校验，失败不影响日志链路。先以约 1 Hz 作为待测工程起点。
2. 真实单视角记录八人各自的最小摘要和采样时刻，分别核对未交战玩家、无悬停／悬停、唯一最高／混编／ALL、招募与战斗边界、死亡／重连／切局，以及普通局／私人房间。确认覆盖率与更新时间后再定回合归属策略。
3. 协议显式区分 native_summary 与 board_derived，保留来源、新鲜度和 unknown／mixed／single 状态；只上传摘要变化，不上传完整内存或他人卡牌对象。页面不得把旧缓存标为当前阵容。

## 验证与交付

- 完成当前三份 DLL 指纹及所需类型静态复核；交叉核对四类示例项目和正式内测现行采集路径。
- 首次 ilspycmd 因缺少 .NET 6 启动失败；使用进程内 DOTNET_ROLL_FORWARD=Major 后导出成功。没有安装运行时、升级工具或执行插件。
- 本轮未进行游戏内存实读、八人覆盖或回合时序验收；10-23 的历史 OpenProcess 拒绝不能当成本轮读取结果。
- 仅保存研究记录与主站进度；产品代码、构建和部署不属于本轮交付。
- 主站标准 `npm run test:smoke`：41/41 文件、534/534 测试、0 跳过，退出码 0。证据为本轮 `smoke.log` 及共享 `logs/optimization/smoke-2026-11-03T04-31-25-903Z.json`。此结果不代表原生摘要已经接入或实测。
