# 正式内测运维入口

<<<<<<< HEAD
=======
C3的独立ingest开发入口与环境变量见 [服务说明](../services/ingest/README.md)，`npm run start:ingest`仅启动隔离网关/SQLite，不启动或替换线上网站；`npm run test:ingest`验证新链路模块。网站resolve与本地一键启动在C6接入前，不把网关启动当端到端完成。

C4入口已启用`sourceFactory`与`source-v2-3` checkpoint版本；旧C3空归约或旧来源checkpoint版本不符时从持久事件重放，不能把空快照当来源摘要，也不能忽略身份字段规范化升级。恢复关闭回合后的迟到事实依赖原始events回合索引，验收完成前不要清理frames/events。C5规则reader只读已提取回合摘要，网站 adapter 尚未替代线上网站结算，真实日志对拍状态以外置checklist为准。

计划 E 已完成C5，协议、双侧状态和目标恢复流程见 [ingest-v2设计](architecture/ingest-v2.md)；独立ingest服务可开发启动，网站适配与`start-local`命令尚待C6，不将设计示例当作线上操作步骤。C4真实43段对拍、四切批、观战边界、局中血量和九场景证据见外置`round-20261026e/c4/acceptance.json`；C5规则对拍见`architecture/ingest-v2-golden-diff.md`及外置`round-20261026e/c5/golden-diff-verification.json`；真实多伴侣和网站消费仍待后续阶段。C0恢复后当前PG与旧内测服务在线，临时恢复任务为`Zoo-Beta-E-Recovery`，应在C10收尾清理。详细恢复证据保存在外置`round-20261026e/c0/service-restoration.md`。

>>>>>>> topic/ingest-v2
计划 E 的测试分级入口为 `node tools/testing/run-tests.mjs changed [--base <ref>]`（改动验证）、`npm run test:smoke`（网站提交验证）和 `npm test`（阶段全量）。默认并发最多 12，可用 `ZOO_TEST_CONCURRENCY` 指定 1–16；冲突文件独占串行，历史耗时保存在外置 `$W/state/test-durations-beta.json`。隔离 worktree 由 Git common-dir 识别主工作区；建议显式设置 `ZOO_WORK_ROOT`，使测试子进程和旧工具也统一写到外置根。静态依赖图的覆盖限制及完整命令见 [测试入口说明](../tools/testing/README.md)。

SQLite主题7尚未上线；当前正式4175/4182仍使用主题1–6、PG55435。完整停写快照、55498隔离迁移、校验、配置切换及abb8e7f回退步骤见 [SQLite切线手册](sqlite-cutover-runbook.md)。C容量门槛失败不阻止D隔离演练，但仍阻止正式切线和账号委托上线。

2026-10-25监督器工具已同步：持锁实例写独立events.jsonl轮转日志，IO故障非零退出；任务内60秒、最多5次重试，维护正常退出0不重试。原生RestartOnFailure本机两次隔离验收未重跑，实际任务内重试已通过。PG runner的IPC兼容未验收，未启用beta自启任务。主站验收及维护标志恢复步骤见相邻主站docs/runbook.md；重试等待期间保留.stop时，确认无活动监督器及目标端口监听后把标志移到外置pending-delete再恢复。

赛事静态模块在发布快照内合并，之后才计算hash和br/gz；不手工合并dist源码。修改发布打包时运行 `node --test tests/release-module-bundle.test.mjs tests/release-pipeline.test.mjs tests/integration/release-http.test.mjs`，并重新测量浏览器传输。新增计算式import、模块循环或共享状态的懒加载前，补相应行为验证；当前打包测试覆盖现有依赖图与五视角一致性。

更新：2026-10-24（America/Los_Angeles）。整体优化唯一总清单在相邻主站 `docs/optimization-progress.md`；先读当前接续点。当前架构见 [architecture.md](architecture.md)。

> 2026-10-24：`wip/beta-2026-10-24` 已按主题拆分并逐个全量验证：狮子规则、旧夹具、赛事模块/按需加载/SSE/静态服务与发布工具、采集器卡表与 Contracts、事件 schema、治理（CI/lint/冒烟调度/监督器）依次叠在 `topic/beta-governance`；`tools/release/`、`tools/maintenance/` 监督器与Node预检、`dist/js/tournament/main.js` 随该栈进入本分支。SQLite 切线（`topic/beta-sqlite-cutover`，含 `tools/formal-beta/sqlite-migration.mjs`）与账号委托（`topic/beta-account-delegation`）仍在主题分支，未进主线。正式进程重启前，新后端行为均未生效。

用户已停止功能开发与生产切换，当前优先整理文件文档。PG55435保留；账号委托仍为未最终验收改动（主站一侧在 `wip/main-2026-10-24`），SQLite 生产切线须先用停写快照迁移并经人工确认；不直接把这两个主题启动到生产。狮子规则已与主站一致（生效回合最后一个真实出局者），随下次经确认的重启生效。文件/样本/构建恢复见[工作区地图](../../动物园里有什么/docs/workspace-guide.md)。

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

- 两站的备份计划任务统一由主站 `tools/maintenance/backup.mjs` 执行，默认 `D:\zoo-backups\`，每日04:00本机太平洋时间。主站 [备份手册](../../动物园里有什么/docs/backup-runbook.md) 记录校验、保留和隔离恢复；本分支不安装第二个重复日备任务。连续三天仍需真实任务记录验收。
- 当前SQLite打开后、任何建表/迁移之前创建 `data/formal-beta/backups/pre-start-*.sqlite`，最多10份；快照失败即停止启动。只测试隔离副本，不直接改生产库。
- 本分支的身份映射、历史规则版本、裁判教程恢复三个迁移脚本默认预览，支持 `--dry-run`，与 `--apply` 互斥；写入前已有自动备份。不要将 `accounts-admin` 的账号管理操作误认为只读迁移预览。
- 签名私钥位置与保留既有信任根的规则见主站 [signing-key-runbook.md](../../动物园里有什么/docs/signing-key-runbook.md)；不发布客户端或重生成原有密钥来验证迁移。

## 伴侣开发验收补充（2026-10-25 C 轮）

Core 首次干净 worktree 构建需要生成被忽略的 `Data/CardNames.zhCN.json` 和 `CardDefinitions.zhCN.json`（也可从现有可信检出复制，只作构建输入，不提交）；身份桥外部依赖通过 `ZOO_IDENTITY_LIBRARY_DIR` 指定外置依赖目录。Desktop 构建与所有手工 csc 更新工具必须同时编译 `UpdateCore.cs` 和 `RuntimePrerequisite.cs`。

.NET 行为测试项目为 OutputType Exe，使用 `dotnet run --project <测试csproj> -c Release` 并核对实际用例输出；`dotnet test` 的空输出/退出0不能作为执行证据。随后运行 `tools/zoo-platform/tests/Zoo.Update.Tests/test.ps1`、`tools/zoo-platform/src/Zoo.Launcher/test.ps1`，最后构建 Desktop 并运行 `Test-Interface.ps1 -OutputDirectory <外置目录> -Scenes loading`，该入口先执行不带 preview-scene 的真实 `--smoke-ui --data-dir`，再检查模拟 UI。所有命令使用系统 Node26、PowerShell7，设置 `ZOO_WORK_ROOT` 和外置 TEMP/TMP。不可把编译成功当作客户端已启动。

## 测试、存档与回退

赛事源码入口已改为dist/js/tournament/main.js和功能子模块；预览保持直接原生导入，旧经典script桥仅动态导入该入口。发布前跑tests/ui/tournament-modules.test.mjs并在真实教程房间验证，不只看未登录空页或旧源码loader。拆分后独立压缩有额外开销，新发布传输数据以总进度最新测量为准。

伴侣开发：Desktop现在只依赖Contracts，单独build Desktop不再顺带构建Agent；运行前须显式build Agent。发布脚本已显式Rebuild两个exe。Core/Replay/Parser及相关测试统一.NET10；已有双向新旧IPC的getStatus/shutdown与19项wire等价验证。进程内存只验过未配对空闲单样本，真实对局占用仍待测。

运行 `npm run test:smoke`，32个完整文件覆盖结算、选禁、自动技能、登录邀请、持久化及可见性。主站专属的十进制/解散迁移测试在本分支不存在，因此内测使用其结算调整UI和账号席位恢复测试；其余共享领域保留同样覆盖。日志到 `..\zoo-work\logs\optimization\beta\` 可通过 `ZOO_TEST_LOG_DIR` 指定。

初次现状存档为 `1b8c477`，已推送至 `origin/codex/formal-room-companion-beta`。这是部署源码快照，不代表旧全部测试通过。每轮验收后提交，当天有新提交时至少push一次；禁止提交data、运行令牌、原始采集日志和私钥。

页面发布使用 `node tools/release/publish.mjs --dry-run`检查，再不带dry-run发布；命令先smoke、hash/压缩/引用校验，再原子pointer切换。`node tools/release/rollback.mjs`切回逻辑previous，无需重启。dist修改在127.0.0.1:4177预览，共享真实后端、无独立数据隔离；发布/回退不操作数据库。生产当前是否已有pointer与新进程以主站总进度为准。

服务端代码回退：主站已删除 `rollback.ps1`，统一为 `node tools/release/rollback.mjs --target source --commit <sha> [--scope dist|lib|all] [--dry-run]`（页面槽位回退为默认 `--target pages`），本分支合入 `tools/release/` 后同样使用；核对server/lib兼容性后正常重启。运行时统一为系统Node 26（`C:\Program Files\nodejs\node.exe`，v26.7.0，不要求LTS），用户ZOO_NODE_PATH指向系统Node；原便携 `zoo-work/runtimes/node-v24.22.1` 已停用。身份桥默认依赖目录../zoo-work/dependencies/IdentityLibraries，允许ZOO_IDENTITY_LIBRARY_DIR覆盖。own-child监督器配置/注册/正常停服和日志轮转操作与主站[runbook](../../动物园里有什么/docs/runbook.md)一致，任务名Zoo-Beta-Site、配置site=beta；注册默认dry-run，不自动启停现有服务。

本批已把两站32.7GB过程产物移到../zoo-work/workspaces；本轮再补整理34棵旧artifacts/bin/obj树，4,965,194,076B，SHA恢复manifest位于../zoo-work/logs/optimization/stage5-docs-20261024。主站28份、本分支55份完成checklist及新增历史验收/版本说明见归档索引。真实Power.log索引在../zoo-work/samples/benchmarks/core-parser-20261024/samples.json。真实数据/构建包不提交。Zoo-Work-Archive每日05:10已注册、首次真实exit0；候选0，不表示已压缩数据。ZIP逐文件SHA/CRC通过后才可显式清源。


## 计划 E C10 收尾（2026-10-26）
新 ingest-v2 已合入 codex/formal-room-companion-beta（270af81）并推送。开发验证使用 	ools/formal-beta/start-v2.ps1 或 	ools/dev/start-local.mjs；C8/C9 原始证据在 ../zoo-work/logs/optimization/round-20261026e/。正式服务停止后，按 C10.4 保持停止，需要时按本文件入口显式启动。

