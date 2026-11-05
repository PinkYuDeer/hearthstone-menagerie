# 对局实时信息后续（2026-10-28，quick-coder 执行清单）

分支 `codex/formal-room-companion-beta`，起点提交 `e0a3a64`。每完成一节：跑对应测试 → 按实际作者提交 → push → 按「部署」生效。完成后在本文件勾选并写一句验收结果。

## 已经生效的现状（勿重做）

- 伴侣上传恢复：无 sessionId 的控制事件不再暂停上传；`session_context`/`role_changed` 为基础事件；无服务端计划时用 `SemanticCapturePlan.IngestV2Default()`；本机视角明细事件（recruitment/board/affordability）标为 private。
- ingest 用来源自己观测到的身份（完整 BattleTag/账号）绑定本机席位（`services/ingest/classification.mjs`），网页已显示英雄、生命、酒馆等级。
- ingest 新增 `player.armor`、`player.hero_powers`、`player.trinket_lesser/greater` 声明，网站投影到 rosterStatus；存活者排在出局者上方。
- 组队名单走 status 心跳 + revision 回显（`party`/`partyRevision`），是本清单 A、B 的参照实现：`lib/ingest-companion-state.mjs`、`lib/ingest-party-roster.mjs`、`tools/zoo-platform/src/Zoo.Agent/PartyRosterMonitor.cs`。
- 伴侣端已在 status 心跳附带当前对局的选择事件：`SelectionStatusMonitor.cs`（字段 `selections = { schema:1, revision, events[] }`，期望网站回显 `selectionsRevision`），事件即上传给 ingest 的原始 `event` 结构（kind/eventId/sequence/sessionId/gameRound/phase/observedAt/data）。
- 网关已把 status 里的 `party`、`selections` 原样转给网站 resolve-capture（`services/ingest/gateway.mjs`）。
- `lib/formal-hero-selection.mjs` 已加 `hero_power`（芬利）、`quest_reward`（德纳修斯大帝）类别与 `catalogCardType()`；`lib/ingest-selection-previews.mjs` 已实现 `sanitizeSelectionReport`（把候选全为英雄技能/`BG\d+_Reward_` 的 discover 改标为这两类）、`selectionsRevision`、`selectionsSignature`、`projectRoomSelections`，但**尚未接入网站**。

## A. 选择面板接入网站（英雄四选一、饰品、黑暗之赐、芬利技能、大帝任务）

- [x] `lib/ingest-companion-state.mjs`：把 `record` 里 party 的「省略=保留、null=清除、回显 revision、换房/换座清除、离线清除」逻辑泛化为 party 与 selections 两种上报（selections 用 `sanitizeSelectionReport`/`selectionsRevision`），新增 `selections(roomId)`（只取在线且席位属于该账号的设备，返回 `[{ playerId, selections }]`）与 `selectionsRevision(deviceId)`；`signature` 加入按 playerId 排序的 `selectionsSignature`，使选择变化触发房间推送。
- [x] `server.mjs` resolve-capture：`body` 有 `selections` 时传给 `record`；响应加 `selectionsRevision`。
- [x] `server.mjs` `refreshRoomProjection`：有上报且观看者是裁判或入座选手时，`formalCompanion.selectionPreviews = projectRoomSelections(room, reports, viewer)`（保持 `formalCompanion.enabled`）。确认选手看不到他人的选择、裁判看到全部（投影器已实现）。
- [x] 浏览器：`dist/js/hero-selection-preview.js` 的 `labels` 加 `hero_power: '英雄技能'`、`quest_reward: '任务奖励'`；`dist/js/tournament/selection-previews.js` 裁判席位栏与选手右侧栏的 categories 加入这两类。
- [x] 卡牌目录没有任务奖励卡：确认 `tools/battle-collector/update-web-card-visuals.mjs` 能否加入 `BG*_Reward_*` 卡（名称、文本、图），能则更新 `dist/data/battlegrounds-card-visuals.json`；不能则在本文件记录原因（届时显示「待识别卡牌 <cardId>」）。
- [x] 测试：新增 `tests/ingest/selection-previews.test.mjs`（清洗、非法整体丢弃、改标芬利/大帝、裁判见全部/选手只见自己、回显与清除）；在 `tests/ingest/companion-state.test.mjs` 端到端里加一段：status 带 selections → 裁判 SSE 出现 `selectionPreviews`、`selectionsRevision` 回显；UI 测试覆盖新标签。
- [x] 视角同步（`.cursor/rules/room-view-parity.mdc`）：`lib/demo-selection-previews.mjs` 的演示示例加一条芬利英雄技能选择，教程文案提及选择面板。

A 验收：ingest138/138、UI/四视角41/41、smoke423/423与lint通过；实际Agent选择接线已补齐，runner147项通过（符号链接子夹具未执行另记）。部署结果见验收记录。

## B. 「匹配中 / 正在连接」状态

现状：伴侣 `LocalSemanticCollector.Matchmaking`（`MatchmakingObservation(Stage, ObservedAt, AttemptId, Sequence)`，Stage 为 matching/connecting/waiting_hero_selection/idle）只用于旧原生会话；网站只有演示适配器会设 `formalCompanion.matchmaking`，浏览器渲染已存在（`dist/js/formal-companion.js` 读 `room.formalCompanion.matchmaking`）。

- [x] Agent：仿照 SelectionStatusMonitor 新增 `matchmaking` 心跳字段 `{ stage, observedAt, attemptId }`（revision 回显 `matchmakingRevision`；idle 时发 null），变化时唤醒主循环。
- [x] 网站：presence 存每设备最新 matchmaking（同 A 的泛化机制，离线清除）；`refreshRoomProjection` 在 `pregame`/`playing` 且本局尚无对局事实时设 `formalCompanion.matchmaking = { stage, roomId, roundNumber }`（取任一入座选手的最新非 idle 状态）。
- [x] 测试：Agent 心跳体检查；网站 presence 与投影；UI 已有演示测试，补一条真实投影。

B 验收：Agent runner149项通过（既有symlink子夹具权限跳过另记）；网关17/17，网站/真实UI/演示定向68/68，ingest143/143、smoke423/423、lint通过。

## C. 重建伴侣时优雅停止（避免丢失进行中的对局）

现状：`publish-windows.ps1` 的 `Stop-PackageProcesses` 直接结束进程，重启后采集器「从现在开始」等待下一局（`authorization_resumed_from_now`），当前对局后续数据丢失。Agent 已有 IPC 操作 `shutdownForUpdate`（保存解析批次、保留采集意图，`AgentHost.cs`），客户端 `AgentIpcClient(dataDirectory)`（`Zoo.Agent.Contracts/Ipc.cs`）。

- [x] 为 `Zoo.Agent.exe` 增加一个只发 IPC 的命令行模式（例如 `--request-shutdown-for-update --data-dir <dir>`），数据目录取自包根 `Zoo.config.json` 的 `dataDirectory`。
- [x] `Stop-PackageProcesses` 先调用该模式并等待最多 10 秒，再结束仍占用文件的伴侣进程（保留现有 Restart Manager 识别与提权回退）。
- [ ] 验证：对局中重建后，重启的伴侣继续当前对局（spool `idleCoverageDiagnostics` 不出现 `authorization_resumed_from_now`，ingest ack 连续增长，网页继续更新）。若仍从现在开始，查 `LocalSemanticCollector` 的 `resumed`/`authorizedTails` 条件并记录结论。

C 实现/隔离验收：四组dotnet命令退出0（Agent153、Desktop645、Collector336、Identity117；Agent/Desktop符号链接子夹具未验另记），同局第二局/选择/半行/序号/ACK回归已通过。正式伴侣0.1.24/build1793187569202已构建一次并发布更新源，安装包57文件、签名应用53文件及公网更新清单验证通过；便携候选门控因安装配置而失败，原始结果保留，未计通过。真实对局跨更新仍未验证，上项保持未勾选；详见验收记录。

## D. 暂缓与已知风险（记录即可，不实现）

- 不在对局外上传积压：每台设备一个长期 capture、游戏 ID 是占位 `agent-<captureId>`，旧局事件可能混入新房间。前提是按对局拆分 capture。
- 出局选手显示生命 30 等旧值：`lib/ingest-room-projection.mjs` `updateFact` 对 `player.health_observed`/`player.health_end` 取最后到达的事实，不看回合；调查是否应按 gameRound 取最新。

## 规则提醒

- 测试数据不得使用真实 BattleTag/账号（用虚构值）；Node 26；PowerShell 脚本用 `pwsh` 运行；不用 `git stash`；只提交本节文件，`.claude/` 不提交。
- C#：`dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests`、`Zoo.Desktop.Tests`、`tools/battle-collector/tests/Zoo.Collector.Tests`、`Zoo.Collector.IdentityBridge.Tests`；JS：`npm run test:ingest`、相关 `node --test` 文件、`npm run test:smoke`、`npm run check:lint`。未运行/失败/跳过不得记为通过。

## 部署

- 网站/ingest：`node tools/formal-beta/restart-live.mjs`（内测重启无需确认，脚本自带预检与公网探测）。
- 页面：内测 `dist` 原地生效，无需发布。
- 伴侣：先跑上面的 C# 测试，再 `pwsh tools/zoo-platform/publish-windows.ps1 -ServerUrl https://test.pinkyudeer.asia -SkipTests`（构建到 `release/companion/` 并发布更新源；运行中的伴侣会被结束并自动重启，可能弹 UAC）。

## E. 实测问题的逻辑修复（2026-10-28 第二轮验收，quick-coder）

分工：本节只改数据与投影（`services/ingest/*`、`lib/ingest-*`、`lib/formal-demo-adapter.mjs`、`server.mjs`、伴侣 C#）。**不要改** `dist/js/formal-companion.js` 的行渲染、`dist/css/formal-companion.css`、`dist/js/hero-selection-preview.js`、`dist/css/hero-selection-preview.css`——主 Agent 正在重设计「对局实时信息」区域与选择动画，只按下面约定的字段读取数据。

- [x] E1 英雄没有进头像：过滤空/占位及选英雄阶段观察，正式英雄按回合生成，迟到旧轮不回退；同轮异值仍复核。真实空英雄根因及36/36定向通过见验收记录。
- [x] E2 对局结束后网页停在第10回合：新增已绑定本人来源的gameOver与可证名次行显示，不改完整终局结算门控；gameRound保留最后回合作历史，liveStage明确game_over。49/49定向与真实HTTP/SSE夹具通过。
- [x] E3 实时阶段字段：liveStage为waiting_start/matching/connecting/hero_selection/in_game/game_over，含可证gameRound及稳定since；取消回waiting_start，四视角演示使用同一归约。投影/演示与HTTP/SSE通过。
- [x] E4 文档：`project/docs/architecture/ingest-v2.md` 已记录liveStage、gameOver、英雄回合与来源契约。
- [ ] E5 实测停传：只读实测本机round13仍采集，服务端ACK4840/round10不再增长、待传累积；查HTTP响应读取和上传等待，补完整响应超时/恢复ACK回归后构建并验证真实续传。

E实现与部署：cef8a6f、ed4a449已push并原地重启；ingest164/164、smoke423/423（0skip）、lint通过，四组C# runner155/645/336/117退出0（既有symlink子夹具未验另记）。正式伴侣0.1.24/build1793199090161只构建一次，安装包57文件、签名应用53文件、全部blob及公网签名清单一致性通过。

真实边界：新包启动后已waiting_game，同capture保留，ACK4840/队列268；当前无游戏，按现行开关未补传。未新增authorization_resumed_from_now，但源已消失导致source_missing_after_restart，不能据此计C通过。用户“正在调整，之后开”，C及E5真实续传待下一场验收；字段HTTP/SSE证据为隔离环境，不冒充真实账号API。
