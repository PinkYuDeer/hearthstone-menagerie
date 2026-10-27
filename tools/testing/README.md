# 核心冒烟与完整测试

```powershell
npm run test:smoke
npm test
node tools/testing/run-tests.mjs changed
node tools/testing/run-tests.mjs changed --base master
```

`test:smoke` 执行 `smoke-manifest.mjs` 中明确列出的 **32 个完整测试文件**，覆盖结算与排名、选角与禁用、技能自动判定、登录与邀请、持久化与恢复、私密信息可见性。清单不按通过的测试名称过滤；文件内任意断言失败都会使命令失败。新增核心行为时应更新对应测试，必要时更新清单，维持 30–50 个核心文件与 60 秒内预算。

`npm test` 自动发现 `tests/` 下所有 `*.test.mjs` 文件。默认并发为 `min(12, max(1, 核数 - 4))`，可用 `ZOO_TEST_CONCURRENCY=1–16` 覆盖；每个文件仍由 Node 原生测试运行器执行。固定端口、Windows 进程和备份工具相关测试在并发池结束后独占串行执行，清单见 `test-scheduling.mjs`；其中包括会共享 .NET 编译产物的 `companion-update-windows-e2e.test.mjs`。Node 用例超时为 20 秒（冒烟）/30 秒（完整测试与 changed），文件外部默认期限分别为 25 秒/45 秒；Windows 冒烟中 `skill-visibility.test.mjs` 和 `account-auth.test.mjs` 保留完整文件 45 秒期限，由 `smokeFileDeadlineMs` 决定。明确列出的 Windows/.NET 编译与维护集成文件使用 90 秒用例、180 秒文件期限，包含伴侣更新 Windows 端到端文件；刻意等待 39 次断线/重连场景的 `presence.test.mjs` 使用 90 秒文件期限，单用例仍为 30 秒。逐文件实际期限写入 JSON。冒烟总期限沿用 `SMOKE_BUDGET_MS` 的 55 秒，留出日志与进程树清理余量；完整测试总期限为 20 分钟。

`changed` 默认以 HEAD 为基准，合并三点 diff、暂存、未暂存和未跟踪文件，通过相对 import 的静态传递依赖图选出受影响测试。修改 `server.mjs` 或 `tools/testing/` 时，再并入全部冒烟文件。图覆盖字面量动态 import 和 re-export；计算出的路径、运行时文件读取与外部包依赖不在覆盖范围，涉及这些依赖时应显式运行相应测试或阶段全量，不能把空筛选视为完整验证。

`demo-views`、`presence` 和 `tournament` 三份长流程集成文件在 all/changed 模式使用 90 秒文件期限，单用例仍限 30 秒。赛事文件在 12 并发实测 27/27 断言通过、总耗时 45.33 秒，越过旧 45 秒期限；该次仍保留为 timeout，不追认通过。期限按文件累计工作量设置，不降低并发或放宽单个断言的等待时间。

每次执行将文件耗时合并保存到 `$W/state/test-durations-main.json` 或 `test-durations-beta.json`，未知耗时优先，已知文件按耗时从长到短执行。站点按 Git 主工作区识别，`ZOO_TEST_SITE` 可显式指定 main 或 beta；通过 Git common-dir 定位外置根目录，隔离 worktree 不产生嵌套的 zoo-work。并发写入使用锁和原子替换，耗时记录只影响调度，不改变通过标准。

超时会使命令失败并记录 `timeout`；预算耗尽的未执行文件记录为 `not-run`。Windows 使用 `taskkill /PID <本次子进程> /T /F` 结束拥有的进程树，避免只终止 Node 测试父进程而残留 HTTP/SSE 工作进程。没有使用 `--test-force-exit` 掩盖句柄泄漏。

日志默认写入两仓库同级目录 `zoo-work/logs/optimization/beta/`（测试入口通过 Git common-dir 定位主工作区，设置 `ZOO_WORK_ROOT` 可改根目录）。可指定本次运行证据目录：

```powershell
$env:ZOO_TEST_LOG_DIR = '..\zoo-work\logs\optimization\beta\manual'
npm run test:smoke
```

每次运行生成带 UTC 时间戳的 `.json`（逐文件状态、失败名称、测试计数、完整输出、启动偏移 `startOffsetMs`、运行环境及实际启动顺序 `executionOrder`）与 `.tap`（逐文件原始输出）。全部用例被条件跳过的文件显示 `SKIPPED`；部分跳过的文件也显示跳过数，跳过不计入通过用例。当前验收与全部失败分类见 `project/docs/testing/test-triage.md`。
