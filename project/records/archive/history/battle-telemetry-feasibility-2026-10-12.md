> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 战棋战斗信息自动采集可行性调查

调查日期：2026-10-12。目标：为网站的战斗登记、动物技能、裁判核对和战绩页提供统一事实，包括游戏回合、对阵、伤害、英雄、阵容。身份按用户确认的**完整战网 ID（BattleTag，包含 #数字）**关联。

## 结论

**HDT 插件与独立 EXE 均可作为桌面采集方案。HDT 插件容易复用成熟战斗解析；自研 EXE 可参考 bg_tool 的日志、账号与大厅读取结构，按安装体验和依赖维护需求选择。HSMod 可参考对象访问与事件时机，但不建议直接用完整 HSMod 作为参赛采集器。普通手机端无法直接复用这些桌面程序。**

补充用户提供的 bg_tool 0.5.8 后，独立 EXE 已有具体参考样本：它用 Power 日志 + HearthMirror 获取完整本人 BattleTag、大厅账号与英雄，并做联赛配对与重连记录。因此自研 EXE 也可作为第一版候选。其重连识别、同名匹配、UUID 传递与持久化存在边界，不能直接照搬；详见 [bg_tool 专项调查](bg-tool-analysis-0.5.8.md)。

### 明确 Windows + macOS 后的选型建议

**正式产品优先独立采集器：Windows EXE + macOS App，共享事件模型、解析核心与上传协议。** HDT 插件适合只覆盖 Windows、快速利用现有解析的验证阶段。要求两个桌面平台统一支持后，它不再是完整产品路线。

HDT 当前是 Windows/WPF/.NET Framework 程序；Mac 使用另一项目 HSTracker，不能直接加载 HDT 的 Windows C# 插件。若采取现成跟踪器集成路线，需要维护 HDT 插件和单独的 HSTracker 集成，两套客户端生命周期与版本适配。

本次新增审查 HSTracker `58643b0427de75a4661ec5eed5433b05f832df60`（2026-10-11，3.6.14）。其源码已有 Power 日志消费、macOS 日志配置、BattleTag/账号读取、大厅 GameUuid 与对手战棋快照，项目许可证为 MIT。[13] 这证明 Mac 路线有具体参考，不代表独立 App 已在目标系统实测。

推荐结构：共享“日志 → 实体 → 回合/阶段 → 战斗快照/结算 → 本地持久化 → 上传”核心；Windows/macOS 适配器负责日志目录、进程会话、安装与平台身份读取。Mac 的日志配置在 `~/Library/Preferences/Blizzard/Hearthstone/log.config`。身份与大厅信息需要内存读取时，Mac 使用自己的 HearthMirror framework 和进程访问权限，Windows 使用相应的 Windows 依赖，不能直接把 bg_tool 的 x86 DLL 搬过去。[14]

独立程序的代价是自己承担日志/机制更新、安装包签名、自动更新和双平台回归；它不会自动比 HDT 更准确。优势是统一的网站配对、友谊赛识别、重连证据持久化和阵容归档，且玩家只需安装赛事采集器。Mac 上若要复用 MIT 代码需保留许可，单独的二进制 framework 仍要核对其条款。

首期应集中做账号/房间配对、真实同局键、回合、英雄、双方开战阵容、伤害/护甲、胜负和重连；HDT/HSTracker 可以作为实测对照。先验证两平台日志及身份取数，再扩大动物规则覆盖。手机数据缺口与之前结论一致，不会因选择独立程序而消失。

八名玩家都登录网站，只解决网站身份与赛事席位的关联。还需要各人的采集器、对手视角、观战视角或录像提供实际数据。全员电脑并正常运行采集器时，有望拼出每回合全桌战斗与阵容；包含手机玩家时，应逐场计算覆盖，不能承诺单个电脑获得整桌完整数据。

本调查完成了网站模型、当前 HDT 与 HSMod 源码的静态审查，并核对手机平台官方资料。**尚未用当前国服客户端、八人好友战棋、手机设备完成端到端实测**；“源码具备基础”与“已验证比赛中可靠”在下文分开说明。

## 一、HDT 插件能怎么做

HDT 提供 `IPlugin` DLL 接口、`Core.Game` 实体状态以及逐行 Power 日志回调。插件可以在加载后监听事件，在对局中复制快照，并把数据异步上传网站。当前项目是 Windows / WPF / x64 / .NET Framework 4.7.2；插件应针对实际安装的 HDT 版本构建，不能根据旧 README 的最低版本写新插件。[1][2]

已经从源码确认：

- `LogEvents.OnPowerLogLine` 与 `OnPowerGamestateLogLine` 可以给插件原始日志。HDT 先解析并更新游戏对象，再触发该日志回调。[2]
- `GameEvents` 有开局、结束、回合开始、攻击、预伤害等事件，但没有直接可用的战棋 `CombatStart/CombatEnd` 事件。因此需要自己的阶段状态机。[2]
- `OnUpdate` 约每 100ms 调用。单纯轮询可能错过护甲归零、短暂实体等变化，应以逐行事件为主、快照为辅。回调同步执行，网络上传必须进入队列，避免卡住 HDT。
- 战棋回合由 `GameV2.GetTurnNumber()` 将底层 `TURN` 换算为 `(TURN + 1) / 2`。招募与战斗是同一战棋回合的不同阶段；不可每次普通回合事件都加一。[3]
- 当前对手来自 `NEXT_OPPONENT_PLAYER_ID`。对手阵容在战斗准备完成的窗口复制；HDT 为其他玩家保存的是 **LastKnownBoardState（上次见到的阵容）**，不是其他玩家本回合实时阵容。[4]
- 大厅 metadata 包含 `GameUuid`、玩家名字、账号 ID 与英雄 ID。身份可按完整 BattleTag绑定选手；`GameUuid` 是合并同局的优先候选，仍需实测八人一致性及重连稳定性。[5]

**最快验证路线**：自写一个只负责采集和上传的 HDT 插件，不重做覆盖层、胜率模拟、卡组管理。先验证友谊赛日志、战斗阶段和双方开战快照，再接网站。

## 二、需要的字段能拿到多少

### 回合、对阵、英雄

本地战棋回合、阶段、下一位对手、双方英雄与大厅英雄具有源码基础。保存英雄 `cardId/dbfId` 与中文名称；皮肤、变身与基础英雄应分别记录，避免同一英雄因皮肤而变成不同统计项。

完整 BattleTag 应由采集器读取或由选手在网站绑定，结合赛事席位确定 `accountId → playerId → 局内玩家实体`。网页显示名、英雄名和局内 `PLAYER_ID` 不宜用作跨局身份。网站现有房间授权可为采集器签发短期上传 token，不需要炉石密码。

HDT 的 `CurrentGameStats.GameId` 是本机 `Guid.NewGuid()`，不同玩家不相等。完整战网 ID 解决“是谁”，仍要单独解决“是不是同一局”：优先验证大厅 `GameUuid`；没有该字段时，通过网站本局配对码、八人名单、开局时间与区服匹配，并由裁判处理冲突。[5]

### 谁打了谁几血

需要把以下数值分别存储：战斗结算伤害、生命损失、护甲损失、伤害上限，以及双方战斗前后生命和护甲。

例：受到 12 点结算伤害，原有 5 护甲，结果可能是掉 5 甲、掉 7 血。网站“造成 ≥10 伤害”与“生命减少 ≥10”是不同规则口径。致死时还可能有过量伤害；不能只取前后血量差。

HDT 的预伤害事件不能直接当最终伤害；现有掉甲 handler 对 `value <= 0` 提前返回，不能靠该 callback 发现护甲恰好归零。采集器应消费原始 `TAG_CHANGE`，关联英雄对英雄攻击及实际结算，核对 HP、护甲和上限。购物阶段卖血、加血、最大生命变化等应另存，不混进战斗伤害。[6]

战斗结果应允许 `win/loss/tie/unknown`；未知不能猜成平局。鬼魂、退赛、重连、保护机制、同回合淘汰都需要独立标识。最终淘汰名次不能按八台电脑上传先后排序。

### 谁的阵容是什么

**每回合战斗开始阵容可作为首期目标**，至少保存：随从实体 ID、卡牌 ID、站位、攻击、当前/最大生命、金色状态、实际种族、圣盾/嘲讽/复生等可见标签，必要时保存附魔。英雄、英雄技能和当季机制另存。

阵容需要标明时点：`recruit_end`（招募结束）、`combat_initial`（战斗初始）、`combat_final`（战斗结束）不能混用。开战触发会立刻改变攻击/生命、召唤或变身，不能等动画结束再把剩余随从当开战阵容。具体抓取窗口应通过录像与日志对照确认。

完整逐次攻击、亡语链、召唤、变身可以进一步解析 Power 的 block/entity/tag 事件，但这是额外工作。看到实体事件不代表已经正确理解所有复杂机制。未知卡牌保存未知，不能把旧实体的 card ID 当作尚未揭示卡牌。[4][6]

“机械流”“野兽流”等阵容类别可以后续从快照派生，必须保留原始随从，不能只保存一个阵容标签。

## 三、独立 EXE 的可能性

**可行，但需要重建解析与更新能力。** 自写 C#/.NET Windows 采集器可配置日志、读取 Power 文件、维护实体及阶段状态、缓存断网事件、上传网站。无需实现 HDT 的完整界面和模拟器。

它与 HDT 读取同一个客户端时，数据视野不会因为换成自己的 EXE 而扩大。单机不能自动获得未传给该客户端的其他玩家阵容或战斗全过程。

纯日志路线对回合、双方战斗和阵容有基础；完整 BattleTag、大厅 `GameUuid` 等字段是否都在目标版本文件日志出现，必须采样验证。HDT 还使用 HearthMirror 读取客户端对象，所以不能直接声称“纯 Power.log 已拥有 HDT 所有数据”。缺少身份或同局键时，可以使用用户认可的 BattleTag 绑定与网站配对码；有必要时再评估只读客户端状态适配器。[5]

维护项包括：日志格式更新、卡牌和种族元数据、日志轮转、迟到事件、重连、断网重传、跨玩家去重，以及可追踪的 parserVersion。插件能够复用 HDT 当前解析；独立程序则需自己维护这部分。

**许可差异会影响分发**：当前 HDT README 与项目文件声明 `All Rights Reserved`。代码公开可读不等于允许复制主程序、Bob’s Buddy 或 HearthMirror DLL 后重新分发。自写插件与复制 HDT 是不同路线，依赖仍需逐项核对。独立 EXE 优先自写采集核心，而不是把 HDT 改名。[1]

## 四、HSMod 源码提供了什么

审查仓库为 `Pik-4/HsMod`，不是同名配置工具。它是 BepInEx + Harmony 的游戏进程内 DLL，当前项目引用炉石 `Assembly-CSharp`、Unity 与客户端库；不是一个普通外部 EXE。[7]

有价值的参考：

- 从 `GameState`、`Entity.GetTag()`、本地玩家/英雄与排行榜读取状态。
- 通过游戏生命周期 hooks 确定开局、结算和界面变更时机。
- 用账号对象还原完整战网昵称，关闭主播名字替换等显示干扰。
- CSV 统计、桌面多平台适配的结构。

关键限制：**现成 `BgSessionStats` 明确排除 `IsFriendlyBattlegrounds()`，只采集排位单人/双人战棋结果。** 因此不能把它的现成 CSV 模块直接用于网站的八人好友战棋；需要自写友谊赛采集与逐回合记录。[8]

HSMod 可读取客户端已持有对象，不代表服务器会给它全桌隐藏数据；没有找到它能获取未交手玩家本回合完整随从阵容的证据。它文档的 Android/iOS 项目属于设备伪装功能，不是移动端安装支持。当前声明平台为 Windows/macOS/Linux。

另一个源码细节：生成 `[Power] log.config` 的逻辑在 `PatchHearthstone.cs:535` 起整段被注释；活动代码主要开放 BepInEx/Unity 日志与 LoadingScreen 调试日志。因此 HSMod 文档中的“生成日志”不能理解为现成逐回合 Power 战斗采集。`Helpers.cs:68` 的玩家 ID → 账号对象映射和 `WebPage.cs:125` 的本人完整 BattleTag 更适合直接参考。

HSMod 使用 AGPL-3.0，复制代码形成衍生程序的分发/服务义务需要按实际使用方式核对。并且作者明确指出国服反作弊与账号风险。作为赛事统一安装基础，这比日志插件增加了客户端修改和兼容负担。建议参考对象字段与生命周期，在自己的采集模块中实现必要功能；不把其反作弊处理、自动操作、WebShell 等无关功能带入方案。[7]

## 五、手机端与混合比赛

### Android

旧 Arcane Tracker 证明历史上可以读取手机炉石日志，但项目明确停止维护。HearthSim 2020 年公告指出 Android 11 的 Scoped Storage 使它无法继续跟踪；Android 官方文档确认普通应用不能访问其他应用专属外部目录，并限制选择 `Android/data`。[9][10]

因此，不能承诺在普通现代 Android 手机上安装一个 APK 就能稳定读取炉石日志。ADB、Root 或特殊系统权限有可能形成设备限定的实验路线，仍需验证目标设备、游戏日志生成、访问权限与部署操作；不能当全员易安装的通用方案。

### iPhone/iPad

Apple 明确规定第三方应用沙箱隔离，不能直接收集其他应用存储或任意修改其他应用。普通 iOS 应用不能照搬 Windows 文件日志/对象读取方案。[11]

手机可考虑录屏上传后解析，或另做用户授权的屏幕采集应用；这只有画面可见信息，需要处理系统授权、后台限制、分辨率、动画遮挡与 OCR。网站浏览器登录本身不能读取炉石沙箱日志，也不能把网页当成自动后台全屏采集器。

### 电脑对手能补多少

正常单人战棋中，若一场战斗至少一方有正常工作的电脑采集器，有望记录该场双方英雄、开战阵容与战斗结算。手机玩家与电脑玩家交手时，可以从电脑对手补这一场；仍拿不到手机玩家该回合全部购物动作或未公开手牌。

手机与手机交手时，不能默认由第三个电脑补到完整战斗。排行榜的血量变化可能提供部分结果线索，但不保证能还原伤害来源、护甲吸收、完整配对和阵容。其他电脑之前看到的手机阵容只是旧快照。

在“八人都活着、四场普通真人对战、所有电脑采集器正常、当前战斗双方数据可读”的模型下：

- 8 电脑：四场都有视角，并可交叉核对。
- 7 电脑 + 1 手机：四场各有至少一个电脑，理论上可覆盖当轮全部战斗。
- 6 电脑 + 2 手机：两名手机相互交手时，该场缺电脑视角；若各打电脑，则四场可覆盖。
- 多名手机：覆盖依赖当轮配对，不能只按电脑人数给固定完成率。

这个模型**不是整局完整性保证**：电脑选手淘汰后采集视角是否继续、手机打鬼魂、断线、非对称开战信息、特殊赛季机制仍要验证。尤其仅剩手机选手时，没有活着的电脑采集者，原先“7+1”覆盖结论也不能直接沿用。

裁判电脑观战手机可作为补充实验，但一个观战客户端能看到哪些玩家、切换时丢多少事件、能否同时获得其他战斗，必须实测。不能假设一名裁判切换观战即可完整记录四场同时发生的战斗。

稳定首期方案：**电脑自动采集 + 手机通过电脑对手补录 + 缺失战斗截图/录像人工补录**。如要求所有手机场景也完全自动，需要独立的手机屏幕采集/录像解析项目，或规定赛事至少具备足够的可用观战视角。

## 六、与现有网站的接入范围

现有 `combatEvents` 有 `killerId/victimId/gameRound/damage/lethal/alivePlayerIds`，但玩家 `record_combat` 入口仅支持特定已批准击杀技能，并强制致死。`battleReports` 是技能事实，不是通用炉石日志。网站没有完整英雄与随从模型。

`roundNumber` 表示 BO 第几局；`gameRound` 表示炉石第几回合。现有页面 `lineupMarkup` 是动物身份名单，不是炉石随从阵容。

各部分需要的采集事实：

- 战斗登记、白狼/蜘蛛/雄鸡/火烈鸟：对阵、伤害、真实致死、淘汰回合、当轮结束存活名单。
- 孔雀：双方**战斗开始**随从、实际种族、种族数量；双种族/全种族按网站规则处理，不能重复计数。
- 猫头鹰：回合、对手、胜负/平局。
- 雄鸡：战斗开始双方生命（不含甲）、实际伤害、首次击杀、夺冠时护甲。
- 刺猬（历史代码仍叫 skunk）：单回合伤害来源与 ≥10 判定；无触发需有该窗口数据完整的依据。
- 苍鹰：八人英雄与**开局实际护甲**。静态英雄表只作参考；黑暗之赐使用次数需要额外行为事件。
- 狐狸、穿山甲：目标回合开战随从数；若规则约束的是招募动作，开战快照不能证明过程中从未违规。
- 小猫、兔子：回合阶段、前后酒馆等级与升级动作。最终等级不能独自证明指定时段未升级；金币不足等情况仍需专门证据。
- 蝮蛇、上帝首局共生、熊猫与结算：指定回合时点的排行榜、淘汰回合、同回合淘汰及最终名次。排行榜并列或特殊排序交裁判处理。
- 历史战绩、个人主页、英雄/阵容回看：统一读取已归档对局摘要与快照。

关键本地位置：`lib/tournament.mjs:385`（combat字段）、`:400`（玩家击杀权限）、`:2035`（刺猬）、`:2225`（record_combat）；`lib/skills.mjs:888`（combat校验）、`:916`（技能战斗）、`:1164`（集中结算）；`lib/visibility.mjs:282`（公开字段）；`server.mjs:1097`（房间 action）、`:1134`（SSE）；`lib/postgame.mjs`（局后核对）。

## 七、建议的统一数据流

`HDT插件 / 自有EXE / 手机证据 → 采集接入 → 原始事实 → 去重与核对 → 技能派生 → 裁判确认 / 结算 / 战绩页面`

新增独立 telemetry API 与存储，不让上传 token 绕过现有裁判动作权限。账号登录、赛事角色会话与采集器授权需要明确绑定；采集器配对当前房间和 BO 局次。

统一事件建议包含：

```text
roomId, tournamentGameNumber, hsLobbyGameUuid, gameRound, phase
sourceAccountId, sourceBattleTag, clientEventId, observedAt
clientVersion, gameBuild, parserVersion, sourceKind
participants, heroes, heroStateBefore/After, boardSnapshots
damageApplied, healthLost, armorLost, damageCap, outcome
leaderboardSnapshot, alivePlayerIds, elimination, completeness
```

每个实体快照保存原始 tags 与规范化字段；局内 entity ID 不能跨局复用。每条事实保留来源、原始事件范围或日志片段摘要，以便复查。实际伤害语义在实测前不得把预伤害强行规范化为已结算伤害。

服务端幂等处理重传：按来源事件 ID 去重，再按同局、回合、对阵、阶段合并双方观察，保留两个来源；不要相加成双倍伤害。延迟按阶段和回合排序，不用上传时间决定发生顺序。

有一致双端证据的事实可按赛事规则自动通过；单端事实可预填；冲突、未知、缺失继续由裁判核对。**缺日志不等于未发生，无触发不等于没有记录。** 客户端上报也不是服务器权威证明，不能仅因已登录就自动判定所有积分事实可信。

房间当前整份 JSON 存储不适合塞入每回合所有实体变更，应单独建对局、事件、阵容快照表，房间只引用摘要。新增事实或更正要使既有局后核对失效重审，保证计分与历史一致。

完整阵容在服务器采集不代表比赛中应公开给所有人。招募时及时共享全桌实时阵容会改变正常信息范围。默认选手只看允许的本人与历史已揭示信息，裁判按权限查看；全桌阵容回放可赛后开放。沿用现有 `visibility` 投影，不把原始数据直接广播到 SSE。

## 八、实现顺序与验收实验

1. **先验证一种桌面采集器**：选择 HDT 插件，或参考 bg_tool 结构自写 EXE。完成 BattleTag/房间配对、原始日志监听、回合阶段、双方英雄、开战阵容、伤害/胜负；先落本地结构化记录供录像对照。
2. **八人好友战棋样本**：确认国服当前版本与 HDT 是否正常；验证八人 `GameUuid`、对手映射、手机对手阵容、初始护甲、完整回合榜单。
3. **边界实验**：护甲吸收及归零、伤害上限、致死过量、平局、鬼魂、退赛、断线重连、电脑淘汰后、同回合多人出局、游戏末轮胜者护甲。招募/战斗快照与开战特效对照录像。
4. **混合端实验**：电脑-手机、手机-手机、裁判观战手机、只剩手机玩家；逐项标记能观察的事实及缺失，不把未测场景列为支持。
5. **接网站统一事实层**：生成现有技能报告，保留裁判冲突处理与手机补录；扩展英雄/阵容回看。
6. **再决定独立 EXE**：若参赛者安装 HDT 是负担，再把已验证的状态机迁到自写日志采集器；手机 OCR 根据实际缺口单独立项。

是否采用方案的门槛不是“能够读出一行日志”，而是同一场战斗能把 BattleTag、网站席位、局次、回合、对手、伤害与阵容一致关联，重传不重复计分，缺失不误算，版本更新可回归验证。

## 来源与快照

新增附件来源：用户的 `bg_tool 0.5.8.rar`；已静态反编译并完成六组隔离解析器验证，详见专项调查。它未实现完整回合、伤害、阵容采集；恢复标记不能自动裁定人为拔线。

HDT：`3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba`，提交日期 2026-10-09，版本 1.58.10。HSMod：`4cc34534758ed9c6fd29b9f76fccc76d28dc693a`，提交日期 2026-10-03。Arcane Tracker：`59c4be062afda9fa7b0cba5b0cb27b90f05e93bc`，README 明确停止维护。

1. [HDT 当前 README 与许可声明](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/README.md#L59)；[实际运行时项目文件](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Hearthstone%20Deck%20Tracker.csproj#L7)。
2. [插件接口](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Plugins/IPlugin.cs)；[原始日志事件](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/API/LogEvents.cs#L9)；[解析与回调顺序](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/LogReader/LogWatcherManager.cs#L184)。
3. [战棋回合换算](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Hearthstone/GameV2.cs#L544)。
4. [对手阵容快照与 last-known 状态](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Hearthstone/BattlegroundsBoardState.cs#L20)；[开战阶段与快照窗口](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/LogReader/Handlers/TagChangeActions.cs#L199)。
5. [大厅 GameUuid 与玩家 metadata](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/HsReplay/UploadMetaDataGenerator.cs#L88)；[HearthMirror 读取大厅](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Hearthstone/Watchers.cs#L561)；[本地随机 GameId](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/Stats/GameStats.cs#L77)。
6. [预伤害与攻击处理](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/GameEventHandler.cs#L344)；[护甲 handler](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/LogReader/Handlers/TagChangeActions.cs#L813)；[伤害上限](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/3e4ba05d6880c054be6beb7f9dac4f190ad1c2ba/Hearthstone%20Deck%20Tracker/BobsBuddy/BobsBuddyInvoker.cs#L913)。
7. [HSMod 文档、平台、许可与国服风险说明](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/ReadMe.md)；[HSMod 项目文件](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/HsMod.csproj)。
8. [HSMod 排除好友战棋](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/BgSessionStats.cs#L168)。
   [完整 BattleTag](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/WebPage.cs#L125)；[玩家实体与账号映射](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/Patches/Helpers.cs#L68)；[已注释的 Power 日志配置](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/Patches/PatchHearthstone.cs#L535)。
9. [HearthSim：Arcane Tracker 停用公告](https://articles.hsreplay.net/2020/08/19/arcane-tracker-to-be-phased-out-on-august-31st/)；[Arcane Tracker 停止维护说明](https://github.com/HearthSim/Arcane-Tracker)。
10. [Android 官方：存储限制与 Android/data](https://developer.android.com/about/versions/11/privacy/storage)。
11. [Apple 官方：iOS/iPadOS 第三方应用沙箱](https://support.apple.com/guide/security/security-of-runtime-process-sec15bfe098e/web)。
12. [暴雪官方 Hearthstone Game Data APIs](https://community.developer.battle.net/documentation/hearthstone/game-data-apis)：当前列出的接口是卡牌、卡背、卡组和元数据，没有列出实时私人战棋对局数据接口。不能靠 BattleTag 登录或普通 OAuth 自动拉取八人每回合战斗。
13. [HSTracker macOS 项目及 MIT 声明](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/README.md)；[MIT 许可证](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/LICENSE)；[对手战棋快照](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/HSTracker/Hearthstone/BattlegroundsBoardState.swift#L20)。
14. [Mac 日志配置路径](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/HSTracker/Logging/CoreManager.swift#L560)；[Mac 内存访问权限与 BattleTag](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/HSTracker/HearthMirror/MirrorHelper.swift#L38)；[Mac 大厅读取](https://github.com/HearthSim/HSTracker/blob/58643b0427de75a4661ec5eed5433b05f832df60/HSTracker/HearthMirror/MirrorHelper.swift#L618)。
