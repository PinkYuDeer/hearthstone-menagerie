# 阶段 5 安全工程入口与验收

更新：2026-10-24。跨轮唯一进度入口仍是主站 [optimization-progress.md](optimization-progress.md)；本文件只记录本轮工具合同、执行证据和后续操作。当前设计见 [architecture.md](architecture.md)，运维见 [runbook.md](runbook.md)。

## 本轮 checklist

- [x] 两站提供 Node 24 LTS 只读预检，`package.json` 声明 `>=24.0.0 <25`。
- [x] 启动器移除 Codex 缓存兜底；支持绝对路径 `ZOO_NODE_PATH` 和不检查端口、不启动服务的 `-CheckRuntime`。
- [x] 在仓库外准备官方 SHA-256 校验过的 Node 24 便携运行时，未修改系统 PATH、注册表或运行进程。
- [x] 两站新增源文件 800 行 / 60 KiB 护栏，动物数字约束只检查相对 Git 基线新增的表达式。
- [x] 提供默认 dry-run 的搬迁、超过 30 天产品目录的 ZIP64 归档工具；安全边界和故障保留源文件已隔离验证。
- [x] 两站真实过程目录已只读盘点；原始清单写在 `C:\zoo-work\logs\governance-stage5\`。
- [x] 两站 GitHub Actions 配置 push/PR 冒烟、每晚两分支全量、Linux/Windows + Node 24，单独上传原始 TAP/JSON 并列明 skip。
- [x] CI 内测 Windows 使用既有 Core / Agent 控制台测试入口；本机真实构建与执行通过。
- [x] 两站 Node 24 冒烟、工具隔离测试、启动器集成均通过；CI YAML 和 PowerShell 块完成静态解析。
- [ ] GitHub 托管 runner 实际执行与 Linux 全量结果；本机 Windows 的通过不代表已经运行 GitHub CI。
- [ ] 系统安装 Node 24、实际部署进程切换、开机自启 / 崩溃重启 / 日志轮转；本轮未执行。
- [x] 两站真实搬迁32.7GB过程产物、主站16份根日志，保留逐项manifest；6项身份桥依赖已独立外置且两站真实构建通过。
- [ ] 30天归档定时注册与实际首次执行；未把搬迁等同归档删除。
- [x] 主站28份、内测55份已完成checklist归入docs/archive/2026-10，正文与相对引用保留；既有4份未跟踪文档不纳入。
- [x] 真实Power.log样本由Core基准整理，索引在C:/zoo-work/benchmarks/core-parser-20261024/samples.json，真实数据不入Git。
- [x] own-child监督器的崩溃重试、IPC停服、死owner锁恢复、端口冲突拒绝与5份日志轮转隔离5/5通过；任务注册默认dry-run，实际注册另记。

## Node 24 与安全预检

系统 PATH 当前为 `C:\Program Files\nodejs\node.exe` **v26.7.0**，不是要求的 Node 24。便携运行时为 `C:\zoo-work\runtimes\node-v24.22.1-win-x64\node.exe`，报告为 v24.22.1 / Krypton。来源为 Node 官方 `https://nodejs.org/dist/v24.22.1/node-v24.22.1-win-x64.zip`，与官方 `SHASUMS256.txt` 对比 SHA-256：`d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5`。ZIP 留在同一 runtimes 目录。

在任一工作区执行下面命令只影响当前终端；`-CheckRuntime` 在端口检查、读取服务数据或启动之前退出：

```powershell
$env:ZOO_NODE_PATH = 'C:\zoo-work\runtimes\node-v24.22.1-win-x64\node.exe'
$env:Path = (Split-Path $env:ZOO_NODE_PATH) + ';' + $env:Path
npm.cmd run check:runtime
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\启动赛事.ps1 -CheckRuntime
npm.cmd run check:source
```

`check:runtime` 检查显式 `ZOO_NODE_PATH` 或当前 Node 的真实版本、路径及 LTS 标识，返回非零即未满足。`engines` 是 npm 的兼容声明；launcher 则在不满足时拒绝启动。便携路径需要明确设置；未设置时系统 26 会拒绝，因此不能把系统环境切换勾为完成。后续可评审官方 Node 24 MSI 安装，但不能在比赛中替换进程。

## 增量源码护栏

`npm run check:lint` 对已提取的赛事ES模块、发布/维护工具和HTTP helper执行ESLint `no-undef`、`no-unused-vars`。范围在根 `eslint.config.mjs` 明确列出；旧大文件在分拆后逐步加入，不整体格式化。首次GitHub workflow因job级env不能使用runner上下文，在创建job前失败；已将日志目录设置移到step，并用官方actionlint 1.7.12验证。真实托管测试结果仍须单独核对。

`npm run check:source -- --base <git-ref>` 比较工作区（含未忽略的新文件）与指定基线，默认 `HEAD`。新源码大于 800 行或 61,440 字节直接失败；旧大文件不因原有体积失败。覆盖 JS/MJS/CJS、TS/TSX、CSS、HTML、C#、Python、PowerShell 和 shell。`data/work/outputs/artifacts/bin/obj/release/vendor/node_modules` 不作为源码扫描。

业务目录 `dist/lib/routes/services` 与 `server.mjs` 的新增 `roleId` / `animalId` / `animalKey` 数字比较、直接赋值、对象数字字段、数字列表 membership 和简单 switch case 会失败。表达式做空白归一化和出现次数对比，旧表达式仅换空白不会触发；复制旧数字判断到新位置会触发。历史数字须放在规则版本映射适配层。这是有明示范围的增量启发式检查，不是完整 AST 类型检查；别名、复杂嵌套 switch 和跨行表达式仍需 code review，最小 ESLint 配置仍待后续实施。

## 过程产物：计划、执行、恢复

默认只读：

```powershell
npm.cmd run work:archive -- --mode move --dry-run
npm.cmd run work:archive -- --mode archive --days 30 --dry-run
```

搬迁只选择工作区根目录 `work/`、`outputs/`、`.test-results*.log`、`test-output-1007.log`；`data/`、`runtime/`、源码、docs、真实生产库都不在候选名单。拒绝受 Git 跟踪的候选树、符号链接/junction、文件硬链接、特殊文件、相互嵌套的工作区/外置目录和已存在的目标。执行前重新核对整棵树的文件清单/大小/mtime/inode。搬迁只允许同卷 rename，跨卷失败会保留源文件，不用 copy+delete 降级。实际执行会把每项状态与路径写到 `C:\zoo-work\manifests\`。

2026-10-24 只读清单：

- 主站 `work/`：17,293 文件、18,870,183,742 字节；`outputs/`：13,847 文件、7,067,001,583 字节。目标分别是 `C:\zoo-work\workspaces\动物园里有什么\work` 和 `...\outputs`。
- 主站 15 份 `.test-results*.log` 与 `test-output-1007.log` 保留原名移到相同外置工作区根；完整逐项路径和大小见 `main-move-dry-run.txt`。
- 内测 `outputs/`：3,625 文件、6,744,342,606 字节；`work/`：59 文件、14,679,080 字节。目标位于 `C:\zoo-work\workspaces\动物园里有什么-正式内测\`；完整证据 `beta-move-dry-run.txt`。

确认产品目录没有活动写入后，审核人可用同一命令的 `--apply` 替代 `--dry-run`。每次重新计算计划，不执行保存的外部 JSON。操作可能部分完成，必须按 manifest 状态逐项接续；不会覆盖已存在目标。回退搬迁时先核对 manifest 的 source 属于原工作区、destination 属于 `C:\zoo-work`，且 source 不存在、destination 存在并无链接，再用原生 PowerShell `Move-Item -LiteralPath <destination> -Destination <source>` 反向同卷 rename。不要把 JSON 路径拼接成 cmd/batch 命令。2026-10-24已核对无活动写入并实际完成上列同卷搬迁；主站manifest为动物园里有什么-move-2026-10-24T10-55-23-140Z-59528.json，内测为动物园里有什么-正式内测-move-2026-10-24T10-56-23-114Z-51788.json，均位于C:/zoo-work/manifests。原目录内容均保留在外部，未删除。

归档仅扫描已搬出的 `workspaces/<工作区名>/{work,outputs}` 的直属产品目录，所有后代最新 mtime 都超过 30 天才入选。不会自动扫描/移除 `runtimes`、当前日志目录、manifest 或未知外置数据。Python 3 标准库提供流式 ZIP64（可通过 `ZOO_ARCHIVE_PYTHON` 指定已安装解释器）；缺失或创建/验证失败会返回非零并保留源目录。ZIP 使用独占创建，完整核对 entry 清单、每文件 SHA-256、CRC，再重算源树 SHA-256，只有内容完全一致才记录验证成功。

`--mode archive --apply` **默认保留源目录**；只有再加 `--remove-verified-source` 才会在已写入验证 manifest 后逐文件检查并移除源目录。未验证或源树变化绝不删除。归档恢复先从 manifest 校验 ZIP SHA-256，在新的空隔离目录解压，逐文件比对清单 SHA-256，再按同样的路径边界检查移动回原位置；不要直接覆盖已有目录。需要保留空根目录或时间戳时以 manifest 为准。真实归档和自动计划任务仍未注册。

## CI 与证据含义

`.github/workflows/quality.yml` 在两分支 push/PR 使用 Ubuntu 与 Windows + Node 24 跑统一冒烟和工具安全测试；UTC 09:23 的默认分支 schedule 显式 checkout `master` 和 `codex/formal-room-companion-beta`，分别在两种 OS 跑全量。schedule 只有默认分支的 workflow 会触发，不能依赖内测分支自有 schedule 触发。`workflow_dispatch` 使用当前选择 ref 跑冒烟。

Windows 内测 job 安装 .NET 8 / 10，使用真实 `dotnet build` + `dotnet run --no-build` 执行现有 `Zoo.Collector.Tests` 与 `Zoo.Agent.Tests` 控制台程序。它们不是 xUnit/MSTest 工程，不能用无测试发现的 `dotnet test` 代替。编译输出和日志写 runner temp，不写仓库；任一进程非零均失败。

Node runner 的原有 skip 如 Windows 专属、未配置 `PLATFORM_TEST_DATABASE_URL` 的 PostgreSQL 集成、缺失旁站仓库或 Docker 等在 JSON/TAP 保持真实 skip；CI summary 单列 skipped，不计成通过，超时/未执行/失败使 job 失败。本轮没有给缺失依赖写假的通过分支，也没有修改统一 runner 的状态规则。

## 本机验收与后续自启入口

本轮 Node 使用 24.22.1，证据根 `C:\zoo-work\logs\governance-stage5\`：

- `node --test --test-reporter=tap tests/maintenance-governance.test.mjs`：两站各 9/9，通过，0 skip；`tools-test-main.tap`、`tools-test-beta.tap`。
- `npm run test:smoke`：主站 32 文件、421/421，20.880 秒；内测 32 文件、423/423，20.622 秒；0 skip/失败/取消/超时。证据在 `main-smoke/` 与 `beta-smoke/`，时间戳 `2026-10-24T09-51-09-149Z`。
- `node --test --test-reporter=tap tests/integration/windows-launcher.test.mjs`：两站 3/3，分别 `main-windows-launcher-fixed.tap`、`beta-windows-launcher-complete-final.tap`。内测旧夹具缺自身 tutorial-versions、ACME helper 和卡牌数据，补齐真实依赖后复测通过；失败原始 TAP 留存。主站首轮 PowerShell Get-Command 返回多路径，修为只选 PATH 首项后复测通过。
- 内测 `dotnet build <project> -c Release --artifacts-path C:\zoo-work\builds\governance-stage5\<name>`，随后 `dotnet run --project <project> -c Release --no-build --artifacts-path <同目录>`：Core 305/305、Agent 162/162，`collector-{build,run}.log` 和 `agent-{build,run}.log`。
- 两站 `check:source` 当前 0 发现；Node24 `check:runtime` 与 launcher `-CheckRuntime` 通过。PyYAML 解析 workflow，PowerShell AST 解析 launcher 与 CI .NET 块；这些是静态验证，不代表 GitHub 托管运行成功。

后续自启服务应复用绝对 Node24 + `check:runtime` 的 fail-fast 预检、现有备份/启动前快照、现有明确工作区与端口配置。交互 launcher 会询问端口占用，不宜直接拿来当无人值守服务；服务入口应端口冲突即失败，仅监督自己创建的进程 PID，重启有退避，日志轮转写 `C:\zoo-work\logs`，不要按端口杀未知进程。先做 `CheckOnly` / dry-run，再由独立部署步骤注册任务计划或 NSSM。已实现supervise-site.mjs及register-site-task.ps1；后者只注册用户登录触发任务，默认dry-run、不启停真实站点。实际任务与进程切换必须记录在总进度，不能把工具通过当部署完成。

## 历史文档建议

2026-10-24已注册 `Zoo-Main-Site` 用户登录任务，绝对Node24路径与外部main-site.json固定；当前服务实际切换状态见总进度。既有 `Zoo-Daily-Backup` 已导出旧任务后更新到同一个Node24，计划仍为每日04:00。固定运行时在C:/zoo-work/runtimes，不依赖Codex缓存；系统默认Node26未被替换。新增 `tools/maintenance/archive-workspaces.ps1` 默认dry-run，注册模式先对两个工作区执行30日归档预览；每日05:10任务仅对已校验ZIP执行源目录清理，数据库、运行时与当前日志不在归档候选中。任务注册及首轮实际执行另记总进度。

只读发现 `account-password-panel-checklist.md`、`discussion-views-checklist.md`、`draft-alignment-animation-checklist.md` 等没有未勾选项，已核对并移至 `docs/archive/2026-10/`，主站28份、内测55份。有完成勾选不等于仍是当前设计；历史计划保留标识及跳转后再归档。四份既有未跟踪文档 `hsai-memory-capabilities-2026-10-23.md`、对应 checklist、`native-warband-summary-2026-10-23.md` 和 `previous-board-2026-10-23-checklist.md` 本轮未改、未移动、未归档，不纳入本轮提交。
