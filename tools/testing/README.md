# 测试入口

```powershell
npm run test:smoke
npm test
node tools/testing/run-tests.mjs changed
node tools/testing/run-tests.mjs changed --base master
```

- 冒烟按 smoke-manifest.mjs 执行完整文件，不按通过的用例名过滤；核心行为变化须更新对应测试，必要时调整清单。
- 冒烟维持 30–50 个核心文件、60 秒内预算；任一文件断言失败、超时或未执行均不得算通过。
- 全量发现 tests 下全部 *.test.mjs；默认并发 min(12,max(1,核数-4))，ZOO_TEST_CONCURRENCY 可设 1–16。
- 固定端口、Windows 进程及备份冲突组须在并发池后独占执行，清单在 test-scheduling.mjs。
- 用例、文件与总体期限以 run-tests.mjs 和 test-scheduling.mjs 为准，逐文件期限须写入结果 JSON；不得为通过而放宽单个断言等待。
- 冒烟总体期限 55 秒，全量 20 分钟；长流程及维护集成仅按显式清单延长文件期限。
- changed 合并基准三点 diff、暂存、未暂存与未跟踪文件，沿相对 import 反向依赖选测试；服务入口或测试工具修改须并入冒烟。
- 静态图支持字面量动态 import 与 re-export；计算路径、运行时文件读取、外部包和 export * as 须显式验证或补全选择器。
- 空筛选不代表完整验证；改动涉及未覆盖依赖时须显式运行相关测试或全量。
- 外置 state/test-durations-main.json 与 beta.json 仅用于排序，锁和原子替换防并发损坏，不得改变断言或跳过标准。
- 站点可用 ZOO_TEST_SITE=main|beta 指定；命名不明确的 detached 内测 worktree 须显式指定 beta。
- Git common-dir 用于定位共享 zoo-work，ZOO_WORK_ROOT 可覆盖，隔离 worktree 不得产生嵌套 zoo-work。
- timeout 必须失败，预算未执行标 not-run；全部条件跳过标 SKIPPED，跳过不计通过用例。
- 不得用 test-force-exit 掩盖句柄泄漏；Windows 超时只终止本次拥有的进程树。
- 日志默认在外置 zoo-work/logs/optimization，ZOO_TEST_LOG_DIR 可指定分类任务目录；每次生成逐文件 JSON 和原始 TAP。
- 事实与规则写 project/docs，测试结果与失败分诊写 project/records，结束清理无用临时产物。
