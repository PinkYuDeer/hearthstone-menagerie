# 采集链路逐事实走查（阶段 05 任务 1，2026-11-18）

本表是阶段 05 任务 2–4 的工作清单。只读走查，未改引擎代码。层名指计划三层：观察（伴侣）、存储（采集模块）、事实（`rules/facts/`）。

## 回放基线（新格式）

- 基线目录：`logs/rules/replay/baseline-20261118/`（不进 Git），65 局两遍逐字相同，43 回放、22 缺输入或不支持、0 失败。
- 旧基线 `baseline-20261111` 是 719 已知、47448 缺证、3 冲突。新基线是 719 已知、21145 不适用、26303 缺证、3 冲突；逐局逐条的事实行与旧基线完全相同，只多了“不适用”标记。
- “不适用”只认独立证据：无自动来源的事实 1568（`execution.confirmed`）、未绑定选手的空座 17184、已知出局回合之后 2141、击杀格早于受害者出局回合 237、冠军的出局与被杀格 15。证明不了的格子仍算缺证，所以出局读法坏了只会让缺证变多，不会把问题藏起来。
- 每局 `factCounts.byKind` 给出每种事实的已知、不适用、缺证、冲突条数，逐局比较已知条数即可发现读丢。
- 剩下的缺证里仍有“单一视角本来看不到”的格子（别人的招募、别人的战斗），要按事实种类判断，留给任务 2 的协议表标注可见性后再分。

## 每个环节做的解释

| 环节 | 文件 | 做了什么解释 | 应归层 |
|---|---|---|---|
| 伴侣追踪器 | `Collector/Core/Engine/CollectorEngine.cs` 等 | 战斗胜负、致命、伤害合计、平局、棋盘完整性、最终名次、出局回合证明、升本可负担 | 观察只留原始值；结论归事实（例外见下） |
| 伴侣投影 | `Agent/SemanticEventProjection.cs`、`SemanticCapturePlan.cs` | 标签改名压缩；可升本时丢掉手牌与棋盘；伴侣自己决定开哪些事件 | 观察（编码）；开哪些事件改由服务端下发 |
| 声明 | `ingest/service/extractors.mjs` | 29 种声明；`combatOutcomes` 按生命推幽灵和击杀者；`boardTribe` 推主流派；`memoryCombatRows` 推回合与幽灵 | 展示改读事实后删除；推导归事实 |
| 分节 | `extractors.mjs` 的 `extractRound`（13 个列表节）、`source-reducer.mjs` | 按事件种类分节；按局、视角区间、回合归集 | 归集与区间归存储；按种类分节改为按协议表通用 |
| 展示 | `room-aggregator.mjs` | 选生效声明、裁冲突，产出房间事件 | 第二套推导，改读事实 |
| 清洗 | `rule-snapshot.mjs` | 14 节各一张 `SCHEMAS`/`REQUIRED`；`authorized` 判可见性与主人；`recordsFor('outcomes')` 把名次和选手观察拼接 | 校验与可见性归存储（由协议表生成）；拼接归事实 |
| 连续性 | `ingest/rules/ingest-opening-proof.mjs`、`adapters/ingest-observations.mjs` | 同源、同区间、无中断；每个事实各自再查一遍 | 存储的统一证明模块 |
| 合并 | `rules/automatic-observations.mjs` | 同一格有任一冲突行就整格冲突 | 事实（通用） |

## 逐事实路径

伴侣文件省略前缀 `src/main/companion/Collector/Core/Engine/`；清洗列写 `rule-snapshot.mjs` 的节与函数；事实文件在 `rules/facts/`。

| 事实 | 伴侣观察 | 协议事件 | extractors 声明 | reducer 节 | 清洗 | 事实文件与额外解释（应归层） |
|---|---|---|---|---|---|---|
| `armor.initial` | `CollectorEngine.cs` 选手帧 | `player_snapshot` | `player.armor`（展示） | `players` | players：`PLAYER_FIELDS` | `armor-initial.mjs`：取首个原子帧（事实） |
| `armor.terminal` | 无专门观察 | 无 | `player.armor` 仅声明 | `players` 仅声明 | 无 | `armor-terminal.mjs` 只读人工战报；任务 7 补观察 |
| `battle.result` | `CollectorEngine.cs` `CompleteAttack`/`EndCombat` 下胜负 | `combat_result`、`board_snapshot` | `battle.result`、`battle.ghost`（展示） | `battles`、`combatOpenings` | `sanitizeCombat`、`sanitizeOpeningPlayers` | `battle-result.mjs`，从 `ingest/service/battle-claims.mjs` 导入判定（应搬进事实） |
| `battle.courage` | 同上，开场生命 | 同上 | `battle.damage`、`player.health_observed`（展示） | 同上 | 同上 | `battle-courage.mjs`，再调 `battle.result` 的提取 |
| `board.combatStart` | `CollectorEngine.cs` `CaptureBoard` 判完整；`game_build_observed` | `board_snapshot`、`game_build_observed` | `player.tribe`（展示，`boardTribe`） | `combatOpenings`、`buildObservations` | `sanitizeOpeningPlayers`、`entityList` | `board-combat-start.mjs`：用卡表核种族与等级；回放已知 0 条，是“该有却没读到”的头号嫌疑 |
| `board.minionCount`、`minion.play` | 同上 | `board_snapshot` | 无 | `combatOpenings` | `sanitizeOpeningPlayers` | `board-minion-count.mjs`；`minion-play.mjs` 派生 |
| `tribe.count` | 同上 | 同上 | 同上 | 同上 | 同上 | `tribe-count.mjs` 从 `board.combatStart` 派生，另有读人工战报的旧分支（事实层清理） |
| `board.recruitStart` | `CollectorEngine.cs` 回合开始帧 | `player_snapshot`(round_start) | `leaderboard.snapshot`、`player.leaderboard_place`（展示） | `players` | players 分支 | `board-recruit-start.mjs`：拼八人原子榜（事实） |
| `damage` | `CollectorEngine.cs` 伤害合计 | `combat_result` | `battle.damage`（展示） | `battles`、`players` | `sanitizeCombat` | `damage.mjs`，再用招募榜与胜负 |
| `darkGift.count`、`.total` | `Selection/SelectionTracing.cs`、`Entities/OriginTracking.cs` | `selection_snapshot`、`selection_picked`、`dark_gift_opportunity` | 无 | `selections` | selections 分支 | `dark-gift-count.mjs` 另读 players、combatResults；`dark-gift-total.mjs` 派生 |
| `eliminationRound` | `SemanticFacts.cs` 出局回合证明；`Combat/EliminationEvidence.cs` | `player_outcome`、`player_changed`、`player_snapshot` | `elimination.round`（展示，另从生命跌破 0 推一次） | `players`、`eliminations` | `sanitizeEliminationEvidence` | `elimination-round.mjs` 与 `kill`、招募榜互证（事实） |
| `game.clock` | `CollectorEngine.cs`、`Selection/HeroSelectionTracing.cs`、`CurrentObservation.cs` | `round_changed`、`game_started`、`game_ended` | `game.clock`（唯一进计分的声明，`clock-claims.mjs`） | `boundaries` | boundaries 表 | `game-clock.mjs` 经 `adapters/fact-readers/source-inputs.mjs` ← `ingest/integration/ingest-snapshot-clock.mjs` |
| `game.terminal` | `CollectorEngine.cs`、`Combat/LocalConcession.cs` | `game_ended`、`player_outcome` | `game.ended`、`player.ended`（展示） | `boundaries`、`players` | boundaries 表 | `game-terminal.mjs` + `adapters/fact-readers/termination.mjs`；回放已知 0 条 |
| `kill`、`kill.cause`、`kill.first` | `CollectorEngine.cs` 致命一击与致命帧 | `combat_result`、`player_snapshot`(lethal_combat) | `kill.actor`（展示，`combatOutcomes` 推击杀者） | `battles`、`eliminations`、`players` | `sanitizeCombat` | `kill.mjs` 由伤害与招募榜推；`kill-cause.mjs`、`kill-first.mjs` 派生 |
| `kill.coverage` | 同上 | `combat_result` | `kill.actor`、`battle.result` | `battles` | `sanitizeCombat` | `kill-coverage.mjs` 由胜负与招募榜推幽灵覆盖 |
| `opponent.actual` | `CollectorEngine.cs` 开战帧与结果 | `board_snapshot`、`combat_result` | `battle.pair`（展示） | `battles`、`combatOpenings` | `sanitizeOpeningPlayers`、`sanitizeCombat` | `opponent-actual.mjs`；幽灵判定在 `adapters/ingest-observations.mjs` 的 `observedOpponent`（应搬进事实） |
| `opponent.next` | `Combat/CombatPairing.cs` 定 `pairingScope` | `combat_pairing` | `battle.pair`（展示，判“预告”不算） | `battles` | pairings 分支 | `opponent-next.mjs` 取每源最新 |
| `placement.final` | `SemanticFacts.cs` `CapturePlayerOutcome` 下最终名次 | `player_outcome`、`player_snapshot`(game_end)、`game_ended` | `placement.final`、`player.ended`（展示） | `placements`、`players`、`boundaries` | `sanitizeOutcome`、`sanitizeSettlement`、`recordsFor('outcomes')` 拼接 | `placement-final.mjs` |
| `survival.killable` | `CollectorEngine.cs` 开战帧；`SemanticFacts.cs` 开战保护 | `board_snapshot`、`combat_start_protection`、`combat_result` | 无 | `combatOpenings`、`protections`、`battles` | `sanitizeOpeningPlayers`、protections 分支、`sanitizeCombat` | `survival-killable.mjs` |
| `tavern.affordability` | `Recruitment/TavernUpgradeAffordability.cs` 下可负担 | `tavern_upgrade_affordability` | `player.tavern_tier`（展示）；`upgradeResourceProof` 在声明环节校验 | `affordability`、`selections` | `sanitizeResourceProof` | `tavern-affordability.mjs` |
| `tavern.upgrade` | `CollectorEngine.cs`；`Recruitment/RecruitmentTracing.cs` | `tavern_upgraded`、`player_activity`、`board_snapshot` | `player.tavern_tier`（展示） | `activities`、`combatOpenings` | activities 表 | `tavern-upgrade.mjs` |

另：铸币上限走 `Recruitment/CoinCapObservation.cs` → `coin_cap_snapshot` → `coinCaps` 节 → `rules/automatic-coin-cap.mjs` 的专用链路，任务 7 收进事实。`execution.confirmed` 没有自动来源，不在表内。

牵动最多的地方：除 `minion-play.mjs` 外，每个事实文件的导入闭包都是同一组 78 个模块（事实 28、`adapters` 8、`ingest` 18）。环路是 `adapters/fact-readers/source-inputs.mjs` → `ingest/integration/ingest-snapshot-clock.mjs` → `ingest-command-records.mjs` → 事实目录。事实定义里的 `sections` 写的是 reducer 节名（`battles`、`eliminations`），实际读的是清洗后的节（`combatResults`、`pairings`、`outcomes`），两套名字对不上；`claimKinds` 只用于依赖清单，提取代码不读声明。

## 只给展示、不进计分的声明

| 声明 | 读者 |
|---|---|
| `identity.name`、`identity.fullBattleTag`、`player.hero`、`player.hero_powers`、`player.trinket_lesser`、`player.trinket_greater`、`player.quest_rewards`、`player.triples`、`player.tribe`、`player.tribe_native` | `room-aggregator.mjs` → 公开房间 |
| `player.health_observed`、`player.health_end`、`player.armor`、`player.tavern_tier`、`player.leaderboard_current`、`player.leaderboard_place`、`leaderboard.snapshot` | 同上；计分另从 `players` 节读 |
| `battle.pair`、`battle.result`、`battle.damage`、`battle.actual`、`battle.ghost`、`battle.public`、`kill.actor`、`elimination.round`、`placement.final`、`game.ended`、`player.ended` | 同上；与对应事实是第二套推导，任务 3 改读事实 |

## 伴侣里已经下了结论的观察

| 结论 | 文件 | 原始观察也上报吗 | 处理 |
|---|---|---|---|
| 战斗胜负、致命、伤害合计 | `CollectorEngine.cs` `CompleteAttack` | 部分：攻防实体与攻击值上报，英雄前后生命与护甲只报差值 | 改报前后值，结论进事实 |
| 平局（双方棋盘清空） | `CollectorEngine.cs` `EndCombat` | 否 | 改报“清场”观察 |
| 最终名次、已出局、结算方式 | `SemanticFacts.cs` `CapturePlayerOutcome` | 是：PLAYSTATE、榜位、生命都在选手帧里 | 只报观察 |
| 出局回合证明 | `SemanticFacts.cs`、`Combat/EliminationEvidence.cs` | 是：`player_changed` 带生命跃变 | 只报观察 |
| 可升本、差额、计数 | `Recruitment/TavernUpgradeAffordability.cs` | 不可升时是；可升时 `SemanticEventProjection.Compact` 丢掉棋盘与手牌 | 一律上报棋盘与手牌 |
| 对手配对范围（预告或已定） | `Combat/CombatPairing.cs` | 部分 | 只报标签与阶段 |
| 棋盘完整（`friendlyBoardComplete` 等） | `CollectorEngine.cs` `CaptureBoard` | 否 | 例外：需要全部实体表，实体表不上传 |
| 开战保护（寒冰屏障、伤害上限、免疫） | `SemanticFacts.cs` `CaptureCombatStartProtection` | 否 | 例外：奥秘归属靠实体历史追踪，历史不上传 |
| 公开战斗表、组队名单 | `Combat/PublicCombatMemory.cs`、`Collector/IdentityBridge/` | 否（来自内存，不在日志里） | 例外：原始内存不能上传，只报读到的行 |

## 伴侣里与 Windows 绑定的代码

| 文件（`src/main/companion/` 下） | 做什么 |
|---|---|
| `Agent/WindowsSources.cs`、`Agent/AgentHost.cs` | 从注册表和 Program Files 找炉石日志与 `Hearthstone.exe`；`GetFileInformationByHandle` 认文件 |
| `Collector/Windows/`（`net10.0-windows`） | `WindowsLogPlatform` 改 `log.config`、按进程找安装位置；`PowerLogMonitor` 认文件；`EmbeddedIdentityRuntime` 启身份读取程序；`MainForm` 调试界面 |
| `Collector/IdentityBridge/Program.cs`（`net472`） | `OpenProcess` 读炉石内存（组队名单、公开战斗表） |
| `Agent/NativeSession.cs`、`Agent/Transport.cs` | DPAPI（`ProtectedData`）保管凭据 |
| `Agent/CardDataClient.cs`、`Agent/Contracts/AgentPaths.cs`、`Agent/LogConfiguration.cs` | LocalAppData 下的数据与卡表缓存；文件认定 |
| `Desktop/Overlay/OrbGlassBackdrop.cs`、`OverlayInstance.cs` | `SetWindowPos` 叠层窗口；命名互斥量单实例 |
| `Desktop/Runtime/CompanionActivation.cs`、`AgentSession.cs`、`DataDirectoryMigration.cs` | 注册表开机自启与互斥量；启动子程序与资源管理器；`SetSecurityInfo` |
| `Desktop/Updates/CompanionUpdateClient.cs`、`Launcher/Program.cs` | 启动 `Zoo.Launcher.exe`、`Zoo.exe`；`MessageBox`、注册表 |
| `Update/`（`CompanionProcesses`、`RuntimeDeployment`、`RuntimePrerequisite`、`UpdateCore`） | 结束进程、替换文件、从注册表与 Program Files 找 .NET 运行时 |

## 阶段 01 浏览基线时记下的读错

1. **首回合初始化榜导致 `board.recruitStart` 冲突（3 局）**。原因：伴侣在第 1 回合进入招募时就发 round_start 帧，此时游戏尚未排序，八人榜位都是 1（另有 7 局同样出现，只因空座不足八人而先落成缺证）。`board-recruit-start.mjs` 的 `boardValue` 把它判为 `invalid_atomic_board` 冲突，`automatic-observations.mjs` 见到一行冲突就让整格冲突，同回合后面的有效帧也救不回来。修在事实层：榜位不是 1–8 的排列时记为“初始化榜”缺证，保留原始来源，不算冲突；伴侣照常上报所见。
2. **公鸡无击杀时清单与 `kill.first` 的范围不一致**（读代码得出，未用真实对局复现）。清单（`rules/shared/postgame-obligations.mjs` 的 `reviewScope`）把核对范围截在公鸡自己的出局回合；`kill-first.mjs` 没有击杀时却用 `until(终局)` 向 `kill.coverage` 要覆盖，裁判照清单补齐后仍是 `combat_coverage_incomplete`。修在事实层：`kill.first` 的无触发窗口取“终局与本人出局回合的较早者”，清单直接读事实给出的 `candidate.window`，不再自己算一遍。

## 三层放不下的例外

- 棋盘完整性、开战保护、内存读取三项保留在伴侣，原因见上表：所需的实体表、实体历史或进程内存不上传。上报时附带判断依据（实体编号与证据串），事实层只验依据格式。
