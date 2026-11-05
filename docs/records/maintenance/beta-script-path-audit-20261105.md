# Beta 脚本路径静态审查

日期：2026-11-05（用户时区）。基点：`3503ae84faa0d55e6f60ed98449b91fd8df312ef`。

本次仅做搬移、路径修正和静态解析；未执行启动脚本、服务探测、浏览器脚本、资产生成或打包。服务阶段 P 仍未执行。

## 保留与修正

- `scripts/server/{start-v2,restart-v2,start-https-proxy,启动赛事}.ps1` 经 `scripts/companion/paths.ps1` 读取共享 `paths.mjs`。旧线上数据默认值仍经路径模块提供，参数可显式指定；实际数据迁移留服务阶段。
- `scripts/server/Start-Server.cmd` 使用同目录 `restart.ps1`；赛事 CMD 使用同目录 PS1。
- `scripts/dev/native-effects/bake-fallbacks.{js,ps1}` 和 `publish-fallbacks.py` 保留为可用资产工具：可重建帧写 `build/native-effects/`，发布目标经 `webRoot` 定位。
- `scripts/dev/local/meng-worker.py` 没有仓库路径变更；其运行参数继续由调用者提供。

## T：旧测试与恢复入口，不搬

以下路径均指基点中的原路径。取回方式：`git show <基点>:<原路径>`。需按新结构评估后重写，不直接恢复旧运行入口。

- `tools/live-test/recover-client-update.ps1`：依赖未搬的 `tools/zoo-platform/tests/Zoo.Update.Tests/InstallerDriver.cs`，且面向已退役旧安装位置。
- `tools/live-test/test-initialization.ps1`：旧客户端初始化验收测试。
- `tools/live-test/test-update-delivery.ps1`：依赖上述旧测试驱动。
- `tools/live-test/test-update-handoff.ps1`：旧启动器更新交接验收测试。
- `tools/live-test/test-update-recovery.ps1`：依赖上述旧测试驱动。
- `tools/live-test/恢复伴侣更新.cmd`：只调用不搬的恢复 PS1。
- `tools/native-effects/verify-browser.js`：旧浏览器验收脚本，随测试重写处理。
- `infra/oracle-gate/smoke.mjs`：旧 Compose 集成 smoke 测试，不搬；其旧 `infra/oracle-gate/compose.yaml` 路径不作为新结构运行入口。

## S：依赖废弃研究输出的工具，不搬

以下工具依赖旧 `outputs/` 下的 shader/mesh 导出、临时 Python 依赖或渲染帧；其输入不属于本次保留基线。成品页面资产继续保留。若未来需要，按同一基点和原路径取回后重新审查输入与实现。

- `tools/native-effects/bake-gold-ornaments.py`
- `tools/native-effects/publish-locked-hand.py`
- `tools/native-effects/publish-timewarp-fallbacks.py`
- `tools/native-effects/update-locked-hand.py`
- `tools/native-effects/update-source-state.py`
- `tools/native-effects/update-timewarp.py`
- `tools/live-test/recover-table-combat.mjs`：依赖未保留的 `saved-games` 输入，按基点取回后重新评估，不保留无法确认可用的恢复入口。

## 静态结果

- 此范围保留 13 个脚本：server 9 个、dev 4 个。
- server/dev 的 8 个 PS1 全部通过 PowerShell AST 解析。
- native-effects 的保留 JS 通过 `node --check`。
- server/dev/companion 的 8 个 Python 文件全部通过 `ast.parse`，没有导入或执行脚本。
- 保留范围的 PS1/CMD/Python/JS 未发现旧 `tools/`、`dist/`、`project/`、`outputs/`、`zoo-work`、根 `lib/` 或本机参考路径依赖。
- Caddy 样例、同目录启动脚本和共享路径辅助文件均已静态确认存在。
