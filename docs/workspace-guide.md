# 工作区文件与外部产物地图

更新：2026-10-24。进度只维护在 [optimization-progress.md](optimization-progress.md)，文档分类见 [README.md](README.md)。本文件说明存放和恢复位置，不承诺所有功能已上线。

## 仓库内保留什么

- `dist/`：网页源、必要图像/字体/vendor及公开JSON源资产。主站在4174预览，内测在4177预览；实际端口是否启用见总进度。
- `lib/`、`server.mjs`：网站业务、规则与HTTP入口。规则由主站负责；内测按规则版本移植。
- `services/platform/`、`tools/battle-collector/`、`tools/zoo-platform/`：平台、采集器与伴侣源码，在内测工作区继续开发；主站旧副本尚未退役。
- `tools/maintenance/`、`tools/release/`：维护、迁移、预览、发布与回退工具。
- `tests/`：可重复测试和受控fixture。已跟踪的解析fixture及必要发布源资产不能按扩展名当作垃圾删除。
- `docs/`：当前文档、待验清单、整理过的历史说明；当前入口与历史记录分开索引。
- `protocol/`：机器可读协议；内测schema目前仅一个事件试点，不能宣称覆盖全部事件。
- `data/`：受忽略的真实运行数据、数据库和附件；保留原位置，不归入过程文件搬迁。
- `release/`：受忽略的正式构建版本，仅发布工具写入；实际启用状态见总进度。
- `node_modules/`：可重新安装的依赖；本轮不删除或搬动。

## 仓库外位置

- `C:/zoo-work/workspaces/动物园里有什么/{work,outputs}/`：主站调查、截图、构建和测试旧产物。
- `C:/zoo-work/workspaces/动物园里有什么-正式内测/{work,outputs}/`：内测对应产物。
- 各外部工作区 `outputs/stage5-build-cache-20261024/`：本轮补整理的旧artifacts/bin/obj，保留原相对目录结构。
- `C:/zoo-work/logs/optimization/`：执行、审查、测试TAP/JSON和验证证据；本轮子目录为 `stage5-docs-20261024/`。
- `C:/zoo-work/manifests/`：先前work/outputs搬迁和30日归档的逐项状态、路径及校验清单。
- `C:/zoo-work/benchmarks/core-parser-20261024/samples.json`：三份代表真实Power.log的来源、用途、大小和SHA索引；样本不提交Git。
- `C:/zoo-work/builds/`：新的.NET构建输出，使用 `dotnet ... --artifacts-path <外部目录>`。
- `C:/zoo-work/dependencies/IdentityLibraries/`：6项已核验身份桥依赖；通过 `ZOO_IDENTITY_LIBRARY_DIR` 指定。
- `C:/zoo-work/runtimes/node-v24.22.1-win-x64/`：官方SHA已核验Node24；系统默认仍为Node26。
- `C:/zoo-work/config/`、`C:/zoo-work/logs/archives/`：本机任务配置与归档任务日志，不提交到仓库。
- `D:/zoo-backups/`：双站数据备份，独立于代码Git提交；当前是同机备份。
- `%APPDATA%/ZooSigning`：签名私钥。不要复制进源码、测试报告或文档。

## 构建缓存恢复

本轮构建目录搬迁清单为 `C:/zoo-work/logs/optimization/stage5-docs-20261024/build-products-move-manifest.json`。仅 `moved-verified` 项完成同卷移动及逐文件SHA复核，失败或未执行项不得当作已搬。

优先从源码重新构建，并把输出放到仓库外。确需重用旧二进制时，先确认无程序正在运行，核对manifest的source属于原工作区、destination属于上述外部输出目录；确认source不存在、destination及每文件SHA完整，再用原生PowerShell `Move-Item -LiteralPath <destination> -Destination <source>` 反向同卷移动。不要覆盖已有目录，不把未验证旧二进制当作当前源码构建。

旧脚本如果仍使用仓库内默认artifacts目录，可能重新生成这些文件；运行时优先传现有输出目录选项。修改构建脚本默认位置属于后续代码工作，本轮只整理文件和使用说明。

## 30日归档与数据边界

`Zoo-Work-Archive` 每日05:10仅检查外部工作区work/outputs的直属产品目录，整树最新mtime超过30日才入选；ZIP清单、SHA、CRC和源树再核验通过后才能清源。没有候选时正常退出，不表示压缩过数据。

恢复归档到新的空目录并校验，不直接覆盖运行目录。此任务不扫描数据库、当前日志、运行时、密钥或未知外部目录。实际备份与恢复命令见 [runbook.md](runbook.md) 和 [backup-runbook.md](backup-runbook.md)。
