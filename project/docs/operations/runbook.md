# 正式内测运维入口

## 2026-10-27 项目资料治理

长期约定、事实、思路与调查结果统一保存在 `project/`，从[文档分类入口](../README.md)查找。公开规则输入在 `project/data/rules-history/`，README参考截图在 `project/assets/screenshots/`；源码生成器与测试已同步路径。每轮及时回填结论、更新主站唯一总进度并清理无用过程文件，细则见[协作约束](../governance/working-agreement.md)。这次迁移只整理资料和路径，不切换部署、数据库或线上服务。

2026-10-27 采集器网页登录修复：默认按钮走v2设备配对，不调用`/collector/v1/authorizations`。浏览器打开当前站点`/collector-pairing.html?code=...`，登录网站后批准，再自动回到伴侣。若仍出现401 ACCOUNT_REQUIRED，先确认Desktop与Agent均已换成同一修复构建；仅更新网页不能修正旧客户端。不得清缓存来绕过未同步旧capture的归属保护。

设备批准后交接：成功批准会唤起伴侣，3秒或检测该设备建立session后尝试关闭授权页。首次浏览器协议确认需允许打开Zoo；浏览器限制自动关页时，页面显示完成提示及“打开伴侣”链接，可手动关页。新版包应先正常运行一次，注册指向本包的当前用户协议处理程序。已结束的登录流程收到回调也会恢复窗口，回调不能重新授权或改变账号。

本次状态检测同时更新网站与ingest，无数据库迁移。上线前运行`node --test tests/ui/pairing-handoff.test.mjs tests/ingest/pairing-status-http.test.mjs tests/ingest/website-pairing.test.mjs tests/ingest/store.test.mjs tests/ingest/gateway.test.mjs`、Desktop行为/Launcher检查与统一smoke；4177预览后通过`tools/release/publish.mjs`发布页面。停止或重启现有4175/4182仍须人工确认，保留原runner、认证与数据路径，先做一致性快照，恢复后检查公网健康、认证页和状态API匿名401。授权连接测试使用隔离账号/数据，不在真实房间创建测试capture。

退出与积压登录续修：点叉选择退出或托盘退出会停止采集、保证本地落盘并关闭后台；离线或有待传记录也可退出，重开后保留。v2设备已有积压时勾选隐私同意后直接网页登录原账号，无需先清队列；Agent以原deviceToken再次向服务端证明相同账号，再使用原capture继续。错误账号或撤销的原设备不会重绑旧记录；先保留原目录，不能清缓存绕过。需确保新包内Desktop与Agent同时更新；本机包可用`--check-web-login`、Desktop测试`--exit-checks`及Test-Lifecycle.ps1核对。该次退出修复本身无需停启服务。

定向入口：`dotnet build tools/zoo-platform/tests/Zoo.Agent.Tests --artifacts-path <zoo-work构建目录>`后执行该目录的`Zoo.Agent.Tests.dll --check-web-login`；真实默认Desktop/Agent链路用`node tools/ingest/desktop-default-e2e.mjs --output <zoo-work证据目录>`，构建也在该输出下，避免覆盖正在使用的Debug程序。统一`npm run test:smoke`仍是提交门槛。v2客户端更新页使用网站下载；旧签名更新流程仅保留给旧协议登录。隔离链路另修复了ingest无capture的状态查询保存空绑定导致首次capture返回409的问题；该网关修复上线需要人工确认后重启内测服务，并保留既有数据与恢复步骤。打包中间产物通过work-root.mjs写到zoo-work/builds，按原参数发布本机包，不发布更新源。

独立ingest开发入口与环境变量见 [服务说明](../../../services/ingest/README.md)。`npm run start:ingest`仅启动隔离网关/SQLite，不启动或替换线上网站；`node tools/dev/start-local.mjs`在随机或显式loopback端口联启隔离网站与ingest。R2协议、持久ACK和恢复流程见 [ingest-v2设计](../architecture/ingest-v2.md)。

R2验收顺序：运行`npm run test:ingest`与`dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests/Zoo.Agent.Tests.csproj -c Release`，再运行`node tools/ingest/desktop-default-e2e.mjs --output <zoo-work目录>`。报告必须同时出现成功ACK、非零`roomEvents`和`wire.frameBodyBytes`；S1同一局当前基准为50862 bytes。断线、409 reset、gap或401后不得手工清本地队列；Agent会重POST capture读取权威ACK并用新epoch chunk0恢复。ACK领先本地连续分配、回退或不连续时保持暂停，先保留SQLite副本排查，不删除observations或改ACK。

SourceReducer使用`source-v2-4` checkpoint版本；旧版本从持久事件重放。恢复关闭回合后的迟到事实依赖原始events回合索引，验收完成前不要清理frames/events。C4真实43段对拍、四切批、观战边界、局中血量和九场景证据见外置`round-20261026e/c4/acceptance.json`。

R3本地fixture入口为`node tools/ingest/loadgen.mjs --fixture <zoo-work/corpus/simulated-rooms-v2/manifest.json> --scenario standard-8-sources --speed 1`；它必须重新运行每个来源的Collector并使用与Agent相同的`br-stream-v1`和状态差量。公网入口为`node tools/ingest/c8b-public-full-run.mjs`，只从`ZOO_C8B_INTERNAL_TOKEN`、`ZOO_C8B_ACCOUNT_COOKIE`及`ZOO_C8B_PLAYER_IDENTITIES`读取秘密，不接受令牌文件。运行前须启用网站账号认证，并准备一个可裁判账号及80个同时唯一的玩家账号cookie；preflight失败会在创建房间前退出。公网10房长测需要替换4175/4182进程，仍须人工确认后才能执行。
计划 E 的测试分级入口为 `node tools/testing/run-tests.mjs changed [--base <ref>]`（改动验证）、`npm run test:smoke`（网站提交验证）和 `npm test`（阶段全量）。默认并发最多 12，可用 `ZOO_TEST_CONCURRENCY` 指定 1–16；冲突文件独占串行，历史耗时保存在外置 `$W/state/test-durations-beta.json`。隔离 worktree 由 Git common-dir 识别主工作区；建议显式设置 `ZOO_WORK_ROOT`，使测试子进程和旧工具也统一写到外置根。静态依赖图的覆盖限制及完整命令见 [测试入口说明](../../../tools/testing/README.md)。

SQLite主题7尚未上线；当前正式4175/4182仍使用主题1–6、PG55435。完整停写快照、55498隔离迁移、校验、配置切换及abb8e7f回退步骤见 [SQLite切线手册](sqlite-cutover-runbook.md)。C容量门槛失败不阻止D隔离演练，但仍阻止正式切线和账号委托上线。

2026-10-25监督器工具已同步：持锁实例写独立events.jsonl轮转日志，IO故障非零退出；任务内60秒、最多5次重试，维护正常退出0不重试。原生RestartOnFailure本机两次隔离验收未重跑，实际任务内重试已通过。PG runner的IPC兼容未验收，未启用beta自启任务。主站验收及维护标志恢复步骤见相邻主站project/docs/operations/runbook.md；重试等待期间保留.stop时，确认无活动监督器及目标端口监听后把标志移到外置pending-delete再恢复。

赛事静态模块在发布快照内合并，之后才计算hash和br/gz；不手工合并dist源码。修改发布打包时运行 `node --test tests/release-module-bundle.test.mjs tests/release-pipeline.test.mjs tests/integration/release-http.test.mjs`，并重新测量浏览器传输。新增计算式import、模块循环或共享状态的懒加载前，补相应行为验证；当前打包测试覆盖现有依赖图与五视角一致性。

更新：2026-10-24（America/Los_Angeles）。整体优化唯一总清单在相邻主站 `project/docs/progress/optimization-progress.md`；先读当前接续点。当前架构见 [architecture.md](../architecture/architecture.md)。

> 2026-10-24：`wip/beta-2026-10-24` 已按主题拆分并逐个全量验证：狮子规则、旧夹具、赛事模块/按需加载/SSE/静态服务与发布工具、采集器卡表与 Contracts、事件 schema、治理（CI/lint/冒烟调度/监督器）依次叠在 `topic/beta-governance`；`tools/release/`、`tools/maintenance/` 监督器与Node预检、`dist/js/tournament/main.js` 随该栈进入本分支。SQLite 切线（`topic/beta-sqlite-cutover`，含 `tools/formal-beta/sqlite-migration.mjs`）与账号委托（`topic/beta-account-delegation`）仍在主题分支，未进主线。正式进程重启前，新后端行为均未生效。

用户已停止功能开发与生产切换，当前优先整理文件文档。PG55435保留；账号委托仍为未最终验收改动（主站一侧在 `wip/main-2026-10-24`），SQLite 生产切线须先用停写快照迁移并经人工确认；不直接把这两个主题启动到生产。狮子规则已与主站一致（生效回合最后一个真实出局者），随下次经确认的重启生效。文件/样本/构建恢复见[工作区地图](../../../../动物园里有什么/project/docs/governance/workspace-guide.md)。

启动器可选 `-PreviewPort <0–65535>` 仅在显式给出时转发；`-PreviewPort 0`/服务 `--preview-port 0` 关闭预览，不传保持内测默认4177。0不再代表OS临时端口，隔离发布HTTP测试使用非零随机端口，不能碰线上4177。

## 启停与数据

旧正式兼容链仍可在本目录运行 `node tools/formal-beta/run.mjs --check` 预检，再使用现有 `tools/formal-beta/Start-Server.cmd` 或正式启动入口。网站4175、平台4182；SQLite为 `data/formal-beta/rooms.json.sqlite`，附件同目录 `attachments/`。PostgreSQL容器 `zoo-formal-beta-pg`，本机55435，数据库 `zoo_formal_beta`。

迁移验证使用独立的 ingest-v2 入口：`pwsh -NoProfile -File tools/formal-beta/start-v2.ps1 -CheckOnly` 只检查配置；实际启动可用同一脚本，或用 `restart-v2.ps1` 重新拉起。它使用独立 `data/formal-beta-v2/`、网站4175/4176和ingest4182/4183，不启动PG或Parser Worker；完整参数和停止方式见 [formal-beta-v2 操作手册](formal-beta-v2-operations.md)。旧入口在旧账号/技能迁移完成前仍保留。

新默认是无Parser、同进程共享SQLite，`--with-parser`显式保留PG/Worker恢复模式。旧部署未经迁移不能直接启动默认模式；`--preflight`在生命周期停服前验证迁移收据，`--sqlite-file`须位于配置dataDirectory内。源码修改不代表已运行进程加载；正式切线仍待执行，不要强停真实比赛。

## SQLite迁移与恢复

切换数据库文件或存储模式时，生命周期入口拒绝同时 `-ClearRooms`，并在停服务前返回；先保留全部数据完成切线，再对已启用的部署单独清理，避免按旧manifest清错库。已有deployment缺原runtime.json会拒绝启动，应恢复原密钥文件，不能生成替代。默认同库恢复不等待旧HTTP backoff，按原有队头与UOW同步恢复；恢复失败的事实保持未ACK，排查后重启，不手工删除收据。

`tools/formal-beta/sqlite-migration.mjs --target <旧网站库> --work-directory <仓库外新目录> --dry-run`通过PLATFORM_MIGRATION_DATABASE_URL读取源PG，不在命令/输出打印连接口令。工具只读REPEATABLE READ源事务，网站目标自动VACUUM快照，再导出新隔离SQLite；不覆盖target。逐表全列count/digest、外键和integrity检查通过后写迁移收据，保留27表历史。无execute/force后门，报告中cutoverPerformed=false。

验收后正式操作仍需：无活动对局→独立完整PG/网站备份→正常停写→最新数据隔离迁移→验证副本→将已验证文件作为新路径放到dataDirectory→显式--sqlite-file启动。保留原库/PG及deployment记录，恢复时正常停新服务，切回旧路径并用--with-parser。不得在线覆盖旧SQLite或删除原PG容器。当前真实备份演练证据为../zoo-work/logs/optimization/m3-real-backup-migration.json；这不是生产切线证明。

## 安全网

- 两站的备份计划任务统一由主站 `tools/maintenance/backup.mjs` 执行，默认 `D:\zoo-backups\`，每日04:00本机太平洋时间。主站 [备份手册](../../../../动物园里有什么/project/docs/operations/backup-runbook.md) 记录校验、保留和隔离恢复；本分支不安装第二个重复日备任务。连续三天仍需真实任务记录验收。
- 当前SQLite打开后、任何建表/迁移之前创建 `data/formal-beta/backups/pre-start-*.sqlite`，最多10份；快照失败即停止启动。只测试隔离副本，不直接改生产库。
- 本分支的身份映射、历史规则版本、裁判教程恢复三个迁移脚本默认预览，支持 `--dry-run`，与 `--apply` 互斥；写入前已有自动备份。不要将 `accounts-admin` 的账号管理操作误认为只读迁移预览。
- 签名私钥位置与保留既有信任根的规则见主站 [signing-key-runbook.md](../../../../动物园里有什么/project/docs/operations/signing-key-runbook.md)；不发布客户端或重生成原有密钥来验证迁移。

## 伴侣开发验收补充（2026-10-25 C 轮）

Core 首次干净 worktree 构建需要生成被忽略的 `Data/CardNames.zhCN.json` 和 `CardDefinitions.zhCN.json`（也可从现有可信检出复制，只作构建输入，不提交）；身份桥外部依赖通过 `ZOO_IDENTITY_LIBRARY_DIR` 指定外置依赖目录。Desktop 构建与所有手工 csc 更新工具必须同时编译 `UpdateCore.cs` 和 `RuntimePrerequisite.cs`。

.NET 行为测试项目为 OutputType Exe，使用 `dotnet run --project <测试csproj> -c Release` 并核对实际用例输出；`dotnet test` 的空输出/退出0不能作为执行证据。随后运行 `tools/zoo-platform/tests/Zoo.Update.Tests/test.ps1`、`tools/zoo-platform/src/Zoo.Launcher/test.ps1`，最后构建 Desktop 并运行 `Test-Interface.ps1 -OutputDirectory <外置目录> -Scenes loading`，该入口先执行不带 preview-scene 的真实 `--smoke-ui --data-dir`，再检查模拟 UI。所有命令使用系统 Node26、PowerShell7，设置 `ZOO_WORK_ROOT` 和外置 TEMP/TMP。不可把编译成功当作客户端已启动。

## 测试、存档与回退

排查“重开后未采集”时区分主动暂停和应用退出。普通退出保留自动重连意图；历史版本退出曾写入暂停时，通过伴侣“恢复连接”或正常 `handshake` IPC 恢复，不直接改缓存数据库。v2 身份展示的定向入口为 Agent.Tests `--check-companion-context`，同时检查退出后重开与主动暂停的不同意图；此入口不会宣称真实游戏中途恢复已通过。

赛事源码入口已改为dist/js/tournament/main.js和功能子模块；预览保持直接原生导入，旧经典script桥仅动态导入该入口。发布前跑tests/ui/tournament-modules.test.mjs并在真实教程房间验证，不只看未登录空页或旧源码loader。拆分后独立压缩有额外开销，新发布传输数据以总进度最新测量为准。

伴侣开发：Desktop现在只依赖Contracts，单独build Desktop不再顺带构建Agent；运行前须显式build Agent。发布脚本已显式Rebuild两个exe。Core/Replay/Parser及相关测试统一.NET10；已有双向新旧IPC的getStatus/shutdown与19项wire等价验证。进程内存只验过未配对空闲单样本，真实对局占用仍待测。

运行 `npm run test:smoke`，32个完整文件覆盖结算、选禁、自动技能、登录邀请、持久化及可见性。主站专属的十进制/解散迁移测试在本分支不存在，因此内测使用其结算调整UI和账号席位恢复测试；其余共享领域保留同样覆盖。日志到 `..\zoo-work\logs\optimization\beta\` 可通过 `ZOO_TEST_LOG_DIR` 指定。

初次现状存档为 `1b8c477`，已推送至 `origin/codex/formal-room-companion-beta`。这是部署源码快照，不代表旧全部测试通过。每轮验收后提交，当天有新提交时至少push一次；禁止提交data、运行令牌、原始采集日志和私钥。

页面发布使用 `node tools/release/publish.mjs --dry-run`检查，再不带dry-run发布；命令先smoke、hash/压缩/引用校验，再原子pointer切换。`node tools/release/rollback.mjs`切回逻辑previous，无需重启。dist修改在127.0.0.1:4177预览，共享真实后端、无独立数据隔离；发布/回退不操作数据库。生产当前是否已有pointer与新进程以主站总进度为准。

服务端代码回退：主站已删除 `rollback.ps1`，统一为 `node tools/release/rollback.mjs --target source --commit <sha> [--scope dist|lib|all] [--dry-run]`（页面槽位回退为默认 `--target pages`），本分支合入 `tools/release/` 后同样使用；核对server/lib兼容性后正常重启。运行时统一为系统Node 26（`C:\Program Files\nodejs\node.exe`，v26.7.0，不要求LTS），用户ZOO_NODE_PATH指向系统Node；原便携 `zoo-work/runtimes/node-v24.22.1` 已停用。身份桥默认依赖目录../zoo-work/dependencies/IdentityLibraries，允许ZOO_IDENTITY_LIBRARY_DIR覆盖。own-child监督器配置/注册/正常停服和日志轮转操作与主站[runbook](../../../../动物园里有什么/project/docs/operations/runbook.md)一致，任务名Zoo-Beta-Site、配置site=beta；注册默认dry-run，不自动启停现有服务。

本批已把两站32.7GB过程产物移到../zoo-work/workspaces；本轮再补整理34棵旧artifacts/bin/obj树，4,965,194,076B，SHA恢复manifest位于../zoo-work/logs/optimization/stage5-docs-20261024。主站28份、本分支55份完成checklist及新增历史验收/版本说明见归档索引。真实Power.log索引在../zoo-work/samples/benchmarks/core-parser-20261024/samples.json。真实数据/构建包不提交。Zoo-Work-Archive每日05:10已注册、首次真实exit0；候选0，不表示已压缩数据。ZIP逐文件SHA/CRC通过后才可显式清源。


## 计划 E 返工状态（2026-10-27 收尾）
R1/R2返工及吞吐修复已合入本分支：每帧成本不再随房间历史增长，房间seal与帧原子提交，重启后由room_events、control_records和来源摘要重建房间，review按(key, reason)分槽。吞吐基准用`node tools/ingest/bench-throughput.mjs --fixture <prepared.json> --rooms N --batch 27`；短时容量评估用`node tools/ingest/c9-capacity-run.mjs --fixture <prepared.json> --profile 100-burst --window-ms 120000`（`--rooms`、`--kill-at 0.5`可选），默认只跑约2分钟，不跑整局。公网10房间与1000房间分片按用户决定暂缓，先跑通单房间。开发验证仍用`tools/formal-beta/start-v2.ps1`或`tools/dev/start-local.mjs`；证据写入`../zoo-work/logs/optimization/round-20261026e/`。

伴侣已登录但不显示动物/网页接入标记时，分别检查 v2 `/status` 顶层私有 `companionContext` 与网站房间 `formalCompanion.connections`。唯一活动座位、当前规则版本和账号归属都须成立；登录成功本身不代表已入房。网页连接由经认证设备心跳维持，默认20秒后显示断开；重启后不会沿用旧在线记录。不要把私有上下文塞进公共capture context或清缓存来绕过检查。定向回归：`node --test tests/ingest/companion-state.test.mjs tests/ingest/authority.test.mjs`，包含真实鉴权v2 HTTP、网页SSE、重复心跳不改revision及TTL断开；线上停启仍按人工确认规则执行。

## 2026-10-27 构建目录收敛

最新采集器固定在 zoo-work/builds/collector/latest，先核对manifest与输入后复用。旧占用包、验证producer迁移与协议入口恢复见[构建登记](../governance/builds.md)。历史孤立serverbuild已清理，正式release的current/previous仍由发布工具维护。
