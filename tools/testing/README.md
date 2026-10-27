# 测试入口与通过标准

```powershell
npm run test:smoke
npm test
node tools/testing/run-tests.mjs changed
node tools/testing/run-tests.mjs changed --base master
```

- 使用系统 Node 26+。修改完成后须运行 `npm run test:smoke`；未运行、失败、超时、预算耗尽和环境跳过都不能记作通过。
- 冒烟执行 `smoke-manifest.mjs` 列出的完整测试文件，不按测试名称筛选；任一断言失败即失败。新增核心行为须更新测试，必要时调整清单。
- `npm test` 自动发现 `tests/` 下的 `*.test.mjs`。并发和逐文件期限以 `test-scheduling.mjs` 为准，不能用放宽断言等待或强制退出掩盖泄漏。
- 固定端口、Windows 进程、维护操作及共享 .NET 构建产物的冲突组，在并发池结束后独占执行。
- `changed` 合并基准 diff、暂存、未暂存和未跟踪文件，按静态相对 import、字面量动态 import 及 re-export 的反向依赖选择测试。
- 服务入口或测试工具修改须并入冒烟。计算路径、运行时文件读取和外部包依赖须显式补测，空筛选不能代表完整验证。
- 耗时记录只用于调度；未知耗时优先，已知文件按耗时排序，不改变断言、通过标准或跳过条件。
- 耗时状态在外置 `zoo-work/state/` 按站点保存；通过 Git common-dir 定位共享根，隔离 worktree 不创建嵌套 zoo-work。
- 超时须记录 timeout，预算耗尽未执行须记录 not-run；条件跳过单独计数，不能并入通过用例。
- Windows 清理只结束本次拥有的子进程树；禁止用 `--test-force-exit` 隐藏残留句柄。
- 日志放外置 `zoo-work/logs/` 的分类任务目录，可用 `ZOO_TEST_LOG_DIR` 指定。JSON 保存逐文件状态、期限、顺序及环境，TAP 保存原始输出。
- 验证记录放 `project/records/` 或外置任务目录；事实与约定正文不保存测试总数、运行时间和执行流水。
- 结束后清理无用测试产物，保留必要恢复资料和当前使用中的构建；构建唯一性遵循[构建约定](../../project/docs/governance/builds.md)。
