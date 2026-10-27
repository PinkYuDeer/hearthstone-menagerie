> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 工作区改动汇总与清理交付

截至 2026-10-23，本仓库 `master` 的累计改动已按下述范围整理，并以实现提交 `d50b301` 推送到 `origin/master`。远端为 `https://github.com/PinkYuDeer/hearthstone-menagerie.git`。本轮新增整理文档、清理工具及其测试，纠正历史采集器 README，并同步用户清理和推送的验收状态；其余为此前累计的工作。

## 网站与服务器

1. **全园大数据与详情页**：`lib/garden-analytics.mjs` 扩展签到趋势、入园参与、动物技能归属及园长分页、搜索、身份筛选、排序。新增 `dist/garden-data.html`、`dist/css/garden-data.css`、`dist/js/garden-data.js`，同步汇总页与权限校验。
2. **每日访问、页面足迹与历史**：`lib/accounts.mjs` 新增访问日、页面日和入园来源记录；新增 `page-footprints.mjs`、`garden-members.mjs`、`garden-history.mjs`，接入导航、HTML 请求、主页栏目、注册、启动及结算。历史补齐幂等，无法匹配的身份保留未知，未猜测关联。
3. **动物园议长荣誉**：新增 `lib/zoo-chair-achievements.mjs`，限定 13 个完整战网身份，永久荣誉与通知幂等补发。共享成就渲染、样式、统计读取权限同步调整，不增加邀请、管理或裁判资格。布局沿用统一卡片尺寸与右上角稀有度约束。
4. **结算小数修正**：`lib/tournament.mjs` 支持安全数值范围内有限小数；已有正式控件支持小数。补充正式、自动演示、测试视角、选手与裁判教程的测试，未另建模拟界面。
5. **XHFDP6 火烈鸟历史修复**：新增受限迁移 `lib/migrations/xhfdp6-flamingo.mjs`，校验原始状态与旧规则后补决赛击杀、移除 +2 手工修正，重算 +1.5 及鸳鸯联动，保留审计与幂等标记。
6. **运维与测试**：新增 `scripts/backfill-garden-history.mjs`、`scripts/grant-zoo-chairs.mjs`、`scripts/repair-xhfdp6-flamingo.mjs`，均为业务工具，保留。相应单元、UI、集成与演示测试一并提交；所有被现有修改 import 的新增 lib 模块必须包含。

服务器下一次加载时，荣誉补发与历史补齐会按代码执行，属于数据库业务行为；push 本身不等同于上线或重启。本轮测试只操作隔离 fixture，未对真实业务数据库执行这些运维脚本。

## 采集器与无插件身份读取

- 删除 `tools/game-bridge` 的 12 个已跟踪文件、Agent 的 `CurrentGameBootstrap.cs` 及对应测试；移除游戏内插件快照依赖。发布与更新路径不再携带、保留 `plugins/`。
- `CollectorEngine.cs` 优先解析 Power.log 的 `GameState.DebugPrintGame()`，保留原始 `PlayerName` 的 `#数字`，按 `PlayerID` 与精确账号关联；早于英雄或账号出现的姓名经 `player_snapshot` 补发。隔离日志源与新局，排除零账号虚拟实体。
- 外部 `Zoo.Collector.IdentityBridge` 增加 `PresenceIdentityReader.cs`，追踪 gameAccount → owner → player → account 标签链，校验关联 ID、冲突及 UUID；单次观察共享索引。本地保留 rawName/nameSource 诊断，Core 不上传这些诊断字段。
- 新增流式匿名审计工具 `audit-power-identities.py` 及测试。研究追踪 MMRadar、HearthMirror、HSMod、Firestone 上游；代码不依赖用户安装游戏插件。
- **能力边界**：两份国服私人房实采各只验证一个真人完整标签，尚未证明选英雄阶段八人、好友完整后缀、单排/双打/私人房均可完整读取。外部桥未默认打包启用，不能将静态检查或 mock 作为八人真实通过。
- 原 184 个旧插件产物、240 个 HSMod 研究工作文件及两处备份中的 5 个插件文件已在此前清理；最后 `work/research-hsmod/.git` 的 11 个元数据文件也已随用户执行 BAT 清理完毕。

详见 `docs/plugin-free-identity-2026-10-22.md` 与对应 checklist。研究结论与可追溯记录保留。

## Windows 应用与更新

- 旧本地开发包升级至 0.1.4，采用依赖系统 .NET 10 x64 的轻量分发，缩小 Windows 图形依赖，默认软件渲染；卡表保持完整，未引入解压读取。
- 新增 Launcher `RuntimeSetupDialog.cs`；入口检查运行环境并引导微软官方下载。Updater 在目录事务前检查运行环境，避免缺依赖造成半更新，补充下载、交接、迁移及环境测试。
- Desktop、Agent 状态提示与入口同步；构建、发布、Launcher 测试、更新交接脚本和相关 README/更新协议同步。
- 新增 `tools/live-test/environment-guard.mjs`，阻止旧测试入口占用正式环境端口；身份来源 fixture 改为 `windows_hearthmirror_bridge`。

**环境边界**：当前正式伴侣与 4175/4182 服务位于同级 `动物园里有什么-正式内测` 工作区，公开源为 `https://test.pinkyudeer.asia`。本仓库 `tools/zoo-platform/artifacts/dist` 是旧本地开发包，尚未用最新无插件源码重构建替换。本次整理与清理不会操作正式工作区、运行服务、更新 feed 或替换安装程序。

## 文档与已有验证

新增/更新文档涵盖大数据与入园历史、议长、火烈鸟修复、轻量分发、网页登录环境纠正、无插件身份研究与动物采集接入审计。动物采集审计针对同级正式工作区，属于只读审计记录，不代表本仓库新增了相同实现。

此前无插件身份工作记录：Collector 260、身份桥 32、Python 审计 9、Agent 90、Desktop 179、Updater 146、服务端自动判定 47 项通过；隔离目录构建验证无游戏插件。这些是前序证据，本轮没有重新执行这些 .NET/Python 检查，也不把旧包视为新源码构建。

本轮重新执行：

- 清理工具隔离测试 **7/7**；独立 Reviewer 再跑通过。覆盖 BAT 预演/参数、隐藏只读残留、幂等重复执行、保留目录、疑似数据库拦截、目标内/祖先/报告目录链接拦截及工作区标志校验。
- 网站涉及的 16 个测试文件 **200/200** 通过，包括统计、足迹、历史、议长、结算小数、演示、火烈鸟修复及实时测试自动化。
- 全量 `npm test`：**4,273 项，4,138 通过、126 失败、9 跳过**。失败分布于技能规则、免疫/通知、启动器、版本/文案/图鉴等模块，不能声称全量通过；尚未建立与 HEAD 的隔离对照，不能一概归因为历史失败。`fox-knowledge` 测试子进程测试输出后未退出，本轮核对 PID 与命令行后结束该测试子进程，未结束业务服务。
- `git diff --check` 通过，仅有仓库既有 LF/CRLF 转换提示。

本地日志分别为 `outputs/workspace-2026-10-23-targeted-tests.log` 与 `outputs/workspace-2026-10-23-tests.log`；不进入 Git。全量失败属于后续提交验收须明确的限制，本次整理没有扩展为规则重写。

## 清理清单与使用

在本工作目录双击根目录 **`Cleanup-Old-Files.bat`**；它调用随仓库提供的 `tools/maintenance/clean-obsolete-files.ps1`，请勿单独移动 BAT。可先运行 `Cleanup-Old-Files.bat --dry-run` 预览。默认执行不再要求二次确认，结束后暂停显示结果。脚本不会停止进程、停止服务或执行任何 Git 命令。

已预演：**40 个现存目标，约 5,525.30 MiB（5.40 GiB）**。完整固定白名单在辅助脚本开头，可逐条检查：

- HSMod 研究副本的 Git 残留及空目录。
- 独立采集原型 0.1.16—0.1.19、旧 windows-x64 0.1.1、空 monitor-tests。
- `outputs/remove-game-extension-tests` 下可重建的 bin/obj。
- 明确列出的 .NET 项目 bin/obj 构建缓存，保留源码与项目文件；Agent 测试的 bin 含诊断数据库，整个 bin 保留，仅清理其 obj。
- zoo-platform artifacts 中历史旧构建名与 0.1.0 ZIP；当前已不存在，重复执行跳过。保留单数 `release`，旧复数 `releases` 才是清理目标。
- 已被本工具替代的 `tools/live-test/Clean-Old-Artifacts.cmd` / `.ps1`，用户执行后纳入 Git 删除记录。

保留根目录网站 `dist`、`tools/zoo-platform/artifacts/dist` 与 `release`、`data`、所有源码、当前研究 DLL 依赖、`identity-payload` 构建输入、最新隔离验收构建、截图/审计报告及日志样本。`ui-verification` 含 Power.log，整体保留。未按时间或名称模糊扫描删除整个 work/outputs，也不动任何同级目录。

安全行为：先完整预检再写入；根目录固定由脚本位置确定，拒绝越界路径、junction/symlink 及疑似用户数据。通过预检后逐文件删除、逐空目录删除；文件占用或拒绝访问记为 failed 并返回非零，不自动关闭应用。必要时关闭占用旧构建的窗口再重跑。已经成功删除的目标不恢复，重复运行可处理剩余项。

执行报告写入 `outputs/cleanup-2026-10-23/cleanup-*.json`，记录根目录、时间、预计字节、各目标 deleted/missing/failed 及错误；Completed=true 才表示清单全部处理成功。构建缓存清理后，下次从源码构建会重新 restore/build。

交付前主 Agent 对真实工作区只运行 --dry-run。2026-10-23 用户自行执行并确认完成后，主 Agent 核验报告 `cleanup-20261023-155457-803-48984.json`：Completed=true，40 项 deleted、7 项 missing，无 failed，清单所有路径已不存在；保留目录及文件仍在。清理范围约 5.40 GiB，HSMod Git 残留已清除。实现提交 `d50b301` 已按用户授权正常 push 到 origin/master，未强推；保留全量测试失败与真实八人采集尚未验收的限制，未发布或部署程序。

逐项验收状态见 [整理清单](workspace-cleanup-2026-10-23-checklist.md)。
