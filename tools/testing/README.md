# 核心冒烟与完整测试

```powershell
npm run test:smoke
npm test
```

`test:smoke` 执行 `smoke-manifest.mjs` 中明确列出的 **32 个完整测试文件**，覆盖结算与排名、选角与禁用、技能自动判定、登录与邀请、持久化与恢复、私密信息可见性。清单不按通过的测试名称过滤；文件内任意断言失败都会使命令失败。新增核心行为时应更新对应测试，必要时更新清单，维持 30–50 个核心文件与 60 秒内预算。

`npm test` 自动发现 `tests/` 下所有 `*.test.mjs` 文件。两个入口均以 4 个独立工作进程执行；每个文件仍由 Node 原生测试运行器执行。Node 用例超时为 20 秒（冒烟）/30 秒（完整测试），文件外部期限分别为 25 秒/45 秒。明确列出的 Windows/.NET 编译与维护集成文件使用 90 秒用例、180 秒文件期限；刻意等待 39 次断线/重连场景的 `presence.test.mjs` 使用 90 秒文件期限，单用例仍为 30 秒。逐文件实际期限写入 JSON。冒烟总期限为 55 秒，留出日志与进程树清理余量；完整测试总期限为 20 分钟。

超时会使命令失败并记录 `timeout`；预算耗尽的未执行文件记录为 `not-run`。Windows 使用 `taskkill /PID <本次子进程> /T /F` 结束拥有的进程树，避免只终止 Node 测试父进程而残留 HTTP/SSE 工作进程。没有使用 `--test-force-exit` 掩盖句柄泄漏。

Windows 日志默认写入两仓库同级目录 `zoo-work/logs/optimization/`（由 `tools/maintenance/work-root.mjs` 解析，设置 `ZOO_WORK_ROOT` 可改根目录），其他平台为系统临时目录下 `zoo-work/logs/optimization/`。可指定本次运行证据目录：

```powershell
$env:ZOO_TEST_LOG_DIR = '..\zoo-work\logs\optimization'
npm run test:smoke
```

每次运行生成带 UTC 时间戳的 `.json`（逐文件状态、失败名称、测试计数、完整输出）与 `.tap`（逐文件原始输出）。全部用例被条件跳过的文件显示 `SKIPPED`；部分跳过的文件也显示跳过数，跳过不计入通过用例。当前验收与全部失败分类见 `docs/test-triage.md`。
