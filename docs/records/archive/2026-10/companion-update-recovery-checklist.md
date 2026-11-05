> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 伴侣更新失败与初始化提示修复

- [x] 定位实际 0.1.1 → 0.1.2 更新失败阶段，保留用户登录、配置与已下载候选。
- [x] 修复退出交接的更新故障，并提供有界、可定位的错误记录。
- [x] 确保启动时可见“正在初始化”，新版仅允许更新或退出；检查失败仅允许重试或退出。
- [x] 验证一次性恢复入口兼容 Windows 自带 PowerShell，中文提示可正确解析。
- [x] 用真实桌面程序的隔离安装副本完成下载、退出、替换、新版启动与失败恢复验收。
- [x] 经测试服务器交付修正版，保留用户在程序中点击更新的操作方式。
- [x] 独立复核恢复入口的 PowerShell 5.1 兼容、提权等待、退出码和固定目录保护，无交付阻断项。

本轮不修改对局控件，选手/裁判教程及四个演示视角无新交互变更。

## 故障与修复

原现场 `.update/result.json` 仅记录 HRESULT -2147467259；根目录 app 仍为 0.1.1，准备目录为 0.1.2，没有事务或回滚目录，表明安装尚未切换文件。旧入口读取退出中的 MainModule 存在竞态，原记录不足以确定其原生错误。

用新阶段记录复测真实桌面交接后捕获 Windows 5，阶段为 `waiting-desktop-image`：进程已开始退出，映像查询被拒绝，但等待 handle 尚未变为已退出。修复用同一进程 handle 核对创建时间与路径，查询临时拒绝时在总等待预算内重试并等待；权限拒绝本身不视作成功退出，持续拒绝仍报错。无需终止用户或游戏进程。

app 内新增签名 `Zoo.Update.exe`，安装时经已安装公钥/清单校验后复制到 `.update` 运行，既避免锁住 app，也让后续更新器可随服务器更新。原 0.1.1 尚不会调用该更新器，需工作区恢复入口完成一次迁移；这一限制与后续程序内更新分别验收。

首次恢复工具已准备，但未替用户执行。实际安装仍为 0.1.1；原入口、根配置、安装信封和正常更新仓库的 SHA256 与修改前记录一致。最终核对时实际安装下已没有 `.update` 目录，因此不宣称旧准备内容仍在；缓存恢复验收使用输出目录中存档的原签名 0.1.2 重建候选。正常站未重启。

## 最终验收与交付

测试服务器 `4175` 已交付 0.1.3，build `1792485764203`，releaseId `9cef346f4b896aa50f4bf485226ed543`，签名清单含 234 个文件。HTTP 返回的 payload/signature 与验收候选完全相同。此次仅发布 `data/live-test/companion-updates`，没有覆盖用户 dist 或发布正常更新仓库。

- Windows 更新核心 135 项、Desktop 行为 182 项、Launcher 与发布布局检查通过。Desktop 全套在仓库输出目录遇到随机不同迁移测试的目录占用；转到新建 OS 临时工作目录运行同一测试程序后 182 项通过，保留两次失败日志，不改迁移模块。
- 真实 Desktop → Agent 同步退出 → 签名更新器 → app 切换 → 新 Desktop 窗口交接连续三次通过，最终签名候选另验一次通过。原外层 Zoo.exe 未替换。
- Windows 自带 PowerShell 5.1 下，原签名 0.1.1 无缓存恢复、带原签名 0.1.2 候选恢复均安装到服务器的 0.1.3，真实新窗口出现，原入口、根配置及外部测试标记一致；未复制账号数据。恢复入口保存 UTF-8 BOM，等待安装进程自身并保留退出码，避免等待新 Desktop 继承的输出句柄或整个子进程树。
- 最终候选初始化三分支通过：当前版本进入登录；发现 0.1.3 必须更新或退出；静默服务器在预算内失败，只能重试或退出。初始化结果前已真实渲染两行提示并留图。
- 测试与正常站健康检查均为 200，正常站 PID `42760` 保持；隔离 Desktop/Agent/Recovery 已退出。

证据位于 `outputs/update-failure-2026-10-20`：`handoff-final-package/report.json`、`legacy-recovery-accepted/report.json`、`legacy-recovery-cached-accepted/report.json`、`initialization-final/`、`published-feed.json`、`final-baseline-check.json`。首次恢复脚本仍需用户退出伴侣后运行一次；本次没有代替用户升级真实安装。

独立终审见 `recovery-entry-final-review.md`；无缓存验收的历史 report.source 仍写有 failed ready metadata，按其 `priorPreparedVersion=null` 解释，带缓存结论仅引用 `legacy-recovery-cached-accepted`。最终健康、四项基线与无残留隔离进程证据见 `final-environment.json`。
