> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../architecture/architecture.md)和[runbook.md](../../../operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# bg_tool 0.5.8：身份、重连与采集架构调查

> 历史证据状态（2026-11-05）：本文列出的 zoo-work 反编译输出、离线结果、摘要和清单等过程证据已按 beta 整理计划 R6 清理。保留原证据名称、路径及本文结论作历史索引；这些文件已不可访问。本轮未重跑原研究分析或旧验证，不计为通过。

日期：2026-10-12。输入为用户提供的 `C:/Users/pinky/Downloads/bg_tool 0.5.8.rar`。本次检查了压缩包、程序集与依赖，静态反编译主程序及 HearthMirror，并对解析器执行了六组离线合成日志验证。没有运行附件的 EXE，没有调用它配置的远端服务；附件内容仅作为分析材料。

## 结论与方案调整

**这个样本非常适合参考独立 EXE 的身份读取、日志监听、大厅识别和服务器配对结构。** 它已经实现 `.NET Framework 4.7.2 / WinForms` 外部程序，结合 Power.log 与 HearthMirror 读取账号、大厅和英雄，因此自研 EXE 路线有更具体的参考基础，可以作为第一版候选，不必把“先做插件”当成唯一顺序。

但它现成记录的是联赛身份、英雄、最终排名和重连时间，**没有逐回合战斗、伤害、护甲、开战阵容的完整采集**。新采集器仍需状态机和实体模型。所谓“拔线识别”实际上识别重连恢复迹象，不能单独证明人为拔线。

建议参考模块边界，自写适配层，并与 HDT 已有的战棋阶段和实体解析设计对照。压缩包不含授权说明或服务端源码，不能根据能反编译就认定可直接复制、分发其代码与依赖。

## 样本信息

- 压缩包 SHA-256：`66C8AAA7B4672B3696C40F2AAA57665C18A18E007D99FA784A72F03B480ED94F`。
- 主 EXE SHA-256：`F753CF69F8CE34B1BE10436B42C5A04FA661472136D6A2CA0298A7AC0CE702E0`。
- EXE 程序集版本 `0.5.8.0`，informational version 为 `0.5.8+2f57ad28364dc2ea4a29fc1649331ff5b01294ee`。
- 反编译项目目标 `net472 / WinExe / WinForms / x86`；不能假定它与当前炉石 x64/HDT x64 环境兼容，须更新并实测依赖。
- 随包 HearthMirror 版本 `32.4.2.0`。这是附件的版本声明，不是对当前游戏版本的兼容保证。
- API header 内另有 `0.7.0` 字符串，与 EXE 版本不同。新程序应使用统一版本来源，分别保存采集器版本、解析器版本、游戏 build 与依赖版本。

当时反编译输出位于 主程序目录（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/decompiled/BgTool/Parser.cs`） 与 HearthMirror（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/hearthmirror-decompiled/HearthMirror/Reflection.cs`）。下列行号均对应本次 ILSpy 反编译输出，不是作者原始源文件行号。

## 身份模块：可复用什么，必须修什么

### 本人完整 BattleTag 与账号

HearthMirrorClient.cs:95（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/decompiled/BgTool/HearthMirrorClient.cs:95`） 的 `FetchBattleTag()` 调用 `GetBattleTag()`，拼出 `Name#Number`；`:118` 的 `FetchAccountId()` 调用 `GetAccountId()`，保存非零 `Lo`。

底层 Reflection.cs:2393（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/hearthmirror-decompiled/HearthMirror/Reflection.cs:2393`） 从 `BnetPresenceMgr` 读取本人 BattleTag，`:2465` 读取本人账号 `Hi/Lo`。这不是仅凭日志里的普通显示名猜身份。

适合新网站的链路：`网站登录 → 短期采集器配对授权 → 读取本人完整 BattleTag 与账号 Hi/Lo → 验证与网站选手一致 → 绑定当前赛事席位`。保留 region 与身份来源；昵称缺失、账号读取失败都作为未完成状态，而不是随便猜一个玩家。

### 大厅玩家与英雄

`FetchLobbyPlayers()` 读取 `GetBattlegroundsLobbyInfo()`。底层返回大厅 `GameUuid`，并遍历玩家信息取得 `AccountId.Hi/Lo`、显示名和 `HeroCardId`。主程序的 `LobbyPlayer` 只保留 `Lo / HeroCardId / HeroName`，丢弃了 Hi 和名字。

这可以让一台电脑观察大厅账号名单与英雄，也有机会识别手机席位，但不能据此声称这台电脑读到了八人完整 BattleTag。该程序的上传体只有本人身份附带完整 BattleTag。手机账号初次关联仍需网站绑定或其他已验证来源。

### 同名玩家误配

HearthMirrorClient.cs:176（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/decompiled/BgTool/HearthMirrorClient.cs:176`） 的 `FetchLobbyPlayers()` 一开始清零 `LocalPlayerLo`，随后把完整 BattleTag 去掉 `#数字`，匹配大厅中**第一个裸昵称相同**的玩家，再写回其 Lo。`Parser.cs:264` 接受这个结果。

因此 `名字#1111` 与 `名字#2222` 同局时，已经从本人接口正确读出的账号可能被覆盖为另一人的账号。新程序必须先以本人 `GetAccountId()` 的完整账号键找自己，BattleTag 交叉核对；裸昵称只作显示或待核对候选，不覆盖可信身份。

另一个回退：`Parser.cs:109` 接受创建块里的第一个非零 `GameAccountId.Lo`，没有确认那行属于本地玩家。其“使用启动时 GetAccountId 的结果”日志文案不能证明实际来源；新代码要区分日志候选账号与直接读取的本人账号。

`FetchMatchInfo()` 有降级为普通姓名的路径，但整个主程序没有调用该方法，不能把它当成已实际运行的身份后备方案。

## 同局识别：名单与对局 ID 要分开

程序读取了原生大厅 `GameUuid` 并存进 `Game.GameUuid`，但 ApiClient.cs:129（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/decompiled/BgTool/ApiClient.cs:129`） 的 `check-league` 请求没有传入这个 UUID。它发出本人 BattleTag、Lo、全桌 Lo 名单、英雄、区服、模式、当前请求时间，最终使用**服务端响应的 UUID**上传名次。服务端实现没有包含在附件中，无法确认它如何区分连续局次。

`GenerateDeterministicUuid()` 只对非零 Lo 名单排序后哈希，且只有定义，没有调用。即使使用，同八人第二局仍会产生相同值；它可以作为名单指纹，不能作为本局唯一 ID。

新协议应同时传 `roomId / tournamentGameNumber / clientLobbyGameUuid / serverMatchId / participants`。原生 UUID 一致性仍需八端和重连实测；没有 UUID 时才使用明确的房间局次和配对码。重试应保留真实 `startedAt`，不能每次改为请求时刻。

请求还存在两个可见问题：只要求至少一位非零 Lo，未知玩家会互相覆盖在 `players["0"]` 下；联赛结果通过字符串中出现 `"isLeague"` 与任意 `true` 判定，可能误读其他字段。新程序需要结构化 JSON、明确名单完整性与严格布尔字段解析。

## 拔线模块：它检测的是恢复迹象

核心在 Parser.cs:81（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/decompiled/BgTool/Parser.cs:81`）：

```text
遇到 CREATE_GAME → 暂存已有活跃 Game，开始读取创建块
创建块出现 tag=TURN value=... → 标记为恢复形态
若存在旧活跃 Game → 恢复旧对象并追加当前 UTC 时间
遇到 PowerTaskList.DebugDump() → 返回 reconnect 或 game_start
```

它不检查 TURN 值是否大于 0，不核对前后原生 UUID/种子/账号是否一致。记录的是**程序处理这行日志的 UTC 时间**，不是从日志解析出的事件时间。

因此它只能提供“观察到一次游戏状态恢复”的线索，不能区分人为拔线、自然掉线、崩溃、客户端重启或设备切换。没有断线开始时间和持续时长，也没有证据证明具体动机。进程 PID 变化是另一条读取恢复逻辑，原版并未把它和重连事件关联成原因证据。

若网站规则允许或限制拔线，推荐页面名称为“重连/连接异常记录”，同时显示来源、回合、阶段与核对状态；裁判根据赛事规则裁定，不能因为一个 `reconnect` 标志就自动扣分。

## 重连证据的丢失点

- **中途启动**：扫描从日志最后一个 `CREATE_GAME` 开始，用新的 Parser。遇到恢复块会返回 `reconnect`，但没有旧 Game，就不会写入 `ReconnectTimes`。恢复当前身份与名次不等于恢复之前的重连历史。
- **新文件切换**：换新 Parser，旧 Game 的重连列表不延续。
- **同文件缩短**：只把读取位置归零，Parser 不重建，重读可能重复计次或误归并。
- **本地存储**：`GameRecord/games.json` 只保存英雄、名次、积分、UUID和时间，**没有重连时间列表**。
- **上传**：只有比赛结束、名次有效且已匹配联赛时，才把列表随 `update-placement` 上传。最多三次尝试，没有持久化事件队列；采集器退出或收不到结束事件就可能丢证据。

所以“没有上报重连”在该程序中不能证明“没有发生重连”。新采集器应逐事件先落本地，再异步上传；游戏会话、读取偏移与可信身份也要持久化，重启后可续传。

## 离线验证结果

六组验证全部得到源码预期行为。它们使用原反编译 Parser，在独立 `.NET 8` 测试工程中编译；HearthMirror 被无行为替身隔离，没有访问游戏进程和网络。原包 EXE 没有执行。当时测试结果保存为 离线结果（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/parser-probe-results.txt`）。

1. 新局创建块无 TURN：`game_start`，重连数 0。
2. 已有活跃局再遇到 CREATE_GAME + TURN：`reconnect`，重连数 1，复用原 Game。
3. 新 Parser 从带 TURN 的恢复块起读：`reconnect`，但重连数 0，`Reconnected=false`。
4. TURN=0：同样被判重连，说明没有验证值。
5. 扫描旧时刻日志：记录当前处理时间，说明没有解析原日志时间。
6. 输入其他玩家的认输标记与第 8 名榜单变化：**本地 Game 被结束并标为第 8 名认输**。

第六项是独立的归属缺陷：`_concedePending` 未限定本地玩家，收到任意实体第 8 名就触发本地认输。新程序必须校验动作所属账号/实体，并允许多种名次；不能拿对手退赛去结算本人。

这些验证证明解析逻辑的边界，不证明真实最新版炉石一定生成这些日志形态。需要录制真实友谊赛、自然掉线、游戏重启、正常退赛与工具中途启动的日志作回归样本。

## 为什么仍需新的战斗采集核心

### HearthMirror 的读取范围与依赖

底层 Mirror.cs:31（历史路径 `zoo-work/workspaces/动物园里有什么/work/research-bgtool/hearthmirror-decompiled/HearthMirror/Mirror.cs:31`） 通过 Scry 连接炉石进程；原生依赖导入 `OpenProcess/ReadProcessMemory/VirtualQueryEx`。已见调用链属于外部进程内存读取，与 HSMod 的进程内 Harmony 修改路线不同；仅靠未发现写入导入不能证明整个程序所有行为。

主程序与 HearthMirror 是要求 32 位承载的 PE，Scry 包含 x86 native 代码，不能原样加载进 x64 自研程序。但库内同时存在 Win32/Win64 相关路径，**不能仅凭工具为 x86 就断言无法读取 x64 游戏**。应实测目标游戏并使用匹配架构、版本的依赖；`Mirror.cs:43` 的固定 Unity 版本参数也需纳入兼容检查。

`Reflection.cs:2986` 的 `GetOpponentBoardState()` 能取当前对手 card ID、entity ID 和位置，但返回对象不含完整攻击、生命、金色状态。`:3381` 的队友阵容接口是双打队友视图，不是整桌阵容接口。这两者不能替代本项目的完整实体解析。

本人账号与大厅账号的 Hi/Lo 都是 uint64。与本网站 JavaScript 服务端交换时应使用十进制字符串，避免超过安全整数范围后身份数据被舍入。

### 主程序解析范围

该 Parser 的 `TURN` 只用于恢复检测，没有维护实时回合。`FULL_ENTITY` 只收英雄；没有处理普通随从完整 tags、血量护甲变化、当前配对、逐次伤害和战斗阶段。

英雄识别使用固定 cardId 前缀与数字尾缀，不能保证未来版本、皮肤或变身覆盖。本人名次有只按英雄 cardId 判断的分支，可能把同英雄的其他实体归为本人，应改为明确的玩家/英雄实体关系。

可保留的模块边界是：`进程/日志定位 → 账号适配器 → 大厅配对 → 日志消费 → 本地存储 → 上传队列`；需要新增的是：`实体状态 → 战棋回合/阶段 → 双方开战阵容 → 最终伤害/掉血/掉甲 → 胜负/淘汰 → 网站技能事实`。

拔线期间日志可能缺少整个战斗。重连后得到的状态只能形成新快照，不能还原所有未记录的攻击、伤害来源与开战阵容。应给当轮添加数据缺口，并尝试用对手或观战来源补齐，不能把重连后的阵容当作之前的开战阵容。

## 新采集器建议保留的事件

```text
identity_bound：完整 BattleTag、Hi/Lo、region、网站授权与席位
lobby_observed：原生 GameUuid、网站局次、参与者与英雄、完整性
client_started / client_exited：进程会话与观察时间
state_restored：恢复块证据、日志事件时间、采集时间、回合、阶段
coverage_gap：缺失窗口、可补录来源、补齐状态
combat_started / combat_resolved：开战快照、伤害、胜负与淘汰
```

事件来源携带文件会话/偏移或可验证摘要，生成幂等 ID。因恢复重放而重复出现的事件不能重复计数；若无法证明同一局，先保持待核对。网站 token 负责上传者授权，BattleTag 负责身份交叉核对，二者不能互相替代。

附件内 API 使用所有客户端共用的固定 Bearer 值，不能当用户身份认证；新系统应使用网站签发的短期令牌。已有积分规则也不能照搬，这个程序的名次积分与本网站动物技能计分不是一套规则。

手机边界没有改变：电脑可以观察大厅账号与英雄、记录当前对手可见战斗，但该程序没有手机采集器，也没有证明能读取未交手全桌阵容或其他三场完整战斗。对手补齐和手机缺口沿用主调查的范围。
