# 原生战团摘要调查（2026-10-23）

需求以用户最终纠正为准：读取游戏自带的“野兽 4／混编战团”等摘要，不通过开战随从统计替代。

## 结论与当前状态

客户端存在独立的玩家种族摘要数据路径，但尚未证实当前版本把摘要写入日志文件。不能把客户端收到网络消息等同于每个人的日志文件里都有。

本次未发布网页新字段。早期临时实现的开战快照统计已撤销；正式内测四个受影响既有文件已对照修改前备份逐字节恢复。本仓库没有产品代码差异。

## 当前安装客户端证据

读取本机 Hearthstone_Data/Managed 内当前 DLL，使用 ILSpy 单类型导出核对，没有注入游戏。研究输出位于 outputs/previous-board-2026-10-23/。

- blizzard.bgsclient.dll：PegasusGame.PlayerRealTimeBattlefieldRaces 的 packet ID 为 36，包含 PlayerId 与 Races[]；GameRealTimeRaceCount 只有 Race 和 Count。结构没有回合号、完整随从清单或独立的随从总数。
- Assembly-CSharp.dll：Gameplay.OnPlayerRealTimeBattlefieldRaces 接收消息，调用 PlayerLeaderboardManager.UpdatePlayerRaces，再由 PlayerLeaderboardPlayerOverlay.UpdateRacesCount 覆盖 m_raceCounts。
- PlayerLeaderboardRecentCombatsPanel.SetRaces 使用原生种族计数：ALL 参与其他种族候选计数；唯一最高种族显示种族与数量，最高并列或全种族分支启用无数量摘要控件。零计数隐藏摘要。数量是种族数量，不能当成全场随从总数；混编不能捏造数量或具体随从。
- 检查到的接收回调、overlay 更新、面板显示、QueueDispatcher 与 Network-Core RpcController 接收路径没有发现将摘要内容写日志的调用。只对已检查路径成立，不代表所有版本绝不输出。
- packet 31 的 GameRealTimeBattlefieldRaces 是本局可用／禁用种族信息，不能混作玩家摘要。

当前导出证据：current-source/Gameplay.decompiled.cs、PlayerLeaderboardPlayerOverlay.decompiled.cs、PlayerLeaderboardRecentCombatsPanel.decompiled.cs、Networking.QueueDispatcher.decompiled.cs；sdk-source/PegasusGame.PlayerRealTimeBattlefieldRaces.decompiled.cs、PegasusGame.GameRealTimeRaceCount.decompiled.cs、Blizzard.T5.Network.RpcController.decompiled.cs。

## 真实日志审计

outputs/previous-board-2026-10-23/log-audit.json 记录文件名、大小和匹配数，没有保存账号名或鉴权内容。

- Hearthstone_2026_10_23_16_14_09：19 个日志，摘要关键词命中 0，实体 CARDRACE 标签 1,986 次。
- Hearthstone_2026_10_22_21_19_45：16 个日志，摘要关键词命中 0，CARDRACE 标签 3,004 次。
- Hearthstone_2026_10_21_21_23_49：17 个日志，摘要关键词命中 0，CARDRACE 标签 7,612 次。

检索包含 PlayerRealTimeBattlefieldRaces、RealTimeRaceCount、BattlefieldRaces、race_counts、raceCount，另核查战团、种族及 GAME_TAG。CARDRACE、MINION_TYPE_MASK、RACE_ALSO_UPDATE_COUNT 属于卡牌实体，不能当全员原生摘要。

现有本机 log.config 主要开启 Power、Zone、Bob 等，未开启所有诊断类别；但尚未找到摘要写日志调用，不能声称开启 Net 或 Gameplay 就能解决。未永久打开全量网络日志。

## 接入前待验证

1. 取得真实原生摘要日志或经过验证的外部只读来源，不能由随从列表推导替代。
2. 证明一台客户端能读到哪些玩家，区分单人、双打、私人房间。
3. 核实摘要对应哪次战斗及回合边界时序；packet 没有回合号，不能直接取当前回合减一。
4. 取得原生混编与唯一最高种族两类真实样本，不显示数量时保持未知。

取得证据后，伴侣仅发送玩家 ID、原生摘要、可空数量、已核实回合及来源，服务端按对局隔离交叉印证，网页保留混编、未读取、冲突状态。不上传完整日志，不恢复 BepInEx。

早期快照推导方案的自动化和浏览器验证已不符合最终需求，不能作为原生摘要接入成功的证据。

## HsAiAssistant.dll 补充调查

用户提供的路径：C:/Users/pinky/AppData/Roaming/HearthstoneDeckTracker/Plugins/HsAiAssistant.dll。
文件 SHA256：7A6CACFB18367CB8EDD1CDFD86173EFF73F17C46A63FFC6AE9F13D12A58A8C33。
仅反编译作研究，没有执行插件、联网访问其接口、读取其账户配置或复制插件进产品包。

定位到混淆类 aa 的 ao()（原日志方法名 GetBattlegroundsInfo）：

- 通过 ScryDotNet 和进程 Hearthstone 读取 PlayerLeaderboardManager.s_instance。
- 枚举 m_playerTiles；兼容分支也枚举 m_teams 下的 m_playerLeaderboardCards，意味着实现考虑了双打布局，但不能以静态分支证明双打实际全员可读。
- 以英雄实体 PLAYER_ID 建立玩家映射；读取头像的 m_overlay.m_raceCounts（兼容直连 m_raceCounts）。这正是原生 packet 36 更新的计数，而非 Power.log 随从统计。
- 同时读取 m_recentCombatsPanel.m_singleTribeWithCountName.m_Text 和 m_singleTribeWithCountNumber.m_Text，作为 tribeName / tribeCount。
- 插件另把 m_raceCounts 各项相加，最大封顶 7，填入 minionCount，再在头像旁显示共 N 及种族列表。该总数是插件自行计算，并非独立的原生总数字段，不能照搬；双种族、ALL、无种族语义均需真实样本核实。
- 只读两个文本字段也不够：原生混编分支会隐藏 with-count 控件，字段可能留有旧文本。必须同时读取活动分支，或严格复现原生摘要分支，不能显示隐藏控件的陈旧名称和数字。

相关研究文件位于 outputs/previous-board-2026-10-23/hsai-source/：aa.cs:1271、aa.cs:1341、aa.cs:1558、ab.cs:53、HsAiAssistant.Controls/BattlegroundsLeaderboardControl.cs:1290、HsAiAssistant/MyPlugin.cs:1230。它们不是产品源文件。

可复用的是数据路径和协议事实；无需要求玩家安装 HDT 或该插件，也无需 BepInEx。可在现有隔离的 Windows 只读桥接进程内独立实现，但这属于日志之外的内存来源，必须显式标记来源与兼容性，不承诺 Mac 可复用相同实现。

实际验证：2026-10-23 对当前 Hearthstone 进程 PID 4344 运行既有外部桥接的 metadata-only 检查，OpenProcess 查询／只读请求返回 win32=5（Access denied）。这是运行时返回的进程读取拒绝，不是工具自动审批拒绝。未提升权限、未重启游戏、未尝试写内存。因此本次只证实静态实现路径，尚未实证当前游戏进程中八人摘要或回合时序可读。

后续若启用这条内存补充路径，应使用受限采样、独立进程超时和版本隔离；只发送原生摘要及可空数量，混编保留无数量。没有现场时序证据前，不把最新 UI 缓存直接标成“上一回合”。
