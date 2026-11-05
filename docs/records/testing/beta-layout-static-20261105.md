# beta 目录整理：静态与编译验收

日期：2026-11-05（用户时区）。基点：`3503ae84faa0d55e6f60ed98449b91fd8df312ef`。唯一任务进度仍在主站记录。

## R0–R5

- `beta` 从基点创建并 push。B2 的 11 个远端、10 个本地分支和 5 个干净 worktree 已移除，remote/worktree prune 完成。保留服务中的旧内测分支、规则引擎与 ea60；未合入其源码。
- 已完成文档、服务端、页面、伴侣、脚本、配置与公开参考数据归位。旧测试、测试运行器及未搬实验入口从树中移除；恢复清单为 `config/layout-baseline.json` 的基点和 removed，个别脚本另见 maintenance/beta-script-path-audit-20261105.md。
- `src/test/{server,web,companion}/` 仅有空目录占位。没有旧测试或替代的伪冒烟。发布器保留正式发布冒烟门禁，待 T/M 恢复测试后启用。
- 根 `lib/` 的三处本机联接、三份固定提交源码与 UnityPy 共 7 项首次生成成功，再次执行全部 unchanged；克隆 SHA 及包版本见 `config/lib.json`。
- 19 项私有 vendor 收集及 SHA256 检查通过；项目只引用打包后的 vendor。9 个 C# 项目完整 Release 编译成功、0 错误；最终完整编译报告 1 个基点已有 CS8619 警告（Zoo.Update/RuntimePrerequisite.cs:68，源码未改）。Launcher 与 UpdateWorker 单独编译成功，未运行。
- 新复制两个基点遗漏的必需公开产品资源 CardNames.zhCN.json、CardDefinitions.zhCN.json，随源码跟踪；不把第三方 DLL 纳入 Git。

## 检查证据

- Node v26.7.0，`check:runtime` 通过；新 eslint 配置覆盖全部 Node 模块 no-undef，保留原已有 no-unused-vars 与浏览器覆盖，lint 通过。
- `check:source` 通过，目录白名单和本机依赖检查均为失败模式；旧大文件按基点映射比较，不将搬移误判成新增源码。
- 静态导入解析：247 模块、928 导入，0 问题；不导入或执行被检查文件。
- `node --check`：369 个 JS/TS 文件，0 失败；PowerShell AST 18 文件、Python AST 8 文件，均 0 错误，不执行脚本。
- schema 生成结果 `--check` 通过；Cap 9 个 vendored 文件离线哈希通过，.gitattributes 已随路径迁移，保持受保护字节。
- 负向验证：新增根目录、根 lib 引用、缺失导入均被静态检查拒绝；缺失 DLL 及同长度内容篡改均使 C# 构建失败。恢复原 DLL 后 19 项校验及 IdentityBridge 编译通过。最初负向验证的错误文本断言过窄，未记通过，后续以 MSB3073 及哈希错误重新核实。
- 独立审查：408 个页面基线文件无实质内容变化；必搬基线无遗漏；451 个 Markdown 本地链接通过。此前发现的注册任务、规则历史脚本、Cap 属性及默认路径说明均已修正。
- 自动 CI 编译 6 个无私有依赖项目；完整 9 项 CI 须手动提供受保护 vendor archive，不能将六项结果称为完整编译。完整九项本地结果如上，未声称远端 CI 已运行通过。

## 尚未进行的服务阶段

未启动服务、检查端口、运行行为测试、打包或发布；未切换正式内测文件夹、移动线上库/现有发布目录或修改计划任务。T/R/E/D/S/P/M 继续按计划待办。

## R6 数据与过程产物

- 原始数据归位到正式内测忽略的 `data/raw/`：raw-logs 43 文件/1,310,179,108 字节；battle-collector 35 文件/237,745,007 字节。移动前后逐文件 SHA256、名称、数量和字节一致；没有已证实人工 truth，`data/truth/` 为空。
- 371 项已审核候选全部清理，删除前 307,183 文件/148,731,441,897 字节；15 处 junction/symlink 仅解除链接本体。复查剩余非保护候选为 0；旧依赖源已删除，清理后完整九项目 Rebuild 再次成功（同一条既有 CS8619，0 错误）。
- 运行引用、主站持久配置/状态/备份、采集器入口、暂停的 rule-engine 与 ea60 保留。主站备份保护细分到 8 个确证路径，3 个完整快照共 18 文件哈希一致；rule-engine 保持 dbff1d24，ea60 仍 72 项未提交。
- 私有 vendor 19 文件已只复制到正式内测 `data/vendor/` 并逐项校验。四份参考目录只复制到 `data/layout-staging/lib/`：HDT 2,840、Firestone 4,411、AutoTavern 229、UnityPy 866 文件，源/副本逐文件哈希一致；三份源码副本固定提交一致且干净。源临时目录在 R7 前保留，三处快捷联接由服务阶段的 setup-lib 重建。
- 原始数据 manifest、清理结果、主站快照验证与参考复制结果保存在正式内测忽略的 `data/layout-staging/`，没有真实原始日志、生产库或 DLL 入 Git。
- 清理后 13 条已删除过程证据链接改为保留名称/路径/行号的历史文本，并注明未重跑旧研究；438 个现存 Markdown 链接无失效。没有恢复可重建派生文件。
- 自动审批曾拒绝合并移动/解除联接命令，仅返回 blocked by policy；改为只复制并逐项校验后完成保存。删除采用另行预检的明确候选、绝对边界、保护清单与不穿越链接的原生 PowerShell，未使用跨 shell 删除。

## R7 收尾

- 目录与数据验收记录已提交并推送 beta（源码 5ab1fea3、R6 记录 071e52d7）。随后使用 git worktree remove 注销临时 beta-layout；Git 保留的忽略 lib 副本因工具拒绝解除联接，由用户手动删除残留目录，核对目录不存在且不再注册。
- 当前 worktree 为主站、仍服务的旧内测、暂停的 rule-engine 和 ea60 共 4 个；beta 保留为本地与远端分支。B3/B4 的其余清理依赖 P/R/E，未提前执行。origin/HEAD 仍指向 master。
- Git 内 Cap 9 文件及依赖锁的字节哈希复核通过；原始数据、私有 vendor、参考副本与迁移结果已先保存到正式内测忽略 data/。临时构建随 worktree 移除，联接与残留重复副本由用户删除后已复核。
- 此最终文档提交通过独立临时 Git index 写入 beta，不切换线上内测或主站，不触碰主站的工作树和暂存区；最后推送结果与唯一任务进度见主站。
- 服务阶段、运行行为验收和测试重写仍未执行。
