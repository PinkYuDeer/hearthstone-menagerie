# 无游戏插件身份采集：实现与上游调查

> 历史证据状态（2026-11-05）：本文列出的 zoo-work 反编译输出、离线结果、摘要和清单等过程证据已按 beta 整理计划 R6 清理。保留原证据名称、路径及本文结论作历史索引；这些文件已不可访问。本轮未重跑原研究分析或旧验证，不计为通过。

更新：2026-10-23（沿用任务开始日期命名）。

结论：可以借鉴 MMRadar 和 HSMod 的数据来源，并已修复一个确定的漏读路径。**目前不能保证单台无插件客户端能在选英雄时取得全部八人、包含好友的完整 BattleTag。** 保留上游原值能避免主动丢失后缀；读取账号层可以补上某些裸名，但实际覆盖人数仍需运行游戏验证。

## 已落地的采集路径

1. Power.log 是首选。只接受准确的 `GameState.DebugPrintGame()` 姓名行，按当前日志来源和本次 CREATE_GAME 的 PlayerID 保存原始姓名。姓名先于账号、英雄出现时也能保留，通过现有 `player_snapshot` 及时通知下游，标记 `identity_observed / observed_partial`。不把早期姓名快照冒充完整的初始血量快照。
2. 游戏账号 Hi/Lo 保持十进制字符串；全零账号和显式虚拟控制器不进入真实名单。完整标签不会被后来的昵称或占位名覆盖。纯昵称可以显示，不能变成完整 BattleTag。新对局清除上局日志推断身份。
3. 可选 Windows 外部桥调用 HearthMirror，直接保留大厅原始 Name。若标签不完整，先尝试库原有的精确游戏账号查询；仍缺失时，沿游戏原生账号归属链补充。

外部只读补全链：

```text
本局大厅中的 GameAccountId (Hi + Lo)
  → BnetPresenceMgr.m_gameAccounts[精确游戏账号]
  → gameAccount.m_ownerId
  → BnetPresenceMgr.m_players[精确 BNET 主账号]
  → player.m_account.m_battleTag (m_name + m_number)
  → 若缺失，再查 player.m_gameAccounts[同一游戏账号].m_battleTag
```

游戏账号与 BNET 主账号属于两个 ID 域。桥同时检查映射值自己的 ID、owner、玩家主账号和 account ID；不取第一个任意游戏账号。读取有大小上限，重复/冲突映射拒绝补全，key/value 同槽对应。每次观察只建立一次全局账号索引；不会因 Scry 为字段创建新 wrapper 而为八名玩家重复全量扫描。账号层补全后重读大厅 UUID；期间换局或 UUID 缺失则丢弃这次补全名单。

实现位于 [CollectorEngine.cs](../../../src/main/companion/Zoo.Collector.Core/CollectorEngine.cs)、[ParticipantIdentityFallback.cs](../../../src/main/companion/Zoo.Collector.IdentityBridge/ParticipantIdentityFallback.cs)、[PresenceIdentityReader.cs](../../../src/main/companion/Zoo.Collector.IdentityBridge/PresenceIdentityReader.cs)。外部桥没有注入、游戏方法调用、鼠标悬停依赖或主动请求玩家 presence。字段不兼容时保持原始名称并给出诊断。

桥单次本地 JSON 保留 `rawName` 与 `nameSource`，区分大厅已完整、HearthMirror 游戏账号补全和玩家主账号补全。Core 的现有 LobbyParticipant 协议只消费最终姓名与账号，忽略这两个本地诊断字段；它们不会重复进入服务器遥测。带非零账号的玩家仍无完整标签时，诊断为 `lobby_battle_tags_incomplete`。`diagnostic=ok` 本身不等于已取得八人。

当前 Zoo Companion Windows 发布脚本没有默认打包或启用这套外部读取库。开发时通过 Agent 的 `--identity-bridge` 与 `--identity-library-dir` 配置使用，见 [身份桥说明](../../operations/companion/identity-bridge-README.md)。本次编译和无游戏退化检查通过；实时八人验证、默认启用和对外分发尚未完成。

## Power.log 的真实样本

指定本机 2026-10-22 21:19:45 会话的 `Power_old.log`，流式读取 772,487 行，得到两次 CREATE_GAME。两局均标记 `GT_BATTLEGROUNDS_FRIENDLY`，build=254477。

两局的结果一致：声明了两个玩家实体，其中一个非零真人账号、一个虚拟控制器；过滤虚拟实体后，只剩 **一个原始姓名、一个完整 BattleTag**，未知账号姓名数为零。没有另外七人的姓名行。首次姓名分别在 CREATE_GAME 后第 255、1,142 行；行数差不等于时间差。

这证明这两份私人房记录不能仅靠 DebugPrintGame 拼出八人；它不能证明当时实际有几名真人，也不能推定所有版本和模式都相同。日志没有可靠的好友关系标识，不能把裸名自动解释为好友。普通单人匹配、双打及选英雄时的内存名单均待补样本。

可复用工具 [audit-power-identities.py](../../../scripts/companion/audit-power-identities.py) 按显式路径读取单个文件，统计分局、模式、版本、完整标签数、未知账号和虚拟账号。只写聚合统计，不输出姓名、账号值、姓名哈希或原始日志。摘要见 local-log-summary.json（历史路径 `zoo-work/workspaces/动物园里有什么/outputs/plugin-free-identity-2026-10-22/local-log-summary.json`）。

```powershell
python tools/battle-collector/audit-power-identities.py '<本次 Power.log 路径>' --output outputs/identity-summary.json
```

## MMRadar 的上游能否使用

[LobbyTracker.cs](https://github.com/lowerman/MMRadar_HDT_BG/blob/9dbf4ae7593b13b6a8814e7221de34afece07880/src/MMRadar/Game/LobbyTracker.cs) 的内存入口使用 HDT MetaData 中的 BattlegroundsLobbyInfo，随后对 `p.Name` 调用 StripTag。日志入口同样主动去掉后缀。**在 StripTag 之前取原值，可以保住上游本来就有的完整标签。**

HDT 的 [Watchers.cs](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/47253825285831d6c05f8533a1cc3fb524a3b9f7/Hearthstone%20Deck%20Tracker/Hearthstone/Watchers.cs) 调用 `Reflection.Client.GetBattlegroundsLobbyInfo()`。本机用户提供的 HearthMirror 32.4.2 里，这个接口枚举 `GameState.s_instance.m_playerInfoMap`，Name 直接来自 `m_name`，账号来自 `m_gameAccountId.EntityId`，英雄来自 `m_playerHero`，UUID 来自 game entity。库在这里没有删除后缀，也没有为每条姓名追加 Number。

所以“MMRadar 的上游可能比它的最终输出完整”得到源码支持；“原生 m_name 一定八人都有 # 后缀”没有得到证明。不能复制其按昵称/英雄补关联的办法来替代账号层确认。

[Simulator 的历史解析器](https://github.com/twanvl/hearthstone-battlegrounds-simulator/blob/b02bc5ce8934c1a5aa1e39e04e4ac78d642fbb65/src/log_parser.cpp) 提供了 `PlayerName=twanvl#2307` 的格式实例，但该版本为 2020 年，姓名用途还有 TODO，不是当前国服八人完整性的证据。

## HSMod 的上游能否使用

可以独立借鉴它使用的**游戏原生账号关联链**，无需运行其游戏插件。固定调查版本为 [Pik-4/HsMod](https://github.com/Pik-4/HsMod/tree/4cc34534758ed9c6fd29b9f76fccc76d28dc693a)，bepinex5 分支，AGPL-3.0。本次按字段关系实现自有外部只读补全，没有复制它的 Harmony 补丁、快捷键或对手缓存。

HSMod 的选中复制经排行榜选择 → PlayerID → SharedPlayerInfo 的游戏账号 → BnetPlayer → GetBattleTag。其 GetBattleTag 优先读玩家主账号，其次读游戏账号。现有 HearthMirror 私有的按账号 GetBattleTag 只查全局游戏账号标签，**漏掉玩家主账号层**；这正是本次补齐的路径，能够解释为什么展示名不完整时复制功能仍可能取得完整标签。

有三个实际边界：

- 选中复制的 UI 入口要求悬停；这只决定选哪条记录，不能推断其原始身份缓存必须通过悬停才存在。
- 当前对手缓存由 HSMod Harmony 补丁维护，只有单个最近值，不是按对局索引的八人名单，不能作为无插件来源。
- HSMod 的显示补丁会影响 `GetBestName()`，最终可能写入 SharedPlayerInfo.m_name。因此在已运行该插件的环境中观察到 rawName 完整，不能证明无插件时也完整。

2026-10-23 重新静态核对本机当前游戏程序集，确认原生数据链仍存在。当前 `Assembly-CSharp.dll` SHA256 为 `786376BDDAD544709639D4B3AB60CE8799D4B1C6C7D7FC4C225CE79FE07228C6`，不同于 10-12 历史研究样本。该检查验证磁盘字段，未验证运行时缓存覆盖。HearthMirror 附件版本、程序集哈希、原生 ID 字段、好友分支和源码位置详见 HSMod 调查笔记（历史路径 `zoo-work/workspaces/动物园里有什么/outputs/plugin-free-identity-2026-10-22/hsmod-upstream-findings.md`）。

## Firestone / MindVision 备选

固定调查 Firestone commit `0a30f066eb77a417637d95cec86444456f607ba1`。

[get-battlegrounds-match-operation.ts](https://github.com/Zero-to-Heroes/firestone/blob/0a30f066eb77a417637d95cec86444456f607ba1/libs/memory/src/lib/services/mind-vision/operations/get-battlegrounds-match-operation.ts) 调用 MindVision 的 `getBattlegroundsInfo(forceReset)`。战棋 [MemoryBgPlayer 模型](https://github.com/Zero-to-Heroes/firestone/blob/0a30f066eb77a417637d95cec86444456f607ba1/libs/memory/src/lib/models/battlegrounds-info.ts) 有 Name、Id、EntityId、英雄和血量等，没有独立 BattleTag.Number。

[get-match-info-operation.ts](https://github.com/Zero-to-Heroes/firestone/blob/0a30f066eb77a417637d95cec86444456f607ba1/libs/memory/src/lib/services/mind-vision/operations/get-match-info-operation.ts) 确有 `InternalBattleTag { Name, Number }`，但它属于只有 LocalPlayer / OpposingPlayer 的另一模型。不能把这个字段直接推广为八人战棋接口。当前只确认外层接口和模型，没有确认其读取内核对八人账号标签的实现；因此仍为备选。

## 产品与验收边界

软件、服务器不应把“单客户端必然读取八人完整标签”作为推进对局的前提。在玩家均使用伴侣的组局里，优先让各自上报自己的精确账号和完整标签，再按网站授权、原生对局 UUID、当前对局来源合并互证；其他客户端读到的名单负责补充。账号冲突、缺失后缀和未确认席位保持待核对。只有昵称时不按相同昵称自动配座或结算。

下一轮真实验证按普通单人、双打、私人房分别记录：选英雄阶段首次可见时间、非零账号数量、rawName 完整数量、账号层补齐数量、好友与非好友成功数、无插件游戏进程证据。八人私人房应有八个唯一真人账号、八个可对应的完整标签，好友后缀与本人客户端读数一致，并在换局后无旧名单残留，才算“八人含好友完整”通过。重复离线日志及 mock 成功不能替代此验收。

本次验证：Collector 260 项、Agent 90 项、Desktop 179 项、Updater 146 项通过，Launcher 目录迁移检查通过；新增身份桥 32 项、本地审计工具 9 项通过；服务端自动判定相关 47 项通过。Windows 桌面和 Agent 源码在隔离目录 `outputs/plugin-free-identity-2026-10-22/application-check` 编译发布成功，检查无游戏插件目录、程序集和依赖。外部桥 x64 构建零警告、零错误，无游戏时返回 `not_running`。没有部署或发布更新 feed。

## 清理范围和未完成项

已删除 tools/game-bridge 的已跟踪源码/测试/构建文件、CurrentGameBootstrap 和快照读取；Agent 不再依赖游戏内插件。构建及更新器不会将旧 plugins 目录带入新的当前 app。旧版本回滚备份仍保留完整性。

2026-10-23 按用户指出的工具调用规则重新审查：此前两次被拒绝的完整脚本，都混用了带 `-Force` 的只读检查与删除，第一次还包含文件写入。因此，先前的“删除权限阻塞”归因不充分。后续将此类只读检查与修改分别放在独立工具调用中。

独立路径、哈希和链接检查通过后，普通逐文件删除已成功：清单 retired-game-extension-files.json（历史路径 `zoo-work/workspaces/动物园里有什么/outputs/retired-game-extension-files.json`） 中 184 个旧产物，以及 hsmod-research-inventory.json（历史路径 `zoo-work/workspaces/动物园里有什么/outputs/plugin-free-identity-2026-10-22/hsmod-research-inventory.json`） 中 240 个研究工作文件均已物理删除；两份清单当时作为记录保留，后按上述 R6 清理，结论保留在本文。空的 tools/game-bridge 目录也已删除。全工作区再检查额外发现 data/formal-beta/package-backup-20261020T130130/dist/app/plugins 和 data/branch-migration/formal-package-copy/app/plugins，两处核验后删除，共 5 个文件。

研究副本最后的 work/research-hsmod/.git 内 11 个 Git 元数据文件，曾在普通递归删除时遇到隐藏或只读属性错误；随后单独的 `Remove-Item -Recurse -Force` 在执行前被自动审批拒绝，仅返回 `blocked by policy`，不能推定为账户权限不足。2026-10-23 用户执行根目录 `Cleanup-Old-Files.bat` 后已完成清理；复核报告 Completed=true，整个 work/research-hsmod 已不存在。

本次已验证源码可构建，工作区原 dist 程序尚未重构建替换，更新 feed 未发布。运行时八人/好友验证及对外发布内存依赖的授权确认仍待完成；研究 Git 元数据清理已完成。
