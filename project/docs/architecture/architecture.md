# 当前架构与分支边界

## 2026-10-27 项目资料治理

长期约定、事实、思路与调查结果统一保存在 `project/`，从[文档分类入口](../README.md)查找。公开规则输入在 `project/data/rules-history/`，README参考截图在 `project/assets/screenshots/`；源码生成器与测试已同步路径。每轮及时回填结论、更新主站唯一总进度并清理无用过程文件，细则见[协作约束](../governance/working-agreement.md)。这次迁移只整理资料和路径，不切换部署、数据库或线上服务。

2026-10-27 网页登录入口已接入 ingest-v2：Agent 创建 `/ingest/v2/pairings`，Desktop 仅接收同源配对页与公开请求ID；网站登录账号批准后，Agent 使用仅留在自身的设备秘密调用 `/ingest/v2/sessions`。`AccountSessionCredential.Protocol`区分旧凭据与v2身份；记住登录仍用当前Windows用户DPAPI。冷启动须重新核对服务返回账户，身份不符硬暂停。已有v2设备含积压时仍允许发起网页登录；批准后私下复验原设备，服务端账户与网页账户、已有本地归属均一致才复用原device/capture，并更新原设备session；不重绑、不重置ACK/encoder/来源和待传记录。取消、退出及归属变化在最终落盘前再次核对。旧原生账号包装的同设备路由在后续tick中保留parser和源，先落盘已有批次再转v2，不走ResetNativeUser。v2房间状态走`/ingest/v2/status`，不再进入旧原生握手/任务链。IPC新增`loginProtocol`，Desktop对v2使用网站下载更新，不能等待已退役的原生更新票据。

设备批准响应只返回公开的pairingId、deviceId和同源statusUrl。授权页用既有`zoo-companion://authorization/?state=<pairingId>`唤起窗口；URI只提供唤起提示，登录凭据始终留在Agent。已完成轮询的现有窗口也会恢复，只有尚存且匹配的登录流程才使用回调提示。授权页每250ms检测本人批准的该设备是否已建立有效session，连接成功或批准后3秒尝试关页；浏览器拦截时保留手动打开伴侣链接并提示手动关页。离开页面会中止轮询与计时器。

网站`GET /api/ingest/v2/pairings/<pairingId>/status`经账号与同站来源校验后，以内部token代理只读POST到ingest。存储查询限批准人、已使用且未过期配对、未撤销设备及当前generation；connected表示该设备存在未过期session，不依赖房间或capture。其他账号、失效配对统一不可用；响应仅含pairingId与布尔值，禁止缓存，无schema迁移。

普通桌面退出依赖停止读取、已解析批次本地落盘和Agent实际退出，不依赖网络队列清空。退出IPC可越过等待网络的普通请求队列；Agent设置退出栅栏，迟到登录结果不能重新启用读取。Desktop同时围住前台重连、后台恢复和已启动未建锁的子进程，后台确认停止并释放锁后才关闭托盘；停止或后续更新/迁移回调失败时恢复界面与显式重连能力。

计划 E 的目标协议、来源分类、双侧状态机、SQLite恢复及旧模块迁移边界见 [ingest-v2设计](ingest-v2.md)。R1/R2返工后，Desktop默认启动的Agent仅走ingest-v2；客户端和网关使用`br-stream-v1`连续Brotli q6与`state-delta-v1`，开发入口为`npm run start:ingest`。当前线上内测仍使用原PG平台，返工验收不能当作生产切换。

C4模块已验收：SourceReducer按回合索引，只重提取dirty回合，关闭回合原事件从内存释放、迟到事件经SQLite回合索引读取；checkpoint才序列化完整紧凑摘要，逐帧归约与外层组提交共享可回滚事务。独立入口以`source-v2-4`版本加载该归约器，capture原始上下文与网站权威房间上下文分开保存；精确全BattleTag名称提升为身份/claim字段。RoomAggregator提供分类、证据优先级、稳定身份、公开补全/冲突和覆盖分母。冻结Core df8f6123的43段T-REAL、精确观战区间、332初始血量状态与381有序变化、九场景3321覆盖槽位均匹配，证据为外置C4的acceptance.json及其独立报告。

C5规则证据已验收：`evidence-rules.mjs`为28个稳定`animalKey`声明claim kind、摘要section和回合边界，reader只读SourceReducer摘要并隔离owner-private证据；旧规则对拍见 [golden diff](ingest-v2-golden-diff.md)，43局前缀校验无错误。网站 adapter 对接仍属C6，不能将C5 reader当作线上结算入口。

发布构建先捕获完整dist内存快照，再用固定版本esbuild合并赛事入口的静态ESM依赖，随后执行hash和预压缩。只压缩空白，不启用tree shaking或标识符压缩；按需模块保持外置并重定位引用。模块只从已捕获快照解析，拒绝包导入、缺失文件和越界路径。源码预览继续加载小模块，发布产物的单入口用于减少请求和恢复共享压缩字典。

核对日期：2026-10-26（America/Los_Angeles）。唯一总进度在相邻主站 `project/docs/progress/optimization-progress.md`。D1优化69ae0f6已在双站验收上线，生产继续PG55435与默认reference。D2设计/D3.1–3.4只在隔离topic/beta-reducer-perf（8f463d7）；3.5 CPU p99超过三倍预算，按计划停止，不切incremental默认，不合入/部署隔离增量reducer，不进入后续投影/journal/容量阶段。完整可变输入校验与独立输出仍有O(N)成本，缓存不是整体O(batch)证明。主题7/8仍未合生产，不切SQLite；证据round-20261026d/stage3/3.5。进程PID只见带时间的运行证据，不在架构中固定旧值。

## 主站

`master` 工作区的 `server.mjs` 使用 `node:http`，正式端口4173，页面源位于 `dist/`。赛事规则在 `lib/tournament.mjs`、`lib/skills.mjs`，浏览器通过HTTP动作与SSE可见性投影同步房间。账号、讨论、成就和房间共用 `data/rooms.json.sqlite`，采用SQLite WAL；附件位于 `data/attachments/`。

主站负责页面、讨论、个人主页、成就、动物资料和权威赛事规则。规则变更须移植到内测并验证；不能用另一分支整文件覆盖规则或房间UI。

## 正式内测

正式工作区分支为 `codex/formal-room-companion-beta`，网站4175、Fastify平台4182；网站SQLite与平台PG55435仍分开。主题7 `topic/beta-sqlite-cutover`/`wip/beta-2026-10-25`为737df0b：新默认启动器在同Node运行两监听器，共享网站SQLite WAL句柄；fact、房间、命令回执和outbox同同步事务提交，权威await在事务外、队列内重验。该架构仅在隔离分支验证，尚未生产启用。

主题7的 `--with-parser` 保留PG/Worker恢复路径；旧abb8e7f不支持此参数，不传 `--no-parser` 就默认PG。生产容器 `zoo-formal-beta-pg`（55435）不停不删。主题7遇旧部署且无迁移收据会拒绝启动；最新备份的27表隔离校验及八账户整链按总进度记录。正式切线必须停写、最终快照恢复到55498再迁移和校验，不能直接迁移生产库。切线/回退见 [专用手册](../operations/sqlite-cutover-runbook.md)。

主题7的路径为 Agent → Core本地解析 → 紧凑语义事件 → 直接fact物化 → 房间事实 → 网页，默认不启动Parser；当前生产仍保留PG/Worker。兼容Worker模式保留原factId/runId/receipt与fencing合同。签名卡表按build提供给Agent，有界下载、签名验证与原子缓存后安装目录；未知build仍明确标记未匹配，不能假装采用默认版本。原始争议日志独立归档、规则推导服务端化、完整事件schema与模拟退役尚按总进度推进。

计划E的 ingest-v2 旁路 runner（`tools/formal-beta/run-v2.mjs`及 `start-v2.ps1`/`restart-v2.ps1`）使用独立SQLite和两个本机监听器，不加载旧 platform bridge、PG或Parser Worker。网站按持久cursor读取封存后的`room_events`；公开字段投影、正式领域动作、application幂等记录和cursor在同一个网站SQLite事务提交，提交后才经既有逐viewer鉴权SSE发布。私有或未映射kind会使整批回滚，不能进入房间或SSE。它是旧正式账号/技能链迁移期间的可复现验证入口，旧 runner 的兼容边界和删除门槛记录在 `round-20261026e/c6/formal-beta-migration-blocker.md`。

伴侣包括 Launcher、Desktop、Agent、Updater。2026-10-24 起移除 BepInEx GameBridge 插件（`tools/game-bridge/`、Agent 插件安装器、`%LocalAppData%/Zoo/GameBridge/identity.json` 读取与桌面插件提示）；0.1.25 起安装包不得含 `plugins/`/`bundled-plugins/`（`verify-client.mjs` 校验）。当前局恢复保留 `CurrentGameBootstrap` 的已存连接证据路径，插件身份证明路径默认关闭（仅测试注入）；Core 的 `hsmod_presence_bridge` 来源标签未改；HearthMirror 外部身份桥于 2026-10-25 从主站回迁：新增 `PresenceIdentityReader` 反射读取已在场的账号（只读补充，账号未在场时不补），并加入 `audit-power-identities.py` 与 `PowerIdentityChecks` 的 power 身份审计，`ParticipantIdentityFallback` 与 IdentityBridge 用例同步。Launcher、Updater 与 Desktop 在切换目录或安装前统一预检运行环境（`RuntimePrerequisite`、`checking-runtime` 阶段、Launcher「动物园 · 运行环境」对话框与「重新检测」）；安装器拒绝含 `plugins/` 的补丁。更新回滚仍用内测自身的 delete-previous 事务模型，不引入主站保留上一版目录的路径。完整BattleTag与身份冲突仍须按现有证据边界处理。

伴侣内置「日志模拟」（Agent `SimulationSession/Playback`、`ReplaySampleCatalog`、`simulation*` IPC、桌面模拟页、握手 `simulation` 字段与 live-test 模拟房/`assign-owls`）已删除，平台与 live-test 扩展对 `simulation` 字段返回 400。旧 `tools/live-test` 单人测试启动脚本（run/start/restart/build-client/prepare-client 等）退役；`lib/live-test-automation.mjs`、`live-test-rankings.mjs` 仍被正式代码依赖而保留。开发重放改用 `node tools/dev/start-local.mjs [--fixture <Power.log>]`：只监听 127.0.0.1（默认 4190/4191，拒绝主站/内测端口），数据在 `zoo-work/runtime/dev-local`，需本机一次性 PG（`ZOO_DEV_DATABASE_URL`），`--fixture` 以 `Zoo.Agent --fixture-input` 重放；样本库在 `zoo-work/samples/battle-collector`（见 `tools/battle-collector/samples/README.md`）。

旧部署仍以本地账号库为权威。主站委托登录/一次性Oracle交接的部分实现在 `topic/beta-account-delegation`（主站一侧在 `wip/main-2026-10-24`），尚未完成fresh独审、完整集成及部署，不进主线。1013狮子规则已按主站权威移植：生效回合最后一个真实出局者为裁决对象，不再按招募开始存活排名或开战前投降判定；正式进程重启后生效。两站网页结构独立。

## 页面发布与安全网

赛事页面使用dist/js/tournament/main.js原生ES modules，runtime共享状态、composition装配依赖，功能模块以viewActions/viewState别名引用，避免原局部变量遮蔽。旧tournament.js经典script动态导入同一入口；正式/四演示共用这些控件，模拟资产保持独立。永久动物键经明确规则版本映射兼容旧ID，完整业务animalKey迁移继续待做。历史测试loader只帮助旧切片用例，真实原生导入与五视角完整房间初始渲染独立验收。

伴侣依赖现为Desktop → Zoo.Agent.Contracts（IPC客户端、消息及启动边界），Agent → Contracts + Core；Desktop不再引用Agent/Core实现。Core及Replay/Parser/相关测试统一net10。生产发布显式重建Desktop和Agent两个根项目，不依赖Desktop项目引用顺带构建Agent。卡名资源仍被Core语义ID推导使用，尚未隔离；同口径完整应用去重体积增加12,916B，不能把Desktop单独目录减少6.83MiB当成全包缩减。

同库启动恢复会忽略旧HTTP传输的retry等待时间，按原capture队头顺序同步穷尽历史outbox；每次仍走共享room queue/UOW，只有commit后ACK/广播，失败则启动终止且原队头保持未ACK。没有恢复跨库HTTP轮询或新增后台timer。已有deployment缺runtime.json一律拒绝创建新密钥，先恢复原凭据。

测试入口拆为执行器 `tools/testing/run-tests.mjs`、静态依赖选择 `test-selection.mjs` 和调度/耗时持久化 `test-scheduling.mjs`。选择器沿相对 import 反向传递依赖，服务入口或测试工具修改时合并冒烟；调度器先执行并发池，再独占执行 Windows 进程、固定端口与维护冲突组。外置耗时按主站/内测分文件保存，作为调度提示，不参与断言或跳过决策。

本批代码为SQLite添加启动前快照：打开后、任何建表和迁移前执行 `VACUUM INTO`，保留10份，失败即停止启动。运行中的服务需在正常维护重启后加载新代码，磁盘改动不代表旧进程已启用。

备份、恢复、回退和签名位置见 [runbook.md](../operations/runbook.md) 及其专项手册。备份只复制已提交SQLite WAL视图，不直接复制在线数据库文件。内测部署快照 `1b8c477` 已推到远端。

M1代码通过逐请求release/pointer.json的逻辑current/previous选择immutable versions目录，发布hash重写/预压缩后原子切换，回退无需重启。旧页面hash资源仍可访问保留版本；稳定别名只读当前。无pointer时读dist，损坏pointer报错。loopback预览4177读dist/no-store、不压缩，共享真实后端。认证/Oracle资源保留no-store，侧车不可独立URL访问。HTML与roles ETag，JSON/SSE协商压缩；SSE按房间视角HttpOnly cookie、旧token暂兼容。动物历史、内测卡牌视觉JSON及教程资料按需读取；正式/四演示共用原控件和独立模拟资产。实际启用状态见runbook和总进度，不把隔离构建当正式发布。

两站过程work/outputs已外置../zoo-work/workspaces；本轮补整理34棵旧artifacts/bin/obj树，保留原相对路径及SHA恢复manifest。身份桥依赖在../zoo-work/dependencies/IdentityLibraries，构建支持ZOO_IDENTITY_LIBRARY_DIR。数据库仍在受忽略data。Node预检/CI/源码护栏和own-child监督器已在存档分支 `wip/beta-2026-10-24` 实现，内测主线已合入主题1–6及监督器修复；运行时统一为系统Node 26（不要求LTS），过程产物根由 `tools/maintenance/work-root.mjs` 解析为两仓库同级 `../zoo-work/`（`ZOO_WORK_ROOT` 可覆盖）；内测自启任务尚未注册；原55份完成checklist及本轮新增历史记录见[archive索引](../archive/README.md)。

## 伴侣更新预检职责（2026-10-25 C 轮）

`Zoo.Update/RuntimePrerequisite.cs` 独立承载 runtimeconfig 解析、全局 x64 .NET 安装检测与缺失提示；`UpdateCore.cs` 保留签名、下载和安装事务。Desktop 用显式 Compile Link 引用这两个文件，Launcher、恢复工具与更新测试的 Framework C# 5 编译清单必须同时包含二者。预检沿用 apphost 的 Global 搜索，不采用 DOTNET_ROOT 覆盖；同 major/minor 按最高受支持 patch 检查文件完整性，损坏新 patch 不回落掩盖。旧编译器告警抑制使用数值 `649`，不使用 `null!`。

Collector 的名称、完整 BattleTag 和真实账号谓词由 `NameResolution` 统一，Core 状态机及现有 tracing partial 调用同一实现，不改变事实来源或身份可信度。`CollectorEngine.cs` 与 `UpdateCore.cs` 仍是历史超限文件，本轮只迁出独立职责；后续按状态机边界与安装事务逐块拆分，不增加新职责。

## 文档权威

伴侣普通退出的 `stop` IPC 携带 `forExit:true`：停止本次读取和安全落盘，但不覆盖 `nativePaused` 的用户选择，记住登录的下次启动仍经网站权威握手后恢复。用户主动暂停继续持久化，旧 Agent 可忽略新增参数。退出不依赖待传队列清空。

2026-10-25同步主站监督器工具：独立events.jsonl按5份历史轮转，持锁实例记录生命周期、退避、维护和IO故障，故障非零退出；任务入口run-site-task.mjs提供60秒/最多5次重试，正常维护退出不重试。主站真实Windows隔离任务已验证60.094秒后重跑。内测PG runner的IPC断开兼容尚未验收，本轮仅同步源码和测试，未注册或启用beta任务；现有PG55435与4175/4182进程未改动。

- 当前实现：本文；运维入口：[runbook.md](../operations/runbook.md)。
- 跨轮需求、验收与下一步：相邻主站 `project/docs/progress/optimization-progress.md`。
- 测试失败证据：本分支 `project/docs/testing/test-triage.md`；主站在主站同名文档。
- `archive/history/platform-architecture-kickoff-2026-10-15.md` 是历史设计，不能用其中的云端解析目标覆盖当前本地解析事实。


## 计划 E ingest-v2 返工（2026-10-27）
R1/R2已完成真实Desktop默认链与`br-stream-v1`/`state-delta-v1`。R3代码改为从`simulated-rooms-v2`的`standard-8-sources`逐来源重新运行Collector，以原始时间1倍速发送，并以真实房间SSE连接分别统计首快照和后续字节。旧C8b的合成单POST/status请求与旧C9数字均不再作为验收证据。公网R3.3必须先启用账号认证，并提供一个认证裁判及80个同时唯一的真实账号cookie；工具先逐个校验权威accountId/name，再创建房间。未取得公网报告前，R3、R4和计划E均不得标完成。

### v2 本人动物上下文与连接状态

`lib/ingest-companion-state.mjs` 由网站账号与唯一本人活动座位产生私有 `companionContext`，复用正式动物目录、规则版本映射及 `formal-native-context` 生命周期。它是 `/ingest/v2/status`、capture创建与frame响应的顶层字段，不进入公共 `context`、ingest持久来源摘要或 `room_events`。无唯一房间返回显式 null；结束阶段收起动物。长期动物身份为 `animalKey`；历史数字 pick 仅在冻结规则版本适配边界解释。技能操作仍以网页为准。

此处冻结身份映射与现有网页 `dist/js/tournament/animal-identity.js` 一致（例如 `goshawk`、`white-wolf`、`mandarin-duck`），并有逐动物一致性回归。目录只有当前发布版本；房间历史版本与目录不一致时动物和技能文案保持空，不用当前规则重解释历史数字。

只有经 ingest 会话鉴权后传来的 deviceAccount/deviceId 能产生网站伴侣心跳。网站内存保存设备活性，按账号归属与当前活动座位投影既有 `formalCompanion.connections`；20秒无心跳转断开，多个设备合并。在线、断开及换房边沿经既有事务持久化一次房间revision并推送SSE，重复轮询只更新时间，不反复改变context revision；进程重启后需新心跳才显示在线。私有动物上下文不参与公共连接投影。

