# 工作区文件与外部产物地图

更新：2026-10-24。进度只维护在 [optimization-progress.md](optimization-progress.md)，文档分类见 [README.md](README.md)。本文件说明存放和恢复位置，不承诺所有功能已上线。

## 仓库内保留什么

- `dist/`：网页源、必要图像/字体/vendor及公开JSON源资产。主站在4174预览，内测在4177预览；实际端口是否启用见总进度。
- `lib/`、`server.mjs`：网站业务、规则与HTTP入口。规则由主站负责；内测按规则版本移植。
- 平台、采集器、伴侣与内测测试源码：已移交内测分支 `codex/formal-room-companion-beta` 的同路径继续开发，主站只留 README 指向该分支；主站仍需要的卡表资产已本地化到 `lib/data/`。
- `tools/maintenance/`、`tools/release/`：维护、迁移、预览、发布与回退工具。
- `tests/`：可重复测试和受控fixture。已跟踪的解析fixture及必要发布源资产不能按扩展名当作垃圾删除。
- `docs/`：当前文档、待验清单、整理过的历史说明；当前入口与历史记录分开索引。
- `protocol/`：机器可读协议；内测schema目前仅一个事件试点，不能宣称覆盖全部事件。
- `data/`：受忽略的真实运行数据、数据库和附件；保留原位置，不归入过程文件搬迁。
- `release/`：受忽略的正式构建版本，仅发布工具写入；实际启用状态见总进度。
- `node_modules/`：可重新安装的依赖；本轮不删除或搬动。

## 仓库外位置

过程产物统一在两仓库同级目录 `../zoo-work/`（即 `C:/Users/pinky/Documents/ChatGPT/zoo-work/`，2026-10-24 从 `C:/zoo-work` 迁来）。代码经 `tools/maintenance/work-root.mjs` 解析：用户环境变量 `ZOO_WORK_ROOT` 优先，否则为 `<仓库>/../zoo-work`。逐目录用途、保留期和整理后的旧→新路径对照以 [zoo-work/README.md](../../zoo-work/README.md) 为准，这里只列摘要：

| 目录 | 用途 | 保留 |
| --- | --- | --- |
| `logs/` | 测试/验收/服务/归档日志；`logs/optimization/` 为冒烟与全量证据（旧证据子目录保持原名），`logs/archives/` 为归档任务日志 | 30 天 |
| `samples/` | 真实日志样本库及索引；Core基准在 `samples/benchmarks/`（如 `core-parser-20261024/samples.json`），样本不提交Git | 长期 |
| `builds/` | .NET与网站构建输出（`dotnet ... --artifacts-path <外部目录>`）；隔离发布根在 `builds/releases/` | 最新 2 版 |
| `evidence/` | 各阶段验收证据，含原 `manifests/`、`goldens/`、测量与预检目录 | 90 天 |
| `tooling/` | 第三方工具（actionlint）与 `one-off/` 一次性脚本 | 长期 |
| `archive/` | 压缩或归档的旧内容；`archive/pending-delete-<日期>/` 为待人工删除 | 人工决定 |
| `config/`、`state/` | `Zoo-Main-Site` 监督器配置（`config/main-site.json`）与状态 | 长期 |
| `dependencies/IdentityLibraries/` | 6项已核验身份桥依赖；通过 `ZOO_IDENTITY_LIBRARY_DIR` 指定 | 长期 |
| `workspaces/<工作区名>/{work,outputs}/` | 两站搬出的调查、截图、构建与测试旧产物；各 `outputs/stage5-build-cache-20261024/` 为旧artifacts/bin/obj | 满30日由 `Zoo-Work-Archive` 归档 |
| `runtimes/` | 已不再使用；原便携Node 24待删 | — |

其他仓库外位置：

- `D:/zoo-backups/`：双站数据备份，独立于代码Git提交；刻意放在D盘，与系统盘和zoo-work分属不同磁盘，当前仍是同机备份。`D:/zoo-backups/legacy-manual/{main,beta}/` 保存原仓库 `data/` 下的手工生产数据副本，`D:/zoo-backups/pending-delete-20261024/` 为待人工删除内容。含生产数据的副本只放这里，不放zoo-work。
- `%APPDATA%/ZooSigning`：签名私钥。不要复制进源码、测试报告或文档。

## 运行时与计划任务

运行时统一为系统Node 26：`C:\Program Files\nodejs\node.exe`（v26.7.0）。`package.json` engines `>=26`，CI `node-version: '26'`，`tools/maintenance/check-runtime.mjs` 只要求主版本≥26、不再要求LTS；用户环境变量 `ZOO_NODE_PATH` 指向系统Node。

| 任务 | 触发 | 动作 |
| --- | --- | --- |
| `Zoo-Daily-Backup` | 每日04:00 | 系统Node运行 `tools/maintenance/backup.mjs` 写到 `D:/zoo-backups/`；失败时删除本次 `.partial-*` 暂存，错误保留在 `backup-error.log`。详见 [backup-runbook.md](backup-runbook.md) |
| `Zoo-Main-Site` | 用户登录 | 系统Node运行监督器，配置 `../zoo-work/config/main-site.json`；注册与停服见 [runbook.md](runbook.md) |
| `Zoo-Work-Archive` | 每日05:10 | `node tools/maintenance/archive-work-products.mjs --all-workspaces --mode archive --days 30 --apply --remove-verified-source`；重新注册用 `Register-ScheduledTask`，命令见 [runbook.md](runbook.md) |

## 构建缓存恢复

本轮构建目录搬迁清单为 `../zoo-work/logs/optimization/stage5-docs-20261024/build-products-move-manifest.json`。仅 `moved-verified` 项完成同卷移动及逐文件SHA复核，失败或未执行项不得当作已搬。

优先从源码重新构建，并把输出放到仓库外。确需重用旧二进制时，先确认无程序正在运行，核对manifest的source属于原工作区、destination属于上述外部输出目录；确认source不存在、destination及每文件SHA完整，再用原生PowerShell `Move-Item -LiteralPath <destination> -Destination <source>` 反向同卷移动。不要覆盖已有目录，不把未验证旧二进制当作当前源码构建。

旧脚本如果仍使用仓库内默认artifacts目录，可能重新生成这些文件；运行时优先传现有输出目录选项。修改构建脚本默认位置属于后续代码工作，本轮只整理文件和使用说明。

## 30日归档与数据边界

`Zoo-Work-Archive` 每日05:10仅检查外部工作区work/outputs的直属产品目录，整树最新mtime超过30日才入选；ZIP清单、SHA、CRC和源树再核验通过后才能清源。没有候选时正常退出，不表示压缩过数据。

恢复归档到新的空目录并校验，不直接覆盖运行目录。此任务不扫描数据库、当前日志、运行时、密钥或未知外部目录。实际备份与恢复命令见 [runbook.md](runbook.md) 和 [backup-runbook.md](backup-runbook.md)。
